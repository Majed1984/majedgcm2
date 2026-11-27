import express from "express";
import { prisma, hasPermission, shouldMask, logAudit } from "../utils";

const router = express.Router();

const VALID_MOVEMENT_TYPES = new Set(["RECEIVE", "ISSUE"]);
const materialLocks = new Map<string, Promise<any>>();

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
    
    // Cost masking for restricted roles
    const isRestricted = shouldMask(role, "procurement_costs");
    const processed = items.map(it => {
      return {
        ...it,
        unitCost: isRestricted ? 0 : it.unitCost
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

        if (openingQty > 0) {
          const mvtCode = `MVT-${year}-${Date.now().toString().slice(-6)}-INIT`;
          await tx.materialMovement.create({
            data: {
              code: mvtCode,
              materialId: created.id,
              type: "RECEIVE",
              quantity: openingQty,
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

      res.json(item);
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
      unitCost: isRestricted ? 0 : item.unitCost
    });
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

      const result = await withMaterialLock(matId, async () => {
        return await prisma.$transaction(async (tx) => {
          const mat = await tx.material.findUnique({ where: { id: matId } });
          if (!mat) {
            const err: any = new Error("Material not found");
            err.httpStatus = 404;
            throw err;
          }

          const year = new Date().getFullYear();
          const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
          const code = `MVT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

          const mvt = await tx.materialMovement.create({
            data: {
              code,
              materialId: matId,
              type: "RECEIVE",
              quantity: qty,
              reference: req.body.reference || null,
              notes: req.body.notes || "Stock Intake",
              createdBy: user?.name || user?.email || role || "Storekeeper"
            }
          });

          await tx.material.update({
            where: { id: matId },
            data: { quantity: { increment: qty } }
          });

          await logAudit(
            "CREATE",
            "MaterialMovement",
            mvt.id,
            `Received ${qty} units of material ${mat.name} (${mat.code})`,
            user || role,
            tx
          );

          return mvt;
        });
      });

      res.json(result);
    } catch (e: any) {
      if (e?.httpStatus === 404) {
        return res.status(404).json({ error: e.message });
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

      const result = await withMaterialLock(matId, async () => {
        return await prisma.$transaction(async (tx) => {
          const mat = await tx.material.findUnique({ where: { id: matId } });
          if (!mat) {
            const err: any = new Error("Material not found");
            err.httpStatus = 404;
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

          const year = new Date().getFullYear();
          const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
          const code = `MVT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

          const mvt = await tx.materialMovement.create({
            data: {
              code,
              materialId: matId,
              type: "ISSUE",
              quantity: qty,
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

          await logAudit(
            "CREATE",
            "MaterialMovement",
            mvt.id,
            `Issued ${qty} units of material ${mat.name} (${mat.code})`,
            user || role,
            tx
          );

          return mvt;
        });
      });

      res.status(201).json(result);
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

      const result = await withMaterialLock(matId, async () => {
        return await prisma.$transaction(async (tx) => {
          const mat = await tx.material.findUnique({ where: { id: matId } });
          if (!mat) {
            const err: any = new Error("Material not found");
            err.httpStatus = 404;
            throw err;
          }

          if (type === "ISSUE") {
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
          } else {
            await tx.material.update({
              where: { id: matId },
              data: {
                quantity: { increment: qty }
              }
            });
          }

          const year = new Date().getFullYear();
          const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
          const code = `MVT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

          const mvt = await tx.materialMovement.create({
            data: {
              code,
              materialId: matId,
              type,
              quantity: qty,
              reference: req.body.reference || req.body.projectId || null,
              notes: req.body.notes || (req.body.projectId ? `Dispatched to Project ${req.body.projectId}` : "Stock Movement"),
              createdBy: user?.name || user?.email || role || "Storekeeper"
            }
          });

          await logAudit(
            "CREATE",
            "MaterialMovement",
            mvt.id,
            `Movement ${type} of ${qty} units for material ${mat.name} (${mat.code})`,
            user || role,
            tx
          );

          return mvt;
        });
      });

      res.status(201).json(result);
    } catch (e: any) {
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message, code: e.code });
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to record movement.", details: e.message });
    }
  });

export default router;
