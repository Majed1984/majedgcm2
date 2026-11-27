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
        include: {
          client: true,
          Contract: true,
          Project: true,
          manpower_requirement: { include: { client: true } }
        },
        orderBy: { createdAt: "desc" }
      });
      const normalized = records.map(r => {
        const canonicalAmount = r.amount || r.billing_amount || r.total_billing || r.total_billable_amount || 0;
        const canonicalClientId = r.clientId || r.client_id || null;
        const canonicalContractId = r.contractId || r.contract_id || null;
        const canonicalProjectId = r.projectId || r.project_id || null;
        return {
          ...r,
          clientId: canonicalClientId,
          client_id: canonicalClientId,
          contractId: canonicalContractId,
          contract_id: canonicalContractId,
          projectId: canonicalProjectId,
          project_id: canonicalProjectId,
          client_name: r.client?.name || r.manpower_requirement?.client?.name || (typeof (r as any).client === "string" ? (r as any).client : "") || "Client Partner",
          amount: canonicalAmount,
          billing_amount: canonicalAmount,
          total_billing: canonicalAmount,
          total_billable_amount: canonicalAmount
        };
      });
      res.json(maskEntity(normalized, role));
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
