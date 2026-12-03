import express from "express";
import { prisma, hasPermission, shouldMask, maskEntity, logAudit, roundHalala } from "../utils";
import { AccountingAutomationService } from "../services/accounting-automation.service";

const router = express.Router();

const VALID_MOVEMENT_TYPES = new Set(["RECEIVE", "ISSUE"]);
const materialLocks = new Map<string, Promise<any>>();

async function postMaterialMovementGl(
  tx: any,
  params: {
    movementId: string;
    movementCode: string;
    materialCode: string;
    materialName: string;
    type: "RECEIVE" | "ISSUE";
    quantity: number;
    unitCost: number;
  }
) {
  const totalValue = roundHalala(Number(params.quantity || 0) * Number(params.unitCost || 0));
  if (totalValue <= 0) return null;

  const invAcc = await tx.account.findUnique({ where: { code: "1300" } });
  if (!invAcc || !invAcc.isActive) return null;

  let debitAcc: any = null;
  let creditAcc: any = null;
  let description = "";

  if (params.type === "RECEIVE") {
    const grnAccrualAcc = await tx.account.findUnique({ where: { code: "2020" } });
    const apAcc = grnAccrualAcc?.isActive ? grnAccrualAcc : await tx.account.findUnique({ where: { code: "2010" } });
    if (!apAcc || !apAcc.isActive) return null;
    debitAcc = invAcc;
    creditAcc = apAcc;
    description = `Material Receipt ${params.movementCode}: ${params.materialName} (${params.materialCode}) x ${params.quantity}`;
  } else {
    const cogsAcc = await tx.account.findUnique({ where: { code: "5010" } });
    if (!cogsAcc || !cogsAcc.isActive) return null;
    debitAcc = cogsAcc;
    creditAcc = invAcc;
    description = `Material Issuance ${params.movementCode}: ${params.materialName} (${params.materialCode}) x ${params.quantity}`;
  }

  const jvCode = await AccountingAutomationService.generateJvCode("JV-MAT", tx);
  const entryDate = new Date();
  const jv = await tx.journalEntry.create({
    data: {
      code: jvCode,
      entryDate,
      description,
      referenceType: "MATERIAL_MOVEMENT",
      referenceId: params.movementId,
      status: "POSTED",
      totalDebit: totalValue,
      totalCredit: totalValue,
      lines: {
        create: [
          {
            accountId: debitAcc.id,
            debit: totalValue,
            credit: 0,
            description: `Debit ${debitAcc.code} (${debitAcc.name}) for ${params.movementCode}`,
          },
          {
            accountId: creditAcc.id,
            debit: 0,
            credit: totalValue,
            description: `Credit ${creditAcc.code} (${creditAcc.name}) for ${params.movementCode}`,
          },
        ],
      },
    },
  });

  const applyDelta = async (acc: { id: string; type: string }, debit: number, credit: number) => {
    const isDebitNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
    const delta = roundHalala(isDebitNormal ? debit - credit : credit - debit);
    if (delta === 0) return;
    await tx.account.update({
      where: { id: acc.id },
      data: { balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) } },
    });
  };
  await applyDelta(debitAcc, totalValue, 0);
  await applyDelta(creditAcc, 0, totalValue);

  await tx.materialMovement.update({
    where: { id: params.movementId },
    data: { journalEntryId: jv.id },
  });

  return jv;
}

async function ensureDefaultWarehouse(tx: any) {
  let wh = await tx.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
  if (!wh) wh = await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  if (!wh) {
    wh = await tx.warehouse.create({
      data: {
        code: "WH-MAIN",
        name: "Main Yanbu Central Warehouse",
        location: "Yanbu Industrial City, KSA",
        isDefault: true,
        isActive: true,
      },
    });
  }
  return wh;
}

async function syncWarehouseStock(
  tx: any,
  materialId: string,
  delta: number,
  unitCost: number,
  priorMaterialQty: number,
  preferredWarehouseId?: string | null
) {
  const wh = preferredWarehouseId
    ? await tx.warehouse.findUnique({ where: { id: preferredWarehouseId } })
    : await ensureDefaultWarehouse(tx);
  if (!wh) return null;

  const existingWs = await tx.warehouseStock.findUnique({
    where: { warehouseId_materialId: { warehouseId: wh.id, materialId } },
  });

  if (delta > 0) {
    const otherStocksCount = existingWs ? 1 : await tx.warehouseStock.count({ where: { materialId } });
    const baseQty = existingWs ? existingWs.quantity : (otherStocksCount === 0 ? priorMaterialQty : 0);
    await tx.warehouseStock.upsert({
      where: { warehouseId_materialId: { warehouseId: wh.id, materialId } },
      update: { quantity: { increment: delta } },
      create: {
        warehouseId: wh.id,
        materialId,
        quantity: baseQty + delta,
        reservedQuantity: 0,
        avgUnitCost: unitCost,
      },
    });
  } else if (delta < 0) {
    const issueQty = Math.abs(delta);
    const allStocks = await tx.warehouseStock.findMany({ where: { materialId }, orderBy: { quantity: "desc" } });
    if (allStocks.length === 0) {
      await tx.warehouseStock.create({
        data: {
          warehouseId: wh.id,
          materialId,
          quantity: Math.max(0, priorMaterialQty - issueQty),
          reservedQuantity: 0,
          avgUnitCost: unitCost,
        },
      });
    } else {
      let remaining = issueQty;
      const ordered = existingWs
        ? [existingWs, ...allStocks.filter((s: any) => s.id !== existingWs.id)]
        : allStocks;
      for (const st of ordered) {
        if (remaining <= 0) break;
        const available = Math.max(0, st.quantity - st.reservedQuantity);
        const take = Math.min(available, remaining);
        if (take > 0) {
          await tx.warehouseStock.update({
            where: { id: st.id },
            data: { quantity: { decrement: take } },
          });
          remaining -= take;
        }
      }
    }
  }

  return wh;
}

async function withMaterialLock<T>(materialId: string, fn: () => Promise<T>): Promise<T> {
  const previous = materialLocks.get(materialId) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chain = previous.then(() => current);
  materialLocks.set(materialId, chain);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (materialLocks.get(materialId) === chain) {
      materialLocks.delete(materialId);
    }
  }
}

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view")) {
      return res.status(403).json({ error: "Access denied." });
    }
    
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 25;
    const search = (req.query.search as string || "").trim();
    
    const where: any = search ? {
      OR: [
        { code: { contains: search } },
        { name: { contains: search } },
        { description: { contains: search } }
      ]
    } : {};
    
    const [items, total] = await Promise.all([
      prisma.material.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize
      }),
      prisma.material.count({ where })
    ]);
    
    // Cost masking for restricted roles ("Restricted" instead of misleading 0)
    const isRestricted = shouldMask(role, "procurement_costs");
    const processed = items.map(it => {
      return {
        ...it,
        unitCost: isRestricted ? "Restricted" : it.unitCost
      };
    });
    
    res.json({ items: processed, total, page, pageSize });
  });


  router.post("/", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "create")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `MAT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

      const name = String(req.body.name || "").trim();
      if (!name) {
        return res.status(400).json({ error: "Material name is required." });
      }
      const openingQty = parseFloat(req.body.quantity || 0);
      const parsedMinStock = parseFloat(req.body.minStock ?? 10);
      const parsedUnitCost = parseFloat(req.body.unitCost || 0);
      if (isNaN(openingQty) || openingQty < 0) {
        return res.status(400).json({ error: "Opening quantity cannot be negative." });
      }
      if (isNaN(parsedMinStock) || parsedMinStock < 0) {
        return res.status(400).json({ error: "Minimum stock threshold cannot be negative." });
      }
      if (isNaN(parsedUnitCost) || parsedUnitCost < 0) {
        return res.status(400).json({ error: "Unit cost cannot be negative." });
      }

      const item = await prisma.$transaction(async (tx) => {
        const created = await tx.material.create({
          data: {
            code,
            name,
            description: req.body.description,
            quantity: openingQty,
            minStock: parsedMinStock,
            unitCost: parsedUnitCost,
            unit: req.body.unit || "PCS",
            status: "ACTIVE"
          }
        });

        const wh = await ensureDefaultWarehouse(tx);
        await tx.warehouseStock.upsert({
          where: { warehouseId_materialId: { warehouseId: wh.id, materialId: created.id } },
          update: { quantity: openingQty, avgUnitCost: parsedUnitCost },
          create: {
            warehouseId: wh.id,
            materialId: created.id,
            quantity: openingQty,
            reservedQuantity: 0,
            avgUnitCost: parsedUnitCost,
          },
        });

        if (openingQty > 0) {
          const mvtCode = `MVT-${year}-${Date.now().toString().slice(-6)}-INIT`;
          await tx.materialMovement.create({
            data: {
              code: mvtCode,
              materialId: created.id,
              warehouseId: wh.id,
              type: "RECEIVE",
              quantity: openingQty,
              unitCost: parsedUnitCost,
              reference: "OPENING_BALANCE",
              notes: "Opening Stock Inventory Balance",
              createdBy: user?.name || user?.email || role || "Admin"
            }
          });
        }

        await logAudit(
          "CREATE",
          "Material",
          created.id,
          `Registered stock material item ${created.name} (${created.code})`,
          user || role,
          tx
        );

        return created;
      });

      res.json(maskEntity(item, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create material item." });
    }
  });


  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "view")) {
      return res.status(403).json({ error: "Access denied." });
    }
    const item = await prisma.material.findUnique({
      where: { id: req.params.id },
      include: { movements: { orderBy: { createdAt: "desc" } } }
    });
    if (!item) return res.status(404).json({ error: "Material not found" });

    const isRestricted = shouldMask(role, "procurement_costs");
    res.json({
      ...item,
      unitCost: isRestricted ? "Restricted" : item.unitCost,
      movements: (item.movements || []).map((m) => ({
        ...m,
        unitCost: isRestricted ? "Restricted" : m.unitCost,
      })),
    });
  });

  // Wave C2: Edit Material Master SKU (name, description, unit, minStock, unitCost, status, barcode)
  router.put("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied: Cannot edit materials." });
    }
    try {
      const existing = await prisma.material.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "Material not found." });

      const isRestricted = shouldMask(role, "procurement_costs");
      const data: Record<string, any> = {};
      if (req.body.name !== undefined && String(req.body.name).trim()) {
        data.name = String(req.body.name).trim();
      }
      if (req.body.description !== undefined) {
        data.description = req.body.description ? String(req.body.description).trim() : null;
      }
      if (req.body.unit !== undefined && String(req.body.unit).trim()) {
        data.unit = String(req.body.unit).trim();
      }
      if (req.body.category !== undefined && String(req.body.category).trim()) {
        data.category = String(req.body.category).trim();
      }
      if (req.body.itemType !== undefined) {
        const itType = String(req.body.itemType).trim().toUpperCase();
        if (["PRODUCT", "SERVICE"].includes(itType)) data.itemType = itType;
      }
      if (req.body.status !== undefined) {
        const st = String(req.body.status).trim().toUpperCase();
        if (["ACTIVE", "INACTIVE", "DISCONTINUED"].includes(st)) data.status = st;
      }
      if (req.body.minStock !== undefined && req.body.minStock !== "") {
        const ms = parseFloat(req.body.minStock);
        if (Number.isNaN(ms) || ms < 0) {
          return res.status(400).json({ error: "minStock must be a non-negative number." });
        }
        data.minStock = ms;
      }
      if (!isRestricted && req.body.unitCost !== undefined && req.body.unitCost !== "" && req.body.unitCost !== "Restricted") {
        const uc = parseFloat(req.body.unitCost);
        if (Number.isNaN(uc) || uc < 0) {
          return res.status(400).json({ error: "unitCost must be a non-negative number." });
        }
        data.unitCost = Math.round((uc + Number.EPSILON) * 100) / 100;
      }

      const updated = await prisma.material.update({
        where: { id: existing.id },
        data,
      });

      await logAudit(
        "UPDATE",
        "Material",
        updated.id,
        `Updated material master SKU ${updated.code} (${updated.name})`,
        user || role
      );

      res.json({
        ...updated,
        unitCost: isRestricted ? "Restricted" : updated.unitCost,
      });
    } catch (e: any) {
      res.status(500).json({ error: "Failed to update material item.", details: e.message });
    }
  });


  router.post("/:id/receive", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const matId = req.params.id;
      const qty = parseFloat(req.body.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: "Invalid quantity specified." });
      }

      await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), prisma);

      const result = await withMaterialLock(matId, async () => {
        return await prisma.$transaction(async (tx) => {
          await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);

          const mat = await tx.material.findUnique({ where: { id: matId } });
          if (!mat) {
            const err: any = new Error("Material not found");
            err.httpStatus = 404;
            throw err;
          }

          const year = new Date().getFullYear();
          const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
          const code = `MVT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

          const wh = await syncWarehouseStock(
            tx,
            matId,
            qty,
            Number(mat.unitCost || 0),
            mat.quantity,
            req.body.warehouseId || null
          );

          const mvt = await tx.materialMovement.create({
            data: {
              code,
              materialId: matId,
              warehouseId: wh?.id || null,
              type: "RECEIVE",
              quantity: qty,
              unitCost: Number(mat.unitCost || 0),
              reference: req.body.reference || null,
              notes: req.body.notes || "Stock Intake",
              createdBy: user?.name || user?.email || role || "Storekeeper"
            }
          });

          await tx.material.update({
            where: { id: matId },
            data: { quantity: { increment: qty } }
          });

          const jv = await postMaterialMovementGl(tx, {
            movementId: mvt.id,
            movementCode: mvt.code,
            materialCode: mat.code,
            materialName: mat.name,
            type: "RECEIVE",
            quantity: qty,
            unitCost: Number(mat.unitCost || 0),
          });

          await logAudit(
            "CREATE",
            "MaterialMovement",
            mvt.id,
            `Received ${qty} units of material ${mat.name} (${mat.code})`,
            user || role,
            tx
          );

          return { ...mvt, journalEntryId: jv?.id || mvt.journalEntryId || null };
        });
      });

      res.json(maskEntity(result, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to record stock receipt." });
    }
  });


  router.post("/:id/issue", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const matId = req.params.id;
      const qty = parseFloat(req.body.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: "Invalid quantity specified." });
      }

      await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), prisma);

      const result = await withMaterialLock(matId, async () => {
        return await prisma.$transaction(async (tx) => {
          await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);

          const mat = await tx.material.findUnique({ where: { id: matId } });
          if (!mat) {
            const err: any = new Error("Material not found");
            err.httpStatus = 404;
            throw err;
          }

          // Respect reserved warehouse stock before issuing
          const allStocks = await tx.warehouseStock.findMany({ where: { materialId: matId } });
          const totalReserved = allStocks.reduce((sum, s) => sum + Number(s.reservedQuantity || 0), 0);
          const unreservedAvailable = Math.max(0, Number(mat.quantity || 0) - totalReserved);
          if (unreservedAvailable < qty) {
            const err: any = new Error(
              totalReserved > 0
                ? `Insufficient unreserved stock. On hand: ${mat.quantity}, Reserved for Sales Orders: ${totalReserved}, Available: ${unreservedAvailable}.`
                : `Insufficient stock. Current quantity: ${mat.quantity} units.`
            );
            err.httpStatus = 400;
            err.code = "INSUFFICIENT_STOCK";
            throw err;
          }

          // Atomic conditional decrement: only succeeds if quantity >= qty
          const updated = await tx.material.updateMany({
            where: {
              id: matId,
              quantity: { gte: qty }
            },
            data: {
              quantity: { decrement: qty }
            }
          });

          if (updated.count === 0) {
            const err: any = new Error(`Insufficient stock. Current quantity: ${mat.quantity} units.`);
            err.httpStatus = 400;
            err.code = "INSUFFICIENT_STOCK";
            throw err;
          }

          const wh = await syncWarehouseStock(
            tx,
            matId,
            -qty,
            Number(mat.unitCost || 0),
            mat.quantity,
            req.body.warehouseId || null
          );

          const year = new Date().getFullYear();
          const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
          const code = `MVT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

          const mvt = await tx.materialMovement.create({
            data: {
              code,
              materialId: matId,
              warehouseId: wh?.id || null,
              type: "ISSUE",
              quantity: qty,
              unitCost: Number(mat.unitCost || 0),
              reference: req.body.reference || req.body.projectId || null,
              notes: req.body.notes || (req.body.projectId ? `Dispatched to Project ${req.body.projectId}` : "Stock Issuance"),
              createdBy: user?.name || user?.email || role || "Storekeeper"
            }
          });

          // Cross-module project cost handoff when issued to a valid project
          if (req.body.projectId) {
            const targetProject = await tx.project.findUnique({ where: { id: String(req.body.projectId) } });
            if (targetProject) {
              const issueCost = Math.round(((qty * Number(mat.unitCost || 0)) + Number.EPSILON) * 100) / 100;
              await tx.projectCost.create({
                data: {
                  projectId: targetProject.id,
                  code: `PCOST-MAT-${Date.now().toString().slice(-6)}-${uniqueSuffix}`,
                  category: "Materials",
                  description: `Material Issue: ${mat.name} (${mat.code}) x ${qty} ${mat.unit}`,
                  quantity: qty,
                  unit: mat.unit,
                  unitCost: Number(mat.unitCost || 0),
                  estimatedCost: 0,
                  actualCost: issueCost,
                  reference: mvt.code,
                  sourceModule: "MATERIALS",
                  sourceKey: mvt.id,
                  notes: mvt.notes || undefined
                }
              });
              if (issueCost > 0) {
                await tx.project.update({
                  where: { id: targetProject.id },
                  data: { actualCost: { increment: issueCost } }
                });
              }
            }
          }

          const jv = await postMaterialMovementGl(tx, {
            movementId: mvt.id,
            movementCode: mvt.code,
            materialCode: mat.code,
            materialName: mat.name,
            type: "ISSUE",
            quantity: qty,
            unitCost: Number(mat.unitCost || 0),
          });

          await logAudit(
            "CREATE",
            "MaterialMovement",
            mvt.id,
            `Issued ${qty} units of material ${mat.name} (${mat.code})`,
            user || role,
            tx
          );

          return { ...mvt, journalEntryId: jv?.id || mvt.journalEntryId || null };
        });
      });

      res.status(201).json(maskEntity(result, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message, code: e.code });
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to record stock issuance.", details: e.message });
    }
  });

  router.post("/:id/movements", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const matId = req.params.id;
      const qty = parseFloat(req.body.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: "Invalid quantity specified." });
      }

      const rawType = typeof req.body.type === "string" ? req.body.type.trim().toUpperCase() : "";
      if (!VALID_MOVEMENT_TYPES.has(rawType)) {
        return res.status(400).json({
          error: `Invalid movement type "${req.body.type}". Allowed values are RECEIVE or ISSUE.`,
          code: "INVALID_MOVEMENT_TYPE"
        });
      }
      const type = rawType as "RECEIVE" | "ISSUE";

      await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), prisma);

      const result = await withMaterialLock(matId, async () => {
        return await prisma.$transaction(async (tx) => {
          await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);

          const mat = await tx.material.findUnique({ where: { id: matId } });
          if (!mat) {
            const err: any = new Error("Material not found");
            err.httpStatus = 404;
            throw err;
          }

          let wh: any = null;
          if (type === "ISSUE") {
            const allStocks = await tx.warehouseStock.findMany({ where: { materialId: matId } });
            const totalReserved = allStocks.reduce((sum, s) => sum + Number(s.reservedQuantity || 0), 0);
            const unreservedAvailable = Math.max(0, Number(mat.quantity || 0) - totalReserved);
            if (unreservedAvailable < qty) {
              const err: any = new Error(
                totalReserved > 0
                  ? `Insufficient unreserved stock. On hand: ${mat.quantity}, Reserved for Sales Orders: ${totalReserved}, Available: ${unreservedAvailable}.`
                  : `Insufficient stock. Current quantity: ${mat.quantity} units.`
              );
              err.httpStatus = 400;
              err.code = "INSUFFICIENT_STOCK";
              throw err;
            }

            const updated = await tx.material.updateMany({
              where: {
                id: matId,
                quantity: { gte: qty }
              },
              data: {
                quantity: { decrement: qty }
              }
            });

            if (updated.count === 0) {
              const err: any = new Error(`Insufficient stock. Current quantity: ${mat.quantity} units.`);
              err.httpStatus = 400;
              err.code = "INSUFFICIENT_STOCK";
              throw err;
            }
            wh = await syncWarehouseStock(tx, matId, -qty, Number(mat.unitCost || 0), mat.quantity, req.body.warehouseId || null);
          } else {
            await tx.material.update({
              where: { id: matId },
              data: {
                quantity: { increment: qty }
              }
            });
            wh = await syncWarehouseStock(tx, matId, qty, Number(mat.unitCost || 0), mat.quantity, req.body.warehouseId || null);
          }

          const year = new Date().getFullYear();
          const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
          const code = `MVT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

          const mvt = await tx.materialMovement.create({
            data: {
              code,
              materialId: matId,
              warehouseId: wh?.id || null,
              type,
              quantity: qty,
              unitCost: Number(mat.unitCost || 0),
              reference: req.body.reference || req.body.projectId || null,
              notes: req.body.notes || (req.body.projectId ? `Dispatched to Project ${req.body.projectId}` : "Stock Movement"),
              createdBy: user?.name || user?.email || role || "Storekeeper"
            }
          });

          const jv = await postMaterialMovementGl(tx, {
            movementId: mvt.id,
            movementCode: mvt.code,
            materialCode: mat.code,
            materialName: mat.name,
            type,
            quantity: qty,
            unitCost: Number(mat.unitCost || 0),
          });

          await logAudit(
            "CREATE",
            "MaterialMovement",
            mvt.id,
            `Movement ${type} of ${qty} units for material ${mat.name} (${mat.code})`,
            user || role,
            tx
          );

          return { ...mvt, journalEntryId: jv?.id || mvt.journalEntryId || null };
        });
      });

      res.status(201).json(maskEntity(result, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message, code: e.code });
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to record movement.", details: e.message });
    }
  });

export default router;
