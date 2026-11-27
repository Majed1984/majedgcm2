import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const records = await prisma.invoiceReadyRecord.findMany({
        orderBy: { createdAt: "desc" }
      });
      res.json(maskEntity(records, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to fetch invoice-ready records" });
    }
  });


  router.post("/", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "create")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const record = await createInvoiceReadyRecord({
        sourceModule: req.body.sourceModule,
        sourceType: req.body.sourceType,
        clientId: req.body.clientId,
        contractId: req.body.contractId,
        projectId: req.body.projectId,
        milestoneId: req.body.milestoneId,
        stageId: req.body.stageId,
        description: req.body.description,
        amount: parseFloat(req.body.amount),
        createdBy: role
      });
      res.json(record);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create invoice-ready record" });
    }
  });


  router.put("/:id", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const record = await prisma.invoiceReadyRecord.update({
        where: { id: req.params.id },
        data: {
          status: req.body.status // PENDING, INVOICED, BYPASSED
        }
      });
      await logAudit(
        "edit",
        "InvoiceReadyRecord",
        record.id,
        `Updated invoice-ready record ${record.code} status to ${record.status}`,
        role
      );
      res.json(record);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update invoice-ready record" });
    }
  });

  // Document download/upload simulator

export default router;
