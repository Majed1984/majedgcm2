import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (
      !hasPermission(role, "admin", "view") &&
      !hasPermission(role, "finance", "approve") &&
      !hasPermission(role, "proposals", "approve")
    ) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { entity, entityId, search } = req.query;
    const where: any = {};
    if (entity) where.entity = String(entity);
    if (entityId) where.entityId = String(entityId);
    if (search) {
      where.OR = [
        { entity: { contains: String(search) } },
        { code: { contains: String(search) } },
        { action: { contains: String(search) } },
        { details: { contains: String(search) } }
      ];
    }
    const logs = await prisma.auditLog.findMany({ 
      where, 
      orderBy: { createdAt: 'desc' },
      take: 100
    });
    res.json(logs);
  });

  // --- Manpower Endpoints ---
  
  
  // --- WORKERS ---
  
  
  
  // --- MANPOWER ROUTES ---

export default router;
