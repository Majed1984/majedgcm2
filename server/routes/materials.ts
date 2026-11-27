import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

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
    const isRestricted = shouldMask(role, "procurement_costs") && !(role === "Admin" || role === "System Admin" || role === "Finance Manager" || role === "Procurement Manager" || role === "Project Manager" || role === "MD / Executive Director");
    const processed = items.map(it => {
      return {
        ...it,
        unitCost: isRestricted ? 0 : it.unitCost
      };
    });
    
    res.json({ items: processed, total, page, pageSize });
  });


  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "create")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `MAT-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

      const item = await prisma.material.create({
        data: {
          code,
          name: req.body.name,
          description: req.body.description,
          quantity: parseFloat(req.body.quantity || 0),
          minStock: parseFloat(req.body.minStock || 10),
          unitCost: parseFloat(req.body.unitCost || 0),
          unit: req.body.unit || "PCS",
          status: "ACTIVE"
        }
      });

      await logAudit(
        "CREATE",
        "Material",
        item.id,
        `Registered stock material item ${item.name} (${item.code})`,
        role
      );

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

    // Cost masking
    const isRestricted = shouldMask(role, "procurement_costs") && !(role === "Admin" || role === "System Admin" || role === "Finance Manager" || role === "Procurement Manager" || role === "Project Manager" || role === "MD / Executive Director");
    res.json({
      ...item,
      unitCost: isRestricted ? 0 : item.unitCost
    });
  });


  router.post("/:id/receive", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const matId = req.params.id;
      const qty = parseFloat(req.body.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: "Invalid quantity specified." });
      }

      const code = await generateCode("MaterialMovement", "materials");

      // Atomic append-only stock movement transaction
      const { mvt, mat } = await prisma.$transaction(async (tx) => {
        const currentMat = await tx.material.findUnique({ where: { id: matId } });
        if (!currentMat) {
          throw Object.assign(new Error("Material not found"), { statusCode: 404 });
        }
        const createdMvt = await tx.materialMovement.create({
          data: {
            code,
            materialId: matId,
            type: "RECEIVE",
            quantity: qty,
            reference: req.body.reference || null,
            notes: req.body.notes || "Stock Intake"
          }
        });

        await tx.material.update({
          where: { id: matId },
          data: { quantity: { increment: qty } }
        });

        return { mvt: createdMvt, mat: currentMat };
      });

      await logAudit(
        "CREATE",
        "MaterialMovement",
        mvt.id,
        `Received ${qty} units of material ${mat.name} (${mat.code})`,
        role
      );

      res.json(mvt);
    } catch (e: any) {
      if (e?.statusCode === 404) return res.status(404).json({ error: e.message });
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to record stock receipt." });
    }
  });


  router.post("/:id/issue", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    try {
      const matId = req.params.id;
      const qty = parseFloat(req.body.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: "Invalid quantity specified." });
      }

      const code = await generateCode("MaterialMovement", "materials");

      // Atomic stock check + append-only stock movement transaction
      const { mvt, mat } = await prisma.$transaction(async (tx) => {
        const currentMat = await tx.material.findUnique({ where: { id: matId } });
        if (!currentMat) {
          throw Object.assign(new Error("Material not found"), { statusCode: 404 });
        }
        const updated = await tx.material.updateMany({
          where: { id: matId, quantity: { gte: qty } },
          data: { quantity: { decrement: qty } }
        });
        if (updated.count === 0) {
          throw Object.assign(
            new Error(`Insufficient stock. Current quantity: ${currentMat.quantity} units.`),
            { statusCode: 400 }
          );
        }

        const createdMvt = await tx.materialMovement.create({
          data: {
            code,
            materialId: matId,
            type: "ISSUE",
            quantity: qty,
            reference: req.body.reference || null,
            notes: req.body.notes || "Stock Issuance"
          }
        });

        return { mvt: createdMvt, mat: currentMat };
      });

      await logAudit(
        "CREATE",
        "MaterialMovement",
        mvt.id,
        `Issued ${qty} units of material ${mat.name} (${mat.code})`,
        role
      );

      res.json(mvt);
    } catch (e: any) {
      if (e?.statusCode === 404) return res.status(404).json({ error: e.message });
      if (e?.statusCode === 400) return res.status(400).json({ error: e.message });
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to record stock issuance." });
    }
  });





export default router;
