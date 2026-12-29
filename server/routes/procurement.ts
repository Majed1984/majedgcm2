import { sendRouteError, sendServerError } from "../lib/http-runtime";
import crypto from "node:crypto";
import {projectOperation} from '../services/project-operation';
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, PurchaseOrderUpdateSchema, formatZodValidationError, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, notifyApproverRoles, ai, Type, roundHalala, withSerializableTransaction, isSameActor, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import {
  validateStrictBody,
  SupplierCreateSchema,
  PurchaseOrderCreateSchema,
  PurchaseOrderStrictUpdateSchema,
  GrnCreateSchema,
  VerifyThreeWayMatchSchema,
  VendorInvoiceApproveByPoSchema,
  VendorInvoiceApproveRootSchema,
  VendorBillReasonSchema,
} from "../validation/group4-schemas";
import { APPROVAL_ROUTING_MATRIX, HIGH_VALUE_PO_SOD_THRESHOLD } from "../../src/lib/approvalRouting";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generatePurchaseOrderHtml } from "../lib/templates/purchaseOrderPdfTemplate";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { ThreeWayMatchingService } from "../modules/procurement/three-way-matching.service";
import { recomputeSalesOrderProcurementStatus } from "../modules/commercial/material-trading.service";

const router = express.Router();

  router.get("/material-options", async (req, res) => {
    const role = (req as any).user?.role;
    if (!hasPermission(role, "procurement", "view")) return res.status(403).json({ error: "Access denied" });
    const page = Math.max(1, Number.parseInt(String(req.query.page || 1)) || 1);
    const pageSize = 100;
    const [items, total] = await Promise.all([prisma.material.findMany({ select: { id: true, code: true, name: true, unit: true }, orderBy: { id: "asc" }, skip: (page-1)*pageSize, take: pageSize }), prisma.material.count()]);
    res.json({ items, total, page, pageSize });
  });

  router.get("/pos/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view") || shouldMask(role, "procurement_costs")) {
      return res.status(403).json({ error: "Access denied. Procurement cost clearance required to export purchase order PDF." });
    }
    try {
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const html = generatePurchaseOrderHtml({ po });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_PO_${po.code}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate purchase order PDF:", e);
      return sendServerError(res, req, e, "Failed to generate purchase order PDF");
    }
  });

  router.get("/pos", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view purchase orders." });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const rows = await prisma.purchaseOrder.findMany({
      include: {
        items: true,
        vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
        salesOrder: {
          select: { id: true, code: true, status: true, clientPoNumber: true, client: { select: { id: true, name: true } } },
        },
        rfq: { select: { id: true, code: true, title: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...paginationPrismaArgs(pagination),
    });
    const { items } = applyPaginationHeaders(res, rows, pagination.limit);
    const projectIds = items.map(p => p.projectId).filter(Boolean) as string[];
    const projects = projectIds.length > 0 
      ? await prisma.project.findMany({ where: { id: { in: projectIds } } })
      : [];
    const projectMap = new Map(projects.map(p => [p.id, p]));
    const enriched = items.map(p => ({
      ...p,
      project: p.projectId ? projectMap.get(p.projectId) || null : null
    }));
    res.json(maskEntity(enriched, role));
  });


  // --- Suppliers / Vendors Management Endpoints ---
  router.get("/suppliers", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const supplierRows = await prisma.client.findMany({
        where: { type: "VENDOR" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      });
      const { items: suppliers } = applyPaginationHeaders(res, supplierRows, pagination.limit);
      const supplierIds = suppliers.map((s) => s.id);
      const [groupedByVendorId, unlinkedPos] = supplierIds.length > 0
        ? await Promise.all([
            prisma.purchaseOrder.groupBy({
              by: ["vendorId"],
              where: { status: { not: "REJECTED" }, vendorId: { in: supplierIds } },
              _count: { id: true },
              _sum: { totalAmount: true },
            }),
            prisma.purchaseOrder.groupBy({
              by: ["supplierName"],
              where: { status: { not: "REJECTED" }, vendorId: null },
              _count: { id: true },
              _sum: { totalAmount: true },
            }),
          ])
        : [[], []];

      const vendorStats = new Map<string, { count: number; sum: number }>();
      for (const row of groupedByVendorId) {
        if (row.vendorId) {
          vendorStats.set(row.vendorId, {
            count: row._count.id,
            sum: Number(row._sum.totalAmount || 0),
          });
        }
      }
      const unlinkedStats = new Map<string, { count: number; sum: number }>();
      for (const row of unlinkedPos) {
        const key = String(row.supplierName || "").trim().toLowerCase();
        if (!key) continue;
        const prev = unlinkedStats.get(key) || { count: 0, sum: 0 };
        unlinkedStats.set(key, {
          count: prev.count + row._count.id,
          sum: prev.sum + Number(row._sum.totalAmount || 0),
        });
      }

      const maskCosts = shouldMask(role, "procurement_costs");
      const enriched = suppliers.map((s) => {
        const direct = vendorStats.get(s.id) || { count: 0, sum: 0 };
        const byName = unlinkedStats.get(s.name.trim().toLowerCase()) || { count: 0, sum: 0 };
        const poCount = direct.count + byName.count;
        const totalCommitted = Math.round((direct.sum + byName.sum + Number.EPSILON) * 100) / 100;
        return {
          ...s,
          poCount,
          totalCommitted: maskCosts ? "Restricted" : totalCommitted,
        };
      });
      res.json(maskEntity(enriched, role));
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to list suppliers");
    }
  });

  router.post("/suppliers", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const body = validateStrictBody(SupplierCreateSchema, req, res);
    if (!body) return;
    try {
      const { name, code, email, phone, vatNumber, taxNumber, crNumber } = body;
      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: "Supplier name is required." });
      }
      const supplierCode = code ? String(code).trim().toUpperCase() : await generateCode("Vendor", "procurement");
      const supplier = await prisma.client.create({
        data: {
          name: String(name).trim(),
          code: supplierCode,
          type: "VENDOR",
          email: email || null,
          phone: phone || null,
          vatNumber: vatNumber || taxNumber || null,
          crNumber: crNumber || null,
          status: "ACTIVE"
        }
      });

      await logAudit("CREATE", "Supplier", supplier.id, `Created supplier ${supplier.name} (${supplier.code})`, user || role);
      res.status(201).json(maskEntity(supplier, role));
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to create supplier");
    }
  });

  router.post("/pos", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot issue purchase orders." });
    }
    const body = validateStrictBody(PurchaseOrderCreateSchema, req, res);
    if (!body) return;
    try {
      const supplierName = String(body.supplierName || body.supplier || "").trim() || "General Vendor";
      const { projectId, items, requisitionId } = body;
      const requestedVendorId = body.vendorId || body.supplierId || null;
      let resolvedVendorId: string | null = null;
      if (requestedVendorId) {
        const v = await prisma.client.findUnique({ where: { id: String(requestedVendorId) }, select: { id: true } });
        if (v) resolvedVendorId = v.id;
      } else if (supplierName && supplierName !== "General Vendor") {
        const vByName = await prisma.client.findFirst({
          where: { name: supplierName, type: "VENDOR" },
          select: { id: true },
        });
        if (vByName) resolvedVendorId = vByName.id;
      }
      if (!Array.isArray(items) || !items.length || items.some(it => !it || !String(it.description || "").trim()
        || !Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0
        || it.unitPrice == null || !String(it.unitPrice).trim() || !Number.isFinite(Number(it.unitPrice)) || Number(it.unitPrice) < 0))
        return res.status(400).json({error:"Purchase orders require valid quantities and non-negative prices."});
      const totalAmount = roundHalala(items.reduce((sum, it) => sum + roundHalala(Number(it.quantity)*Number(it.unitPrice)),0));
      if (!Number.isSafeInteger(Math.round(totalAmount*100))) return res.status(400).json({error:"Invalid order amount."});

      // Validate SMR status BEFORE creating PO so unapproved SMRs never leave orphan PO records
      if (requisitionId) {
        const smr = await prisma.siteMaterialRequisition.findUnique({ where: { id: requisitionId } });
        if (!smr) {
          return res.status(404).json({ error: "Linked Site Material Requisition not found." });
        }
        if (smr.status !== "APPROVED") {
          return res.status(400).json({
            error: `Cannot link PO to Site Material Requisition ${smr.code} in '${smr.status}' status. SMR must be APPROVED first.`,
            code: "INVALID_SMR_STATE"
          });
        }
      }

      const generatedCode = await generateCode("PO", "procurement");
      const code = body.code ? String(body.code).trim() : generatedCode;

      const allowedDeliveryModes = ["WAREHOUSE_STOCK", "DIRECT_SITE", "BACK_TO_BACK_SALES", "DROP_SHIP"];
      const rawDeliveryMode = String(body.deliveryMode || "WAREHOUSE_STOCK").trim().toUpperCase();
      const normalizedDeliveryMode = allowedDeliveryModes.includes(rawDeliveryMode)
        ? rawDeliveryMode
        : "WAREHOUSE_STOCK";

      const po = await withSerializableTransaction(async (tx) => {
        if (requisitionId) {
          const conflict = (message:string) => Object.assign(new Error(message),{httpStatus:409});
          const claimed = await tx.siteMaterialRequisition.updateMany({
            where:{id:requisitionId, status:"APPROVED",projectId:projectId || "",purchaseOrders:{none:{status:{notIn:["REJECTED","CANCELLED"]}}}},
            data:{status:"PO_CREATED"},
          });
          if (claimed.count !== 1) throw conflict("Requisition no longer available for this project.");
          const remaining = await tx.siteMaterialRequisitionItem.findMany({where:{requisitionId}});
          for (const it of items) {
            const i = remaining.findIndex(row => row.quantity === Number(it.quantity)
              && (it.materialId && row.materialId ? it.materialId === row.materialId : row.description.trim() === it.description.trim()));
            if (i < 0) throw conflict("PO lines must match the approved requisition.");
            const [row] = remaining.splice(i,1);
            it.materialId = row.materialId || it.materialId;
            it.description = row.description;
          }
          if (remaining.length) throw conflict("All approved requisition lines are required.");
        }
        const created = await projectOperation(tx,'purchaseOrder','create',{
          data: {
            code,
            projectId: projectId || null,
            requisitionId: requisitionId || null,
            createdById: user.id,
            salesOrderId: body.salesOrderId || null,
            rfqId: body.rfqId || null,
            vendorId: resolvedVendorId,
            supplierName,
            deliveryMode: normalizedDeliveryMode,
            totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100,
            status: "DRAFT"
          }
        });

        if (items && Array.isArray(items)) {
          for (const it of items) {
            await tx.poItem.create({
              data: {
                poId: created.id,
                salesOrderItemId: it.salesOrderItemId || null,
                materialId: it.materialId || null,
                description: it.description,
                quantity: Number(it.quantity),
                unitPrice: Number(it.unitPrice),
                receivedQuantity: 0
              }
            });
          }
        }

        await logAudit(
          "CREATE",
          "PurchaseOrder",
          created.id,
          `Issued Purchase Order ${created.code} to ${created.supplierName} for SAR ${created.totalAmount.toLocaleString()}`,
          user || role,
          tx
        );

        return tx.purchaseOrder.findUnique({
          where: { id: created.id },
          include: {
            items: true,
            vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
          },
        });
      });

      res.status(201).json(maskEntity(po, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendRouteError(res, req, e, e?.httpStatus, "Failed to issue purchase order", () => ({error:e.httpStatus ? e.message : "Failed to issue purchase order"}));
    }
  });


  router.get("/pos/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view purchase order details." });
    }
    const item = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        items: true,
        grns: true,
        vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
        salesOrder: {
          select: { id: true, code: true, status: true, clientPoNumber: true, client: { select: { id: true, name: true } } },
        },
        rfq: { select: { id: true, code: true, title: true } },
      }
    });
    if (!item) return res.status(404).json({ error: "Purchase Order not found" });
    let project = item.projectId ? await prisma.project.findUnique({ where: { id: item.projectId } }) : null;
    if (project) {
      (project as any).name = (project as any).title || (project as any).name;
    }
    res.json(maskEntity({ ...item, project }, role));
  });


  router.put("/pos/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "procurement", "approve")) {
      return res.status(403).json({ error: "Access denied: Role cannot update purchase orders." });
    }
    
    const validation = PurchaseOrderStrictUpdateSchema.safeParse(req.body ?? {});
    if (!validation.success) {
      return res.status(400).json(formatZodValidationError(validation.error));
    }

    try {
      const current = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "Not found" });
      
      if (validation.data.status && !checkTransition("PurchaseOrder", current.status, validation.data.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }

      if (
        validation.data.status &&
        validation.data.status !== current.status &&
        ["APPROVED", "ORDERED", "ISSUED", "REJECTED", "CANCELLED"].includes(validation.data.status)
      ) {
        if (!hasPermission(role, "procurement", "approve")) {
          return res.status(403).json({
            error: `Access denied: Procurement approval permission required to transition PO to ${validation.data.status}.`
          });
        }
        if (
          ["APPROVED", "ORDERED", "ISSUED"].includes(validation.data.status) &&
          Number(current.totalAmount || 0) >= HIGH_VALUE_PO_SOD_THRESHOLD
        ) {
          const creatorAudit = await prisma.auditLog.findFirst({
            where: { entity: "PurchaseOrder", entityId: current.id, action: { in: ["CREATE", "create"] } },
            orderBy: { createdAt: "asc" },
            select: { actorId: true, details: true },
          });
          const maker = current.createdById || creatorAudit?.actorId;
          if (!maker || !user?.id || maker === user.id) {
            return res.status(403).json({
              error: `Separation of Duties violation: High-value Purchase Orders at or above SAR ${HIGH_VALUE_PO_SOD_THRESHOLD.toLocaleString()} require an independent approver.`,
            });
          }
        }
      }

      const safeUpdate: Record<string, any> = {};
      if (validation.data.supplierName !== undefined) safeUpdate.supplierName = validation.data.supplierName;
      if (validation.data.status !== undefined) safeUpdate.status = validation.data.status;
      if (validation.data.totalAmount !== undefined && ["DRAFT", "PENDING_APPROVAL"].includes(current.status)) {
        if (validation.data.totalAmount !== current.totalAmount) return res.status(400).json({error:"PO totals are derived from order lines."});
      }

      const po = await withSerializableTransaction(async tx => {
        const updated = await projectOperation(tx, 'purchaseOrder', 'update', {
          where: { id: req.params.id, status: current.status }, data: safeUpdate
        });
        if (updated.requisitionId && ["REJECTED", "CANCELLED"].includes(updated.status)) {
          await tx.siteMaterialRequisition.updateMany({
            where: { id: updated.requisitionId, status: "PO_CREATED",
              purchaseOrders: { none: { status: { notIn: ["REJECTED", "CANCELLED"] } } } },
            data: { status: "APPROVED" }
          });
        }
        await logAudit("UPDATE", "PurchaseOrder", updated.id,
          `Updated Purchase Order ${updated.code} status to ${updated.status}`, user, tx);
        return updated;
      });
      if (po.status === "PENDING_APPROVAL" && current.status !== "PENDING_APPROVAL") {
        await notifyApproverRoles(
          APPROVAL_ROUTING_MATRIX.purchase_order.requiredRoles,
          "Purchase Order Pending Approval",
          `Purchase Order ${po.code} (${po.supplierName}) requires approval from Procurement Manager, Finance Manager, or Executive Director.`,
          { excludeUserId: user?.id, projectId: po.projectId }
        ).catch(() => {});
      }
      res.json(maskEntity(po, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to update Purchase Order");
    }
  });

  // --- GRN (Goods Receipt Note) Endpoint ---

  router.post("/pos/:id/grn", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "create") && !hasPermission(role, "procurement", "edit")) {
      return res.status(403).json({ error: "Access denied: Role cannot record goods receipts." });
    }
    const body = validateStrictBody(GrnCreateSchema, req, res);
    if (!body) return;
    try {
      const result = await withSerializableTransaction(async tx => {
        const poId = req.params.id;
        await tx.purchaseOrder.updateMany({ where: { id: poId }, data: { id: poId } });
        const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { items: true } });
        const fail = (message: string, code: string, httpStatus = 400): never => { throw Object.assign(new Error(message), { code, httpStatus }); };
        if (!po) fail("Purchase Order not found", "PO_NOT_FOUND", 404);
        // Normalize every supported input shape before validation. Never guess an unknown line.
        const raw: Array<{ itemId?: string | null; poItemId?: string | null; id?: string | null; receivedQuantity?: number }> = Array.isArray(body.items) ? body.items : body.itemReceipts && typeof body.itemReceipts === "object"
          ? Object.entries(body.itemReceipts).map(([itemId, receivedQuantity]) => ({ itemId, receivedQuantity }))
          : body.receivedQty !== undefined && po.items.length === 1 ? [{ itemId: po.items[0].id, receivedQuantity: body.receivedQty }] : [];
        const quantities = new Map<string, number>();
        for (const line of raw) {
          const id = String(line.itemId || line.poItemId || line.id || "");
          const qty = Number(line.receivedQuantity);
          if (!po.items.some(item => item.id === id)) fail("Receipt contains an item outside this purchase order.", "GRN_INVALID_ITEM");
          if (!Number.isFinite(qty) || qty < 0) fail("Received quantity must be finite and non-negative.", "GRN_INVALID_QUANTITY");
          quantities.set(id, (quantities.get(id) || 0) + qty);
        }
        if (body.code && (typeof body.code !== "string" || body.code.length > 150)) fail("Invalid receipt identity.", "GRN_INVALID_CODE");
        const receiptHash = crypto.createHash("sha256").update(JSON.stringify({ poId, warehouseId: body.warehouseId || null, materialSelections: Array.isArray(body.items) ? body.items.map((line: any)=>[line.itemId || line.poItemId || line.id, line.materialId || null]).sort(([a],[b])=>String(a).localeCompare(String(b))) : [], quantities: [...quantities].sort(([a],[b])=>a.localeCompare(b)) })).digest("hex");
        const code = body.code || (req.headers["idempotency-key"] ? `GRN-${String(req.headers["idempotency-key"]).slice(0,100)}` : `GRN-${crypto.randomUUID()}`);
        const existing = await tx.grn.findUnique({ where: { code } });
        if (existing) {
          if (existing.poId !== poId || existing.receiptHash !== receiptHash) fail("Receipt identity was already used for different contents.", "GRN_IDEMPOTENCY_MISMATCH", 409);
          const journalEntry = await tx.journalEntry.findUnique({ where: { referenceType_referenceId: { referenceType: "GRN", referenceId: existing.id } }, include: { lines: { include: { account: true } } } });
          return { ...existing, journalEntry, poStatus: po.status, idempotent: true };
        }
        if (!["APPROVED", "ORDERED", "ISSUED", "GRN_PENDING", "PARTIALLY_RECEIVED"].includes(po.status)) {
          fail("Purchase order must be approved and open for receipt.", "PO_NOT_RECEIVABLE");
        }
        if (body.inspectionPassed === false) fail("Receipt cannot be accepted after a failed inspection.", "GRN_INSPECTION_FAILED");
        const receipts = po.items.filter(item => (quantities.get(item.id) || 0) > 0);
        if (!receipts.length) fail("At least one positive receipt quantity is required.", "GRN_EMPTY");
        for (const item of receipts) {
          if (item.receivedQuantity + quantities.get(item.id)! > item.quantity * 1.05 + 0.001) fail("Cumulative receipt exceeds the 5% tolerance.", "GRN_OVER_RECEIPT");
          if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) fail("Invalid purchase order price.", "GRN_INVALID_PRICE");
        }
        await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);
        const isDirectExpenseMode = po.deliveryMode === "DIRECT_SITE" || po.deliveryMode === "DROP_SHIP";
        const linkedSalesOrder = po.salesOrderId
          ? await tx.salesOrder.findUnique({
              where: { id: po.salesOrderId },
              include: { items: true },
            })
          : null;
        let warehouse: any = null;
        if (!isDirectExpenseMode) {
          const preferredWhId = body.warehouseId || linkedSalesOrder?.warehouseId || null;
          warehouse = preferredWhId
            ? await tx.warehouse.findFirst({ where: { id: String(preferredWhId), isActive: true } })
            : await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] });
          if (!warehouse) fail("Select an active warehouse before receiving stock.", "GRN_WAREHOUSE_REQUIRED");
        }
        const grn = await tx.grn.create({ data: { code, receiptHash, poId, receivedBy: body.receivedBy || (req as any).user?.name || role } });
        let value = 0;
        // Stable lock order prevents stock lost updates across different POs.
        const mapped: Array<{ item: typeof po.items[number]; materialId: string }> = [];
        for (const item of receipts) {
          if (isDirectExpenseMode) continue;
          let materialId = item.materialId || (Array.isArray(body.items) ? body.items.find((line: any) => (line.itemId || line.poItemId || line.id) === item.id)?.materialId : null);
          if (materialId && item.materialId && materialId !== item.materialId) fail("Cannot replace an established SKU at receipt.", "GRN_MATERIAL_MISMATCH");
          if (!materialId) {
            const candidates = await tx.material.findMany({ where: { OR: [{ name: item.description }, { code: item.description }] }, take: 2 });
            if (candidates.length !== 1) fail("Map each PO line to a unique material SKU before warehouse receipt.", "GRN_MATERIAL_REQUIRED");
            materialId = candidates[0].id;
            await tx.poItem.update({ where: { id: item.id }, data: { materialId } });
          }
          await tx.poItem.update({ where: { id: item.id }, data: { materialId } });
          mapped.push({ item, materialId });
        }
        for (const id of [...new Set(mapped.map(line => line.materialId))].sort()) {
          const locked = await tx.material.updateMany({ where: { id }, data: { id } });
          if (!locked.count) fail("Mapped material no longer exists.", "GRN_MATERIAL_REQUIRED");
        }
        for (const item of receipts) {
          const qty = quantities.get(item.id)!;
          value = Math.round((value + qty * item.unitPrice) * 100) / 100;
          await tx.poItem.update({ where: { id: item.id }, data: { receivedQuantity: { increment: qty } } });
          const mapping = mapped.find(line => line.item.id === item.id);
          if (!mapping) continue;
          const material = await tx.material.findUniqueOrThrow({ where: { id: mapping.materialId } });
          const stock = await tx.warehouseStock.findUnique({ where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: material.id } } });
          const stockCount = stock ? 1 : await tx.warehouseStock.count({ where: { materialId: material.id } });
          const previousQty = stock?.quantity ?? (stockCount === 0 ? material.quantity : 0);
          const nextQty = previousQty + qty;
          const avgUnitCost = Math.round(((previousQty * (stock?.avgUnitCost ?? material.unitCost) + qty * item.unitPrice) / nextQty) * 100) / 100;

          // Auto-reserve received stock for Back-to-Back Sales Order fulfillment
          let allocForSalesOrder = 0;
          if (linkedSalesOrder && po.deliveryMode === "BACK_TO_BACK_SALES") {
            const soItem =
              (item.salesOrderItemId ? linkedSalesOrder.items.find((si) => si.id === item.salesOrderItemId) : null) ||
              linkedSalesOrder.items.find((si) => si.materialId === material.id);
            if (soItem) {
              const remainingNeed = Math.max(
                0,
                roundHalala(Number(soItem.quantity) - Number(soItem.deliveredQuantity) - Number(soItem.reservedQuantity))
              );
              allocForSalesOrder = roundHalala(Math.min(qty, remainingNeed));
              soItem.reservedQuantity = roundHalala(Number(soItem.reservedQuantity) + allocForSalesOrder);
              soItem.procuredQuantity = roundHalala(Number(soItem.procuredQuantity) + qty);
              await tx.salesOrderItem.update({
                where: { id: soItem.id },
                data: {
                  reservedQuantity: { increment: allocForSalesOrder },
                  procuredQuantity: { increment: qty },
                },
              });
            }
          }

          await tx.warehouseStock.upsert({
            where: { warehouseId_materialId: { warehouseId: warehouse.id, materialId: material.id } },
            create: {
              warehouseId: warehouse.id,
              materialId: material.id,
              quantity: nextQty,
              reservedQuantity: allocForSalesOrder,
              avgUnitCost,
            },
            update: {
              quantity: nextQty,
              avgUnitCost,
              ...(allocForSalesOrder > 0 ? { reservedQuantity: { increment: allocForSalesOrder } } : {}),
            },
          });
          const totalWacQty = material.quantity + qty;
          const nextUnitCost = totalWacQty <= 0
            ? roundHalala(item.unitPrice)
            : Math.round(((material.quantity * material.unitCost + qty * item.unitPrice) / totalWacQty) * 100) / 100;
          await tx.material.update({ where: { id: material.id }, data: { quantity: { increment: qty }, unitCost: nextUnitCost } });
          await tx.materialMovement.create({ data: { code: `MM-GRN-${crypto.randomUUID()}`, materialId: material.id, warehouseId: warehouse.id,
            type: "RECEIVE", quantity: qty, unitCost: item.unitPrice, reference: grn.code, notes: `PO ${po.code}${linkedSalesOrder ? ` / Back-to-Back ${linkedSalesOrder.code}` : ""}${body.deliveryNote ? ` / DN ${body.deliveryNote}` : ""}`, createdBy: (req as any).user?.name || role } });
        }
        const updated = await tx.poItem.findMany({ where: { poId } });
        const poStatus = updated.every(item => item.receivedQuantity >= item.quantity) ? "DELIVERED" : "PARTIALLY_RECEIVED";
        await projectOperation(tx, "purchaseOrder", "update", { where: { id: poId }, data: { status: poStatus } });
        const journalEntry = await AccountingAutomationService.postGrnAccepted({ grnId: grn.id, totalReceivedValue: value, performedByRole: role,
          debitAccountCode: isDirectExpenseMode ? "5010" : "1300", creditAccountCode: "2020", txClient: tx });

        // Drop-Ship mode: supplier shipped directly to client -> auto-create DELIVERED DeliveryNote & update SO
        let dropShipDeliveryNote: any = null;
        if (linkedSalesOrder && po.deliveryMode === "DROP_SHIP") {
          const dnCode = await generateCode("DeliveryNote", "sales", undefined, tx);
          const dnItemsData = receipts.map((item) => {
            const qty = quantities.get(item.id)!;
            const soItem =
              (item.salesOrderItemId ? linkedSalesOrder.items.find((si) => si.id === item.salesOrderItemId) : null) ||
              (item.materialId ? linkedSalesOrder.items.find((si) => si.materialId === item.materialId) : null);
            return {
              salesOrderItemId: soItem?.id || null,
              materialId: item.materialId || soItem?.materialId || null,
              description: item.description,
              quantity: qty,
              unitCost: roundHalala(item.unitPrice),
              totalCost: roundHalala(qty * item.unitPrice),
            };
          });
          dropShipDeliveryNote = await tx.deliveryNote.create({
            data: {
              code: dnCode,
              salesOrderId: linkedSalesOrder.id,
              clientId: linkedSalesOrder.clientId,
              warehouseId: linkedSalesOrder.warehouseId || null,
              status: "DELIVERED",
              totalCogs: value,
              journalEntryId: journalEntry?.id || null,
              notes: `Auto-recorded Drop-Ship delivery via GRN ${grn.code} (PO ${po.code})`,
              items: { create: dnItemsData },
            },
            include: { items: true },
          });
          for (const dnIt of dnItemsData) {
            if (dnIt.salesOrderItemId) {
              await tx.salesOrderItem.update({
                where: { id: dnIt.salesOrderItemId },
                data: {
                  deliveredQuantity: { increment: dnIt.quantity },
                  procuredQuantity: { increment: dnIt.quantity },
                },
              });
            }
          }
          if (linkedSalesOrder.status !== "INVOICED") {
            const refreshedSoItems = await tx.salesOrderItem.findMany({ where: { salesOrderId: linkedSalesOrder.id } });
            const allDelivered = refreshedSoItems.every((si) => si.deliveredQuantity >= si.quantity - 0.0001);
            await tx.salesOrder.update({
              where: { id: linkedSalesOrder.id },
              data: { status: allDelivered ? "DELIVERED" : "PARTIALLY_DELIVERED" },
            });
          }
        }

        let salesOrderProcurementStatus: string | null = null;
        if (linkedSalesOrder) {
          salesOrderProcurementStatus = await recomputeSalesOrderProcurementStatus(linkedSalesOrder.id, tx);
        }

        await logAudit("CREATE", "Grn", grn.id, `Logged ${grn.code} for ${po.code}${linkedSalesOrder ? ` (linked SO ${linkedSalesOrder.code})` : ""}`, (req as any).user || role, tx);
        return {
          ...grn,
          journalEntry,
          poStatus,
          salesOrderId: linkedSalesOrder?.id || null,
          salesOrderCode: linkedSalesOrder?.code || null,
          salesOrderProcurementStatus,
          dropShipDeliveryNote,
        };
      });
      if ((result as any).salesOrderCode && !(result as any).idempotent) {
        await sendNotification(
          "Sales Manager",
          `Goods Received for ${(result as any).salesOrderCode}`,
          `GRN ${result.code} received (${(result as any).salesOrderProcurementStatus || "UPDATED"}) — ready for client dispatch/invoicing.`
        );
      }
      res.status(201).json(maskEntity(result, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code }));
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to log GRN and receive materials");
    }
  });

  // --- 3-Way Matching & Vendor Invoice Approval Endpoints ---
  // Routed through unified ThreeWayMatchingService.processAndPostVendorBill

  // Verify 3-Way Match Check Endpoint (Dry-run)
  router.post("/pos/:id/verify-3way-match", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "procurement", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const body = validateStrictBody(VerifyThreeWayMatchSchema, req, res);
      if (!body) return;

      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });
      if (!po.items || po.items.length === 0) {
        return res.json({
          passed: false,
          code: "NO_PO_ITEMS",
          error: "Purchase Order has no line items to match against."
        });
      }

      const priorApprovedBills = await prisma.vendorBill.findMany({
        where: { poId: po.id, status: { in: ["APPROVED", "PAID"] } },
        include: { billItems: true }
      });
      const historicalBilledItems: { poItemId: string; quantityBilled: number }[] = [];
      for (const pb of priorApprovedBills) {
        for (const bit of pb.billItems) {
          historicalBilledItems.push({
            poItemId: bit.poItemId,
            quantityBilled: Number(bit.quantityBilled)
          });
        }
      }

      const rawItems = Array.isArray(body.items) && body.items.length > 0
        ? body.items.map((it: any) => {
            const matchedPoItem = po.items.find(
              (pi: any) =>
                (it.poItemId && pi.id === it.poItemId) ||
                (it.description && pi.description?.toLowerCase().trim() === it.description.toLowerCase().trim())
            ) || (body.items!.length === 1 && po.items.length === 1 ? po.items[0] : null);
            return {
              poItemId: it.poItemId || matchedPoItem?.id || "UNKNOWN_PO_ITEM",
              quantityBilled: it.quantityBilled !== undefined ? Number(it.quantityBilled) : Number(it.quantity),
              unitPrice: Number(it.unitPrice),
              description: it.description || matchedPoItem?.description,
            };
          })
        : po.items.map((pi: any) => ({
            poItemId: pi.id,
            quantityBilled: Number(pi.quantity),
            unitPrice: Number(pi.unitPrice),
            description: pi.description,
          }));

      const evalResult = ThreeWayMatchingService.evaluateMatch({
        poItems: po.items,
        billItems: rawItems,
        historicalBilledItems
      });

      if (!evalResult.isMatched) {
        return res.json(maskEntity({
          passed: false,
          code: "MATCHING_TOLERANCE_EXCEEDED",
          error: `3-Way Matching failed: ${evalResult.discrepancies.map(d => d.message).join("; ")}`,
          discrepancies: evalResult.discrepancies
        }, role));
      }

      res.json(maskEntity({ passed: true, summary: evalResult.summary }, role));
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to evaluate 3-way match");
    }
  });

  // Approve Vendor Invoice via unified 3-Way Matching & GL Posting (by PO ID)
  router.post(["/pos/:id/vendor-invoices/approve", "/pos/:id/approve-vendor-invoice"], async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Procurement or Finance approval authority required to approve vendor invoices." });
      }

      const body = validateStrictBody(VendorInvoiceApproveByPoSchema, req, res);
      if (!body) return;

      const invoiceNumber = body.invoiceNumber || body.vendorBillNo || `VINV-${Date.now().toString().slice(-6)}`;
      const simulateGlFailure =
        req.headers["x-simulate-gl-failure"] === "true" || body.simulateGlFailure === true;

      const rawBillItems = body.items || body.billItems;
      const normalizedBillItems = rawBillItems?.map((it) => ({
        poItemId: it.poItemId || undefined,
        description: it.description || undefined,
        quantityBilled: it.quantityBilled,
        quantity: it.quantity,
        unitPrice: Number(it.unitPrice),
      }));

      const { vendorBill, matchResult, journalEntry } =
        await ThreeWayMatchingService.processAndPostVendorBill({
          poId: req.params.id,
          vendorBillNo: invoiceNumber,
          supplierName: body.supplierName || undefined,
          billItems: normalizedBillItems,
          user,
          role,
          requireStrictApproval: true,
          simulateGlFailure,
        });

      res.json({
        success: true,
        matched: true,
        poId: vendorBill.poId,
        poCode: vendorBill.po?.code,
        invoiceNumber,
        vendorBill: maskEntity(vendorBill, role),
        journalEntry: journalEntry ? maskEntity(journalEntry, role) : null,
        matchResult: maskEntity(matchResult, role),
        message: "Vendor invoice verified and approved successfully under 3-way matching rules (0% price tolerance, 5% quantity tolerance)."
      });
    } catch (e: any) {
      if (e.statusCode === 423 || e.httpStatus === 423) {
        return sendRouteError(res, req, e, 423, "Unable to complete the request.", () => ({
          error: e.message,
          code: e.code || "ACCOUNTING_PERIOD_LOCKED",
        }));
      }
      if (e.statusCode === 404) {
        return sendRouteError(res, req, e, 404, "Unable to complete the request.", () => ({ error: e.message }));
      }
      if (e.statusCode === 409 || e.code === "DUPLICATE_VENDOR_BILL") {
        return sendRouteError(res, req, e, 409, "Unable to complete the request.", () => ({
          error: e.message,
          code: e.code || "DUPLICATE_VENDOR_BILL",
          existingBillId: e.existingBillId,
        }));
      }
      if (e.statusCode === 400 || e.code === "MATCHING_TOLERANCE_EXCEEDED" || e.code === "INVALID_BILL_ITEM" || e.code === "NO_PO_ITEMS") {
        return sendRouteError(res, req, e, 400, "Unable to complete the request.", () => ({
          error: e.message,
          code: e.code || "MATCHING_TOLERANCE_EXCEEDED",
          discrepancies: e.discrepancies || [],
        }));
      }
      const fallbackStatus = e.statusCode || e.httpStatus;
      if (fallbackStatus && fallbackStatus >= 400 && fallbackStatus < 500) {
        return sendRouteError(res, req, e, fallbackStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
      }
      sendServerError(res, req, e, "Failed to approve vendor invoice");
    }
  });

  // Approve Vendor Invoice via unified 3-Way Matching & GL Posting (Root Endpoint)
  router.post("/vendor-invoices/approve", async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Procurement or Finance approval authority required to approve vendor invoices." });
      }

      const body = validateStrictBody(VendorInvoiceApproveRootSchema, req, res);
      if (!body) return;

      const { poId, invoiceNumber, vendorBillNo, items, billItems, supplierName } = body;
      if (!poId) {
        return res.status(400).json({ error: "poId is required to perform 3-way matching." });
      }

      const invNum = invoiceNumber || vendorBillNo || `VINV-${Date.now().toString().slice(-6)}`;
      const simulateGlFailure =
        req.headers["x-simulate-gl-failure"] === "true" || body.simulateGlFailure === true;

      const rawBillItems = items || billItems;
      const normalizedBillItems = rawBillItems?.map((it) => ({
        poItemId: it.poItemId || undefined,
        description: it.description || undefined,
        quantityBilled: it.quantityBilled,
        quantity: it.quantity,
        unitPrice: Number(it.unitPrice),
      }));

      const { vendorBill, matchResult, journalEntry } =
        await ThreeWayMatchingService.processAndPostVendorBill({
          poId,
          vendorBillNo: invNum,
          supplierName: supplierName || undefined,
          billItems: normalizedBillItems,
          user,
          role,
          requireStrictApproval: true,
          simulateGlFailure,
        });

      res.json({
        success: true,
        matched: true,
        poId: vendorBill.poId,
        poCode: vendorBill.po?.code,
        invoiceNumber: invNum,
        vendorBill: maskEntity(vendorBill, role),
        journalEntry: journalEntry ? maskEntity(journalEntry, role) : null,
        matchResult: maskEntity(matchResult, role),
        message: "Vendor invoice verified and approved successfully under 3-way matching rules (0% price tolerance, 5% quantity tolerance)."
      });
    } catch (e: any) {
      if (e.statusCode === 423 || e.httpStatus === 423) {
        return sendRouteError(res, req, e, 423, "Unable to complete the request.", () => ({
          error: e.message,
          code: e.code || "ACCOUNTING_PERIOD_LOCKED",
        }));
      }
      if (e.statusCode === 404) {
        return sendRouteError(res, req, e, 404, "Unable to complete the request.", () => ({ error: e.message }));
      }
      if (e.statusCode === 409 || e.code === "DUPLICATE_VENDOR_BILL") {
        return sendRouteError(res, req, e, 409, "Unable to complete the request.", () => ({
          error: e.message,
          code: e.code || "DUPLICATE_VENDOR_BILL",
          existingBillId: e.existingBillId,
        }));
      }
      if (e.statusCode === 400 || e.code === "MATCHING_TOLERANCE_EXCEEDED" || e.code === "INVALID_BILL_ITEM" || e.code === "NO_PO_ITEMS") {
        return sendRouteError(res, req, e, 400, "Unable to complete the request.", () => ({
          error: e.message,
          code: e.code || "MATCHING_TOLERANCE_EXCEEDED",
          discrepancies: e.discrepancies || [],
        }));
      }
      const fallbackStatus = e.statusCode || e.httpStatus;
      if (fallbackStatus && fallbackStatus >= 400 && fallbackStatus < 500) {
        return sendRouteError(res, req, e, fallbackStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
      }
      sendServerError(res, req, e, "Failed to approve vendor invoice");
    }
  });

  // Override-approve a DISCREPANCY / TOLERANCE_EXCEEDED vendor bill (Finance approval required)
  router.post("/vendor-bills/:id/approve-override", async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: finance:approve permission is required to override-approve vendor bills." });
      }
      const body = validateStrictBody(VendorBillReasonSchema, req, res);
      if (!body) return;
      const result = await ThreeWayMatchingService.approveOverrideVendorBill({
        billId: req.params.id,
        reason: body.reason || undefined,
        user,
        role,
      });
      res.json({
        vendorBill: maskEntity(result.vendorBill, role),
        journalEntry: result.journalEntry ? maskEntity(result.journalEntry, role) : null,
      });
    } catch (e: any) {
      const status = e?.statusCode || e?.httpStatus;
      if (status && status >= 400 && status < 500) {
        return sendRouteError(res, req, e, status, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
      }
      sendServerError(res, req, e, "Failed to override-approve vendor bill");
    }
  });

  // Cancel an unapproved / discrepancy vendor bill
  router.post("/vendor-bills/:id/cancel", async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Insufficient permission to cancel vendor bills." });
      }
      const body = validateStrictBody(VendorBillReasonSchema, req, res);
      if (!body) return;
      const cancelled = await ThreeWayMatchingService.cancelVendorBill({
        billId: req.params.id,
        reason: body.reason || undefined,
        user,
        role,
      });
      res.json({ vendorBill: maskEntity(cancelled, role) });
    } catch (e: any) {
      const status = e?.statusCode || e?.httpStatus;
      if (status && status >= 400 && status < 500) {
        return sendRouteError(res, req, e, status, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
      }
      sendServerError(res, req, e, "Failed to cancel vendor bill");
    }
  });

export default router;
