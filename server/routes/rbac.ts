import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.use((req, res, next) => {
    if (!(req as any).user?.id || !(req as any).user?.role) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    next();
  });

  router.get("/roles", (req, res) => {
    res.json({ roles: ROLES });
  });


  router.get("/permissions", (req, res) => {
    res.json({ permissions: PERMISSIONS });
  });

  // Invoice Ready Records

export default router;
