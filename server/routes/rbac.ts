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

  const isRbacAdmin = (role: string) => role === "Admin" || role === "System Admin";

  router.get("/roles", (req, res) => {
    const role = String((req as any).user?.role || "");
    if (isRbacAdmin(role)) {
      return res.json({ roles: ROLES });
    }
    return res.json({ roles: role ? [role] : [] });
  });


  router.get("/permissions", (req, res) => {
    const role = String((req as any).user?.role || "");
    if (isRbacAdmin(role)) {
      return res.json({ permissions: PERMISSIONS });
    }
    const ownPermissions: Record<string, Record<string, string[]>> = {};
    for (const [mod, actions] of Object.entries(PERMISSIONS as Record<string, Record<string, string[]>>)) {
      const modPerms: Record<string, string[]> = {};
      for (const [action, roles] of Object.entries(actions || {})) {
        if (Array.isArray(roles) && roles.includes(role)) {
          modPerms[action] = [role];
        }
      }
      if (Object.keys(modPerms).length > 0) {
        ownPermissions[mod] = modPerms;
      }
    }
    return res.json({ permissions: ownPermissions });
  });

  // Invoice Ready Records

export default router;
