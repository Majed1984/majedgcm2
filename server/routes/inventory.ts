import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {lockProject} from '../services/project-controls';
import {projectOperation} from '../services/project-operation';
import express from "express";
import {
  prisma,
  generateCode,
  hasPermission,
  maskEntity,
  logAudit,
  roundHalala,
  getSystemSettings,
  withSerializableTransaction,
  isSameActor,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders,
} from "../utils";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { postJournalEntry } from "../services/journal-posting";
import { withIdempotency, idempotentResult } from "../services/idempotency";
import {
  dispatchStockTransferTx,
  receiveStockTransferTx,
  cancelStockTransferTx,
  resolveTransferDiscrepancyTx,
} from "../modules/inventory/stock-transfer.service";
import { computeInventoryReconciliation } from "../modules/inventory/inventory-reconciliation.service";
import {
  validateStrictBody,
  WarehouseCreateSchema,
  InventoryReplenishSchema,
  StockTransferCreateSchema,
  StockTransferReceiveSchema,
  StockTransferCancelSchema,
  StockTransferDiscrepancyResolveSchema,
  StockAdjustmentCreateSchema,
  StockAdjustmentApproveSchema,
  CycleCountCreateSchema,
  CycleCountReconcileSchema,
} from "../validation/group4-schemas";

const router = express.Router();

// ============================================================================
// 1. MULTI-WAREHOUSE MANAGEMENT
// ============================================================================
router.get("/warehouses", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view") && !hasPermission(role, "procurement", "view") && !hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawWarehouses, total] = await Promise.all([
      prisma.warehouse.findMany({
        include: {
          stocks: { include: { material: true } },
        },
        orderBy: [{ isDefault: "desc" }, { code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.warehouse.count(),
    ]);
    const { items: warehouses } = applyPaginationHeaders(res, rawWarehouses, pagination.limit, total);

    const enriched = warehouses.map((wh) => {
      const totalSkus = wh.stocks.length;
      const totalUnits = roundHalala(wh.stocks.reduce((s, st) => s + Number(st.quantity || 0), 0));
      const totalValuation = roundHalala(
        wh.stocks.reduce((s, st) => s + Number(st.quantity || 0) * Number(st.avgUnitCost || st.material?.unitCost || 0), 0)
      );
      return { ...wh, totalSkus, totalUnits, totalValuation };
    });

    res.json(maskEntity(enriched, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch warehouses");
  }
});

router.post("/warehouses", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "create") && !hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const parsedBody = validateStrictBody(WarehouseCreateSchema, req, res);
    if (!parsedBody) return;
    const { code, name, location, managerName, isDefault } = parsedBody;

    const whCode = code ? String(code).trim().toUpperCase() : await generateCode("Warehouse", "materials");
    const created = await prisma.warehouse.create({
      data: {
        code: whCode,
        name: String(name).trim(),
        location: location ? String(location).trim() : null,
        managerName: managerName ? String(managerName).trim() : null,
        isDefault: Boolean(isDefault),
        isActive: true,
      },
    });

    await logAudit("CREATE", "Warehouse", created.id, `Created Warehouse ${created.code} (${created.name})`, user || role);
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create warehouse");
  }
});

// ============================================================================
// 1B. 1-CLICK LOW-STOCK REPLENISHMENT -> DRAFT PO OR SITE REQUISITION (SMR)
// ============================================================================
router.post("/replenish", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (
      !hasPermission(role, "materials", "edit") &&
      !hasPermission(role, "procurement", "create")
    ) {
      return res.status(403).json({ error: "Access denied: Cannot raise stock replenishment orders." });
    }

    const parsedBody = validateStrictBody(InventoryReplenishSchema, req, res);
    if (!parsedBody) return;
    const { materialId, quantity, supplierName, projectId } = parsedBody;
    const result = await withSerializableTransaction(async tx => {
    const prisma = tx;
    const mat = await prisma.material.findUnique({ where: { id: String(materialId) } });
    if (!mat) throw Object.assign(new Error("Material SKU not found."),{httpStatus:404});

    const defaultQty = Math.max(10, Math.ceil((mat.minStock || 10) * 2 - (mat.quantity || 0)));
    const orderQty = quantity === undefined ? defaultQty : Number(quantity);
    if(!Number.isFinite(orderQty)||orderQty<=0)throw Object.assign(new Error('Quantity must be a positive finite number.'),{httpStatus:400});
    const unitPrice = roundHalala(Number(mat.unitCost || 0));
    const totalAmount = roundHalala(orderQty * unitPrice);

    // If projectId supplied -> create PENDING_APPROVAL SiteMaterialRequisition; else Draft PO
    if (projectId) {
      const proj = await lockProject(prisma,String(projectId));
      if (!proj) throw Object.assign(new Error("Target project not found."),{httpStatus:404});
      const smrCode = await generateCode("SMR", "procurement",undefined,prisma);
      const smr = await prisma.siteMaterialRequisition.create({
        data: {
          code: smrCode,
          projectId: proj.id,
          requestedBy: user?.name || user?.email || role,
          status: "PENDING_APPROVAL",
          notes: `Auto-replenishment triggered from Low-Stock alert for ${mat.code} (${mat.name})`,
          items: {
            create: [
              {
                materialId: mat.id,
                description: mat.name,
                quantity: orderQty,
                unit: mat.unit,
                estimatedCost: unitPrice,
              },
            ],
          },
        },
        include: { items: true, project: true },
      });
      await logAudit("CREATE", "SiteMaterialRequisition", smr.id, `Low-stock replenishment SMR ${smr.code} raised for ${mat.code} (Qty ${orderQty})`, user || role, prisma);
      return { kind:"SMR", recommendedQuantity:orderQty, record:smr };
    }

    const poCode = await generateCode("PO", "procurement",undefined,prisma);
    const po = await projectOperation(prisma,'purchaseOrder','create',{
      data: {
        code: poCode,
        supplierName: supplierName ? String(supplierName).trim() : "General Stock Supplier",
        totalAmount,
        status: "DRAFT",
        items: {
          create: [
            {
              materialId:mat.id,
              description: mat.name,
              quantity: orderQty,
              unitPrice,
              receivedQuantity: 0,
            },
          ],
        },
      },
      include: { items: true },
    });

    await logAudit("CREATE", "PurchaseOrder", po.id, `Low-stock replenishment Draft PO ${po.code} raised for ${mat.code} (Qty ${orderQty})`, user || role, prisma);
    return { kind:"PO", recommendedQuantity:orderQty, record:po };
    });
    res.status(201).json(maskEntity(result,role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to raise stock replenishment", () => ({ error: e.httpStatus ? e.message : "Failed to raise stock replenishment", message: e.message }));
  }
});

// ============================================================================
// 2. REAL-TIME STOCK AVAILABILITY & WAC VALUATION REPORT
// ============================================================================
router.get("/stock", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view") && !hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const warehouseId = req.query.warehouseId ? String(req.query.warehouseId) : null;
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawMaterials, totalMaterials] = await Promise.all([
      prisma.material.findMany({
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.material.count(),
    ]);
    const { items: materials, nextCursor } = applyPaginationHeaders(res, rawMaterials, pagination.limit, totalMaterials);
    const materialIds = materials.map((m) => m.id);
    const [stocks, inTransitRows] = materialIds.length > 0
      ? await Promise.all([
          prisma.warehouseStock.findMany({
            where: {
              materialId: { in: materialIds },
              ...(warehouseId ? { warehouseId } : {}),
            },
            include: { warehouse: true },
          }),
          prisma.stockInTransit.findMany({
            where: {
              materialId: { in: materialIds },
              inTransitQuantity: { gt: 0 },
              ...(warehouseId
                ? { OR: [{ fromWarehouseId: warehouseId }, { toWarehouseId: warehouseId }] }
                : {}),
            },
          }),
        ])
      : [[], []];

    const byMaterial = new Map<string, typeof stocks>();
    for (const stock of stocks) {
      const bucket = byMaterial.get(stock.materialId) || [];
      bucket.push(stock);
      byMaterial.set(stock.materialId, bucket);
    }
    const inTransitByMaterial = new Map<string, typeof inTransitRows>();
    for (const row of inTransitRows) {
      const bucket = inTransitByMaterial.get(row.materialId) || [];
      bucket.push(row);
      inTransitByMaterial.set(row.materialId, bucket);
    }

    const rows = materials.map((m) => {
      const matStocks = byMaterial.get(m.id) || [];
      const matInTransit = inTransitByMaterial.get(m.id) || [];
      const warehouseTotal = matStocks.reduce((s, st) => s + Number(st.quantity || 0), 0);
      const reservedQty = matStocks.reduce((s, st) => s + Number(st.reservedQuantity || 0), 0);
      const onHandQty = warehouseId ? warehouseTotal : (matStocks.length > 0 ? warehouseTotal : Number(m.quantity || 0));
      const availableQty = roundHalala(Math.max(0, onHandQty - reservedQty));
      const valuedUnits = matStocks.reduce((s, st) => s + (Number(st.quantity || 0) > 0 && Number(st.avgUnitCost || 0) > 0 ? Number(st.quantity) : 0), 0);
      const weightedCostSum = matStocks.reduce((s, st) => s + (Number(st.quantity || 0) > 0 && Number(st.avgUnitCost || 0) > 0 ? Number(st.quantity) * Number(st.avgUnitCost) : 0), 0);
      const wacCost = valuedUnits > 0 ? roundHalala(weightedCostSum / valuedUnits) : m.unitCost;
      const onHandValuation =
        valuedUnits > 0 && Math.abs(valuedUnits - onHandQty) < 0.0001
          ? roundHalala(weightedCostSum)
          : roundHalala(onHandQty * wacCost);
      const inTransitQty = roundHalala(matInTransit.reduce((s, t) => s + Number(t.inTransitQuantity || 0), 0));
      const inTransitValuation = roundHalala(
        matInTransit.reduce((s, t) => s + Number(t.inTransitQuantity || 0) * Number(t.unitCost || 0), 0)
      );
      const valuation = roundHalala(onHandValuation + inTransitValuation);
      return {
        ...m,
        reservationShortfall: roundHalala(matStocks.reduce((sum, st) => sum + Math.max(0, st.reservedQuantity - st.quantity), 0)),
        ledgerDifference: !warehouseId && matStocks.length ? roundHalala(warehouseTotal + inTransitQty - m.quantity) : null,
        inactiveStock: matStocks.some((st) => st.quantity > 0 && Date.now() - st.updatedAt.getTime() >= 90 * 86400000),
        onHandQty: roundHalala(onHandQty),
        inTransitQty,
        reservedQty: roundHalala(reservedQty),
        availableQty,
        wacUnitCost: roundHalala(wacCost),
        onHandValuation,
        inTransitValuation,
        valuation,
        isLowStock: m.itemType === "PRODUCT" && availableQty <= m.minStock,
        warehouseBreakdown: matStocks.map((st) => ({
          warehouseId: st.warehouseId,
          warehouseCode: st.warehouse.code,
          warehouseName: st.warehouse.name,
          quantity: st.quantity,
          reservedQuantity: st.reservedQuantity,
          availableQuantity: Math.max(0, st.quantity - st.reservedQuantity),
          avgUnitCost: st.avgUnitCost,
          batchNumber: st.batchNumber,
          serialNumber: st.serialNumber,
        })),
      };
    });

    const totalOnHandValuation = roundHalala(rows.reduce((s, r) => s + r.onHandValuation, 0));
    const totalInTransitValuation = roundHalala(rows.reduce((s, r) => s + r.inTransitValuation, 0));
    const totalInTransitQty = roundHalala(rows.reduce((s, r) => s + r.inTransitQty, 0));
    const totalValuation = roundHalala(totalOnHandValuation + totalInTransitValuation);
    const lowStockCount = rows.filter((r) => r.isLowStock).length;

    res.json(
      maskEntity(
        {
          items: rows,
          nextCursor,
          summary: {
            totalSkus: totalMaterials,
            productSkus: rows.filter((r) => r.itemType === "PRODUCT").length,
            serviceSkus: rows.filter((r) => r.itemType === "SERVICE").length,
            lowStockCount,
            totalOnHandValuation,
            totalInTransitQty,
            totalInTransitValuation,
            totalValuation,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load real-time inventory stock");
  }
});

// ============================================================================
// 2B. GROUP 6: STOCK-TO-LEDGER RECONCILIATION (1300 INVENTORY + 1310 IN TRANSIT)
// ============================================================================
router.get("/reconciliation", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view") || !hasPermission(role, "finance", "view")) {
      return res.status(403).json({
        error: "Access denied: both materials:view and finance:view permissions are required for stock-to-ledger reconciliation.",
      });
    }

    const asOfDate = typeof req.query.asOfDate === "string" && req.query.asOfDate.trim()
      ? req.query.asOfDate.trim()
      : null;
    const materialId = typeof req.query.materialId === "string" && req.query.materialId.trim()
      ? req.query.materialId.trim()
      : null;
    const warehouseId = typeof req.query.warehouseId === "string" && req.query.warehouseId.trim()
      ? req.query.warehouseId.trim()
      : null;
    const includeAll = String(req.query.includeAll || "").toLowerCase() === "true";

    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const report = await computeInventoryReconciliation(prisma, {
      asOfDate,
      materialId,
      warehouseId,
      includeAll,
    });

    const totalRows = report.materials.length;
    const startOffset = pagination.skip ?? 0;
    const pagedMaterials = report.materials.slice(startOffset, startOffset + pagination.limit);
    applyPaginationHeaders(
      res,
      pagedMaterials.map((row) => ({ id: row.materialId })),
      pagination.limit,
      totalRows
    );

    res.json(
      maskEntity(
        {
          ...report,
          materials: pagedMaterials,
        },
        role
      )
    );
  } catch (e: any) {
    const status = e?.httpStatus || e?.statusCode;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Invalid reconciliation request.", () => ({
        error: e.message || "Invalid reconciliation request.",
        ...(e.code ? { code: e.code } : {}),
      }));
    }
    sendServerError(res, req, e, "Failed to run stock-to-ledger reconciliation");
  }
});

// ============================================================================
// 3. WAREHOUSE-TO-WAREHOUSE TWO-STEP STOCK TRANSFERS (DISPATCH -> RECEIVE / CANCEL)
// ============================================================================
router.get("/transfers", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const statusFilter =
      typeof req.query.status === "string" &&
      req.query.status.trim() &&
      req.query.status.trim().toUpperCase() !== "ALL"
        ? req.query.status.trim().toUpperCase()
        : undefined;
    const whereClause = statusFilter ? { status: statusFilter } : undefined;
    const [rawTransfers, total] = await Promise.all([
      prisma.stockTransfer.findMany({
        ...(whereClause ? { where: whereClause } : {}),
        include: {
          material: true,
          fromWarehouse: true,
          toWarehouse: true,
          inTransitItems: true,
          salesOrder: { select: { id: true, code: true, status: true } },
          salesOrderItem: { select: { id: true, description: true, quantity: true, reservedQuantity: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.stockTransfer.count(whereClause ? { where: whereClause } : undefined),
    ]);
    const { items: transfers } = applyPaginationHeaders(res, rawTransfers, pagination.limit, total);
    res.json(maskEntity(transfers, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list stock transfers");
  }
});

router.post("/transfers", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const parsedBody = validateStrictBody(StockTransferCreateSchema, req, res);
    if (!parsedBody) return;
    const {
      materialId,
      fromWarehouseId,
      toWarehouseId,
      quantity,
      batchNumber,
      serialNumber,
      notes,
      salesOrderId,
      salesOrderItemId,
    } = parsedBody;
    if (fromWarehouseId === toWarehouseId) {
      return res.status(400).json({ error: "Source and destination warehouses must be different.", code: "SAME_WAREHOUSE" });
    }

    const outcome = await withIdempotency(
      "inventory:transfer-dispatch",
      req,
      async (tx) => {
        const transferCode = await generateCode("StockTransfer", "materials", undefined, tx);
        const created = await dispatchStockTransferTx(tx, {
          transferCode,
          materialId,
          fromWarehouseId,
          toWarehouseId,
          quantity,
          batchNumber,
          serialNumber,
          notes,
          salesOrderId,
          salesOrderItemId,
          actor: user,
          role,
        });
        return idempotentResult(201, created);
      },
      { defaultStatus: 201, required: false, res }
    );

    res.status(outcome.statusCode).json(maskEntity(outcome.body, role));
  } catch (e: any) {
    sendRouteError(
      res,
      req,
      e,
      e?.statusCode || e?.httpStatus,
      "Failed to dispatch stock transfer",
      () => ({ error: e.message || "Failed to dispatch stock transfer", ...(e.code ? { code: e.code } : {}) })
    );
  }
});

router.post("/transfers/:id/receive", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied: inventory edit permission required to receive stock transfers." });
    }

    const parsedBody = validateStrictBody(StockTransferReceiveSchema, req, res);
    if (!parsedBody) return;

    const outcome = await withIdempotency(
      "inventory:transfer-receive",
      req,
      async (tx) => {
        const received = await receiveStockTransferTx(tx, {
          transferId: req.params.id,
          receivedQuantity: parsedBody.receivedQuantity,
          lines: parsedBody.lines?.map((l) => ({
            materialId: l.materialId,
            receivedQuantity: Number(l.receivedQuantity),
          })),
          notes: parsedBody.notes,
          actor: user,
          role,
        });
        return idempotentResult(200, received);
      },
      { defaultStatus: 200, required: true, res }
    );

    res.status(outcome.statusCode).json(maskEntity(outcome.body, role));
  } catch (e: any) {
    sendRouteError(
      res,
      req,
      e,
      e?.statusCode || e?.httpStatus,
      "Failed to receive stock transfer",
      () => ({
        error: e.message || "Failed to receive stock transfer",
        ...(e.code ? { code: e.code } : {}),
        ...(e.expectedQuantity !== undefined ? { expectedQuantity: e.expectedQuantity } : {}),
        ...(e.receivedQuantity !== undefined ? { receivedQuantity: e.receivedQuantity } : {}),
      })
    );
  }
});

router.post("/transfers/:id/cancel", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied: inventory edit permission required to cancel stock transfers." });
    }

    const parsedBody = validateStrictBody(StockTransferCancelSchema, req, res);
    if (!parsedBody) return;

    const outcome = await withIdempotency(
      "inventory:transfer-cancel",
      req,
      async (tx) => {
        const cancelled = await cancelStockTransferTx(tx, {
          transferId: req.params.id,
          reason: parsedBody.reason,
          actor: user,
          role,
        });
        return idempotentResult(200, cancelled);
      },
      { defaultStatus: 200, required: true, res }
    );

    res.status(outcome.statusCode).json(maskEntity(outcome.body, role));
  } catch (e: any) {
    sendRouteError(
      res,
      req,
      e,
      e?.statusCode || e?.httpStatus,
      "Failed to cancel stock transfer",
      () => ({ error: e.message || "Failed to cancel stock transfer", ...(e.code ? { code: e.code } : {}) })
    );
  }
});

router.post("/transfers/:id/resolve-discrepancy", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;

    const parsedBody = validateStrictBody(StockTransferDiscrepancyResolveSchema, req, res);
    if (!parsedBody) return;

    if (parsedBody.resolution === "WRITE_OFF") {
      if (!hasPermission(role, "finance", "approve")) {
        return res.status(403).json({
          error: "Access denied: Finance approval permission is required to write off an in-transit transfer discrepancy.",
          code: "FINANCE_APPROVAL_REQUIRED",
        });
      }
    } else {
      if (!hasPermission(role, "materials", "edit") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({
          error: "Access denied: inventory edit or finance approval permission required to re-dispatch transfer discrepancy.",
        });
      }
    }

    const outcome = await withIdempotency(
      "inventory:transfer-discrepancy",
      req,
      async (tx) => {
        const resolved = await resolveTransferDiscrepancyTx(tx, {
          transferId: req.params.id,
          resolution: parsedBody.resolution,
          reason: parsedBody.reason,
          actor: user,
          role,
        });
        return idempotentResult(200, resolved);
      },
      { defaultStatus: 200, required: true, res }
    );

    res.status(outcome.statusCode).json(maskEntity(outcome.body, role));
  } catch (e: any) {
    sendRouteError(
      res,
      req,
      e,
      e?.statusCode || e?.httpStatus,
      "Failed to resolve transfer discrepancy",
      () => ({ error: e.message || "Failed to resolve transfer discrepancy", ...(e.code ? { code: e.code } : {}) })
    );
  }
});

// ============================================================================
// 4. STOCK ADJUSTMENTS (DAMAGED, LOST, CORRECTION, OPENING_BALANCE) + GL POSTING
// ============================================================================
router.get("/adjustments", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawAdjustments, total] = await Promise.all([
      prisma.stockAdjustment.findMany({
        include: { material: true, warehouse: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.stockAdjustment.count(),
    ]);
    const { items: adjustments } = applyPaginationHeaders(res, rawAdjustments, pagination.limit, total);
    res.json(maskEntity(adjustments, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list stock adjustments");
  }
});

router.post("/adjustments", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const parsedBody = validateStrictBody(StockAdjustmentCreateSchema, req, res);
    if (!parsedBody) return;
    const { materialId, warehouseId, adjustmentType, quantityDelta, reason, unitCost: customUnitCost } = parsedBody;
    const type = adjustmentType || "CORRECTION";
    const delta = quantityDelta;

    if ((type === "DAMAGED" || type === "LOST") && delta > 0) {
      return res.status(400).json({ error: `Adjustment type ${type} must have a negative quantityDelta.` });
    }

    const entryDate = parsedBody.entryDate ? new Date(parsedBody.entryDate) : new Date();
    if (Number.isNaN(entryDate.getTime())) {
      return res.status(400).json({ error: "Invalid entryDate provided." });
    }

    const adjCode = await generateCode("StockAdjustment", "materials");
    const jvCode = await AccountingAutomationService.generateJvCode("JV-ADJ");

    const result = await withSerializableTransaction(async (tx) => {
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const material = await tx.material.findUnique({ where: { id: materialId } });
      if (!material) {
        const err: any = new Error("Material not found.");
        err.httpStatus = 404;
        throw err;
      }

      let wh = warehouseId
        ? await tx.warehouse.findUnique({ where: { id: warehouseId } })
        : await tx.warehouse.findFirst({ where: { isDefault: true } });
      if (!wh) {
        wh = await tx.warehouse.create({
          data: { code: "WH-MAIN", name: "Main Yanbu Central Warehouse", location: "Yanbu", isDefault: true, isActive: true },
        });
      }

      const existingWs = await tx.warehouseStock.findUnique({
        where: { warehouseId_materialId: { warehouseId: wh.id, materialId } },
      });
      const otherStocksCount = existingWs ? 1 : await tx.warehouseStock.count({ where: { materialId } });
      const currentWhQty = existingWs ? existingWs.quantity : (otherStocksCount === 0 ? material.quantity : 0);
      if (currentWhQty + delta < (existingWs?.reservedQuantity ?? 0)) {
        const err: any = new Error(`Adjustment would make stock negative (current: ${currentWhQty}, delta: ${delta}).`);
        err.httpStatus = 409;
        throw err;
      }

      const oldCost = existingWs?.avgUnitCost ?? material.unitCost;
      const hasCustomUnitCost = customUnitCost !== undefined && customUnitCost !== null;
      if (hasCustomUnitCost && (!Number.isFinite(Number(customUnitCost)) || Number(customUnitCost) < 0))
        throw Object.assign(new Error("Invalid unit cost."), { httpStatus: 400 });

      // 3e: Positive stock adjustment with custom unit cost requires finance:approve + reason, and maker-checker above configurable threshold
      if (delta > 0 && hasCustomUnitCost) {
        if (!hasPermission(role, "finance", "approve")) {
          throw Object.assign(
            new Error("Positive stock adjustment with a custom unit cost requires finance:approve authority."),
            { httpStatus: 403, code: "STOCK_ADJUSTMENT_FINANCE_APPROVAL_REQUIRED" }
          );
        }
      }

      const effectiveUnitCost = roundHalala(Number(delta > 0 ? (hasCustomUnitCost ? customUnitCost : oldCost) : oldCost));
      const blendedCost = delta > 0 ? roundHalala((currentWhQty * oldCost + delta * effectiveUnitCost) / (currentWhQty + delta)) : oldCost;
      const totalValue = roundHalala(Math.abs(delta) * effectiveUnitCost);

      const sysSettings = await getSystemSettings(tx);
      const approvalThreshold = Number.isFinite(Number(sysSettings.stockAdjustmentApprovalThreshold))
        ? Number(sysSettings.stockAdjustmentApprovalThreshold)
        : 5000;

      if (delta > 0 && hasCustomUnitCost && totalValue > approvalThreshold) {
        const pendingAdj = await tx.stockAdjustment.create({
          data: {
            code: adjCode,
            materialId,
            warehouseId: wh.id,
            adjustmentType: type,
            quantityDelta: delta,
            unitCost: effectiveUnitCost,
            totalValue,
            reason: String(reason).trim(),
            status: "PENDING_APPROVAL",
            journalEntryId: null,
            createdBy: user?.email || role,
            createdById: user?.id || null,
          },
          include: { material: true, warehouse: true },
        });
        await logAudit(
          "CREATE",
          "StockAdjustment",
          pendingAdj.id,
          `Submitted PENDING_APPROVAL ${type} stock adjustment ${adjCode} (+${delta} @ custom cost SAR ${effectiveUnitCost.toFixed(2)}, total SAR ${totalValue.toFixed(2)} > threshold SAR ${approvalThreshold.toFixed(2)})`,
          user || role,
          tx
        );
        return { ...pendingAdj, journalEntry: null, requiresApproval: true, threshold: approvalThreshold };
      }

      await tx.warehouseStock.upsert({
        where: { warehouseId_materialId: { warehouseId: wh.id, materialId } },
        update: {
          quantity: roundHalala(currentWhQty + delta),
          avgUnitCost: blendedCost,
        },
        create: {
          warehouseId: wh.id,
          materialId,
          quantity: roundHalala(currentWhQty + delta),
          reservedQuantity: 0,
          avgUnitCost: blendedCost,
        },
      });

      await tx.material.update({
        where: { id: materialId },
        data: { quantity: roundHalala(Math.max(0, material.quantity + delta)) },
      });

      // Post balanced GL Journal Entry for inventory valuation impact
      let journalEntry = null;
      if (totalValue > 0) {
        await AccountingAutomationService.ensureChartOfAccounts(tx);
        const invAcc = await tx.account.findUnique({ where: { code: "1300" } });
        const offsetAcc = await tx.account.findUnique({ where: { code: type === "OPENING_BALANCE" ? "3010" : "5010" } });
        if ((invAcc && !invAcc.isActive) || (offsetAcc && !offsetAcc.isActive)) {
          const err: any = new Error("INACTIVE_GL_ACCOUNT: Required inventory adjustment GL account is inactive.");
          err.httpStatus = 409;
          err.code = "INACTIVE_GL_ACCOUNT";
          throw err;
        }
        if (invAcc && offsetAcc) {
          const isIncrease = delta > 0;
          journalEntry = await postJournalEntry(tx, {
            code: jvCode,
            entryDate,
            description: `Inventory Stock Adjustment ${adjCode} (${type}): ${reason}`,
            referenceType: "STOCK_ADJUSTMENT",
            referenceId: adjCode,
            lines: isIncrease
              ? [
                  { accountId: invAcc.id, debit: totalValue, credit: 0, description: `Debit Inventory (1300) for ${adjCode}` },
                  { accountId: offsetAcc.id, debit: 0, credit: totalValue, description: `Credit ${offsetAcc.name} (${offsetAcc.code}) for ${adjCode}` },
                ]
              : [
                  { accountId: offsetAcc.id, debit: totalValue, credit: 0, description: `Debit Inventory Write-off (${offsetAcc.code}) for ${adjCode}` },
                  { accountId: invAcc.id, debit: 0, credit: totalValue, description: `Credit Inventory (1300) for ${adjCode}` },
                ],
            actor: user || role,
          });
        }
      }

      const adjustment = await tx.stockAdjustment.create({
        data: {
          code: adjCode,
          materialId,
          warehouseId: wh.id,
          adjustmentType: type,
          quantityDelta: delta,
          unitCost: effectiveUnitCost,
          totalValue,
          reason: String(reason).trim(),
          status: "POSTED",
          journalEntryId: journalEntry?.id || null,
          createdBy: user?.email || role,
          createdById: user?.id || null,
        },
        include: { material: true, warehouse: true },
      });

      await tx.materialMovement.create({
        data: {
          code: `MOV-ADJ-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
          materialId,
          warehouseId: wh.id,
          type: "ADJUSTMENT",
          quantity: Math.abs(delta),
          unitCost: effectiveUnitCost,
          journalEntryId: journalEntry?.id || null,
          reference: adjCode,
          notes: `${type} (${delta > 0 ? "+" : ""}${delta}): ${reason}`,
          createdBy: user?.email || role,
        },
      });

      await logAudit("CREATE", "StockAdjustment", adjustment.id, `Posted ${type} stock adjustment ${adjCode} (${delta > 0 ? "+" : ""}${delta} ${material.unit}, SAR ${totalValue.toFixed(2)})`, user || role, tx);
      return { ...adjustment, journalEntry };
    });

    res.status((result as any)?.requiresApproval ? 202 : 201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Failed to post stock adjustment", () => ({ error: e.message || "Failed to post stock adjustment", ...(e.code ? { code: e.code } : {}) }));
  }
});

// 3e: Maker-checker approval for high-value positive custom-unit-cost stock adjustments
router.post("/adjustments/:id/approve", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Finance approval permission required to approve stock adjustments.", code: "STOCK_ADJUSTMENT_FINANCE_APPROVAL_REQUIRED" });
    }
    if (!validateStrictBody(StockAdjustmentApproveSchema, req, res)) return;

    const result = await withSerializableTransaction(async (tx) => {
      const adj = await tx.stockAdjustment.findUnique({
        where: { id: req.params.id },
        include: { material: true, warehouse: true },
      });
      if (!adj) throw Object.assign(new Error("Stock adjustment not found."), { httpStatus: 404 });
      if (adj.status !== "PENDING_APPROVAL") {
        throw Object.assign(new Error(`Stock adjustment ${adj.code} is not pending approval (current: ${adj.status}).`), { httpStatus: 409 });
      }
      if (adj.createdById && user?.id && adj.createdById === user.id) {
        throw Object.assign(
          new Error("Maker-checker violation: a different finance approver must approve this stock adjustment."),
          { httpStatus: 403, code: "STOCK_ADJUSTMENT_SELF_APPROVAL_DENIED" }
        );
      }

      const entryDate = new Date();
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const whId = adj.warehouseId!;
      const existingWs = await tx.warehouseStock.findUnique({
        where: { warehouseId_materialId: { warehouseId: whId, materialId: adj.materialId } },
      });
      const currentWhQty = existingWs ? existingWs.quantity : 0;
      const oldCost = existingWs?.avgUnitCost ?? adj.material.unitCost;
      const blendedCost = roundHalala((currentWhQty * oldCost + adj.quantityDelta * adj.unitCost) / (currentWhQty + adj.quantityDelta));

      await tx.warehouseStock.upsert({
        where: { warehouseId_materialId: { warehouseId: whId, materialId: adj.materialId } },
        update: { quantity: roundHalala(currentWhQty + adj.quantityDelta), avgUnitCost: blendedCost },
        create: { warehouseId: whId, materialId: adj.materialId, quantity: roundHalala(currentWhQty + adj.quantityDelta), reservedQuantity: 0, avgUnitCost: blendedCost },
      });
      await tx.material.update({
        where: { id: adj.materialId },
        data: { quantity: roundHalala(Math.max(0, adj.material.quantity + adj.quantityDelta)) },
      });

      let journalEntry = null;
      if (adj.totalValue > 0) {
        await AccountingAutomationService.ensureChartOfAccounts(tx);
        const invAcc = await tx.account.findUnique({ where: { code: "1300" } });
        const offsetAcc = await tx.account.findUnique({ where: { code: adj.adjustmentType === "OPENING_BALANCE" ? "3010" : "5010" } });
        if (invAcc && offsetAcc) {
          const jvCode = await AccountingAutomationService.generateJvCode("JV-ADJ", tx);
          journalEntry = await postJournalEntry(tx, {
            code: jvCode,
            entryDate,
            description: `Approved Inventory Stock Adjustment ${adj.code} (${adj.adjustmentType}): ${adj.reason}`,
            referenceType: "STOCK_ADJUSTMENT",
            referenceId: adj.code,
            lines: [
              { accountId: invAcc.id, debit: adj.totalValue, credit: 0, description: `Debit Inventory (1300) for ${adj.code}` },
              { accountId: offsetAcc.id, debit: 0, credit: adj.totalValue, description: `Credit ${offsetAcc.name} (${offsetAcc.code}) for ${adj.code}` },
            ],
            actor: user || role,
          });
        }
      }

      const posted = await tx.stockAdjustment.update({
        where: { id: adj.id },
        data: {
          status: "POSTED",
          journalEntryId: journalEntry?.id || null,
          approvedById: user?.id || null,
          approvedAt: entryDate,
        },
        include: { material: true, warehouse: true },
      });

      await tx.materialMovement.create({
        data: {
          code: `MOV-ADJ-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
          materialId: adj.materialId,
          warehouseId: whId,
          type: "ADJUSTMENT",
          quantity: Math.abs(adj.quantityDelta),
          unitCost: adj.unitCost,
          journalEntryId: journalEntry?.id || null,
          reference: adj.code,
          notes: `Approved ${adj.adjustmentType} (+${adj.quantityDelta}): ${adj.reason}`,
          createdBy: user?.email || role,
        },
      });

      await logAudit("APPROVE", "StockAdjustment", posted.id, `Approved & posted ${posted.adjustmentType} stock adjustment ${posted.code} (+${posted.quantityDelta}, SAR ${posted.totalValue.toFixed(2)})`, user || role, tx);
      return { ...posted, journalEntry };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Failed to approve stock adjustment", () => ({ error: e.message || "Failed to approve stock adjustment", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 5. CYCLE COUNTING & RECONCILIATION
// ============================================================================
router.get("/cycle-counts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawCounts, total] = await Promise.all([
      prisma.cycleCount.findMany({
        include: { warehouse: true, items: { include: { material: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.cycleCount.count(),
    ]);
    const { items: counts } = applyPaginationHeaders(res, rawCounts, pagination.limit, total);
    res.json(maskEntity(counts, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list cycle counts");
  }
});

router.post("/cycle-counts", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const parsedBody = validateStrictBody(CycleCountCreateSchema, req, res);
    if (!parsedBody) return;
    const { warehouseId, notes, items } = parsedBody;

    const code = await generateCode("CycleCount", "materials");
    const count = await withSerializableTransaction(async (tx) => {
      const prepared = [];
      for (const raw of items) {
        const mat = await tx.material.findUnique({ where: { id: raw.materialId } });
        if (!mat) continue;
        const ws = await tx.warehouseStock.findUnique({
          where: { warehouseId_materialId: { warehouseId, materialId: mat.id } },
        });
        const otherStocksCount = ws ? 1 : await tx.warehouseStock.count({ where: { materialId: mat.id } });
        const systemQty = ws ? ws.quantity : (otherStocksCount === 0 ? mat.quantity : 0);
        const countedQty = Number(raw.countedQty);
        if (raw.countedQty == null || !Number.isFinite(countedQty) || countedQty<0) throw Object.assign(new Error("Invalid counted quantity."),{httpStatus:400});
        const varianceQty = roundHalala(countedQty - systemQty);
        const unitCost = roundHalala(ws?.avgUnitCost || mat.unitCost);
        prepared.push({
          materialId: mat.id,
          systemQty,
          countedQty,
          varianceQty,
          unitCost,
          varianceValue: roundHalala(varianceQty * unitCost),
        });
      }

      return tx.cycleCount.create({
        data: {
          code,
          warehouseId,
          status: "DRAFT",
          notes: notes || null,
          createdBy: user?.email || role,
          items: { create: prepared },
        },
        include: { warehouse: true, items: { include: { material: true } } },
      });
    });

    res.status(201).json(maskEntity(count, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create cycle count");
  }
});

router.post("/cycle-counts/:id/reconcile", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const parsedBody = validateStrictBody(CycleCountReconcileSchema, req, res);
    if (!parsedBody) return;
    const entryDate = parsedBody.entryDate ? new Date(parsedBody.entryDate) : new Date();
    if (Number.isNaN(entryDate.getTime())) {
      return res.status(400).json({ error: "Invalid entryDate provided." });
    }

    const jvCode = await AccountingAutomationService.generateJvCode("JV-CC");
    const reconciled = await withSerializableTransaction(async (tx) => {
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const cc = await tx.cycleCount.findUnique({
        where: { id: req.params.id },
        include: { items: { include: { material: true } }, warehouse: true },
      });
      if (!cc) {
        const err: any = new Error("Cycle count not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (cc.status === "RECONCILED") {
        const err: any = new Error("Cycle count is already reconciled.");
        err.httpStatus = 409;
        throw err;
      }

      const creator = cc.createdBy && cc.createdBy !== "SYSTEM" ? cc.createdBy : null;
      if (creator && isSameActor(creator, user, role)) {
        const err: any = new Error("Separation of Duties violation: Cycle count creator cannot reconcile their own cycle count.");
        err.httpStatus = 403;
        err.code = "CYCLE_COUNT_SELF_RECONCILE";
        throw err;
      }

      let netVarianceValue = 0;
      for (const item of cc.items) {
        const mat = await tx.material.findUnique({ where: { id: item.materialId } });
        const ws = await tx.warehouseStock.findUnique({
          where: { warehouseId_materialId: { warehouseId: cc.warehouseId, materialId: item.materialId } },
        });
        const otherStocksCount = ws ? 1 : await tx.warehouseStock.count({ where: { materialId: item.materialId } });
        const currentWarehouseQty = ws ? Number(ws.quantity || 0) : (otherStocksCount === 0 ? Number(mat?.quantity || 0) : 0);
        const currentReservedQty = ws ? Number(ws.reservedQuantity || 0) : 0;

        if (item.countedQty < currentReservedQty) {
          const err: any = new Error(
            `Cannot reconcile ${mat?.name || item.materialId}: countedQty (${item.countedQty}) is less than reservedQuantity (${currentReservedQty}).`
          );
          err.httpStatus = 409;
          err.code = "COUNTED_BELOW_RESERVED";
          throw err;
        }

        const liveVarianceQty = roundHalala(item.countedQty - currentWarehouseQty);
        const unitCost = roundHalala(ws?.avgUnitCost || item.unitCost || mat?.unitCost || 0);
        const liveVarianceValue = roundHalala(liveVarianceQty * unitCost);

        await tx.cycleCountItem.update({
          where: { id: item.id },
          data: {
            systemQty: currentWarehouseQty,
            varianceQty: liveVarianceQty,
            unitCost,
            varianceValue: liveVarianceValue,
          },
        });

        if (Math.abs(liveVarianceQty) < 0.0001) continue;
        netVarianceValue = roundHalala(netVarianceValue + liveVarianceValue);

        await tx.warehouseStock.upsert({
          where: { warehouseId_materialId: { warehouseId: cc.warehouseId, materialId: item.materialId } },
          update: { quantity: item.countedQty },
          create: {
            warehouseId: cc.warehouseId,
            materialId: item.materialId,
            quantity: item.countedQty,
            reservedQuantity: 0,
            avgUnitCost: unitCost,
          },
        });
        if (mat) {
          await tx.material.update({
            where: { id: item.materialId },
            data: { quantity: Math.max(0, roundHalala(Number(mat.quantity || 0) + liveVarianceQty)) },
          });
        }
      }

      if (Math.abs(netVarianceValue) >= 0.01) {
        await AccountingAutomationService.ensureChartOfAccounts(tx);
        const invAcc = await tx.account.findUnique({ where: { code: "1300" } });
        const expAcc = await tx.account.findUnique({ where: { code: "5010" } });
        if ((invAcc && !invAcc.isActive) || (expAcc && !expAcc.isActive)) {
          const err: any = new Error("INACTIVE_GL_ACCOUNT: Required cycle count reconciliation GL account is inactive.");
          err.httpStatus = 409;
          err.code = "INACTIVE_GL_ACCOUNT";
          throw err;
        }
        if (invAcc && expAcc) {
          const absVal = Math.abs(netVarianceValue);
          const isGain = netVarianceValue > 0;
          await postJournalEntry(tx, {
            code: jvCode,
            entryDate,
            description: `Cycle Count ${cc.code} Inventory Reconciliation Variance (${cc.warehouse.code})`,
            referenceType: "CYCLE_COUNT",
            referenceId: cc.id,
            lines: isGain
              ? [
                  { accountId: invAcc.id, debit: absVal, credit: 0, description: `Debit Inventory (1300) gain for ${cc.code}` },
                  { accountId: expAcc.id, debit: 0, credit: absVal, description: `Credit COGS Variance (5010) for ${cc.code}` },
                ]
              : [
                  { accountId: expAcc.id, debit: absVal, credit: 0, description: `Debit Inventory Shrinkage (5010) for ${cc.code}` },
                  { accountId: invAcc.id, debit: 0, credit: absVal, description: `Credit Inventory (1300) for ${cc.code}` },
                ],
            actor: user || role,
          });
        }
      }

      const updated = await tx.cycleCount.update({
        where: { id: cc.id },
        data: { status: "RECONCILED" },
        include: { warehouse: true, items: { include: { material: true } } },
      });

      await logAudit("UPDATE", "CycleCount", cc.id, `Reconciled Cycle Count ${cc.code} (Net Variance SAR ${netVarianceValue.toFixed(2)})`, user || role, tx);
      return updated;
    });

    res.json(maskEntity(reconciled, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Failed to reconcile cycle count", () => ({ error: e.message || "Failed to reconcile cycle count", ...(e.code ? { code: e.code } : {}) }));
  }
});

export default router;
