import { sendServerError } from "../lib/http-runtime";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const rows = await prisma.invoiceReadyRecord.findMany({
        include: {
          client: true,
          Contract: true,
          Project: true,
          manpower_requirement: { include: { client: true } }
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      });
      const { items: records } = applyPaginationHeaders(res, rows, pagination.limit);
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
      sendServerError(res, req, e, "Failed to fetch invoice-ready records");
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
      res.json(maskEntity(record, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to create invoice-ready record");
    }
  });


  router.put("/:id", async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "finance", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const existing = await prisma.invoiceReadyRecord.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "Invoice-ready record not found" });

      const nextStatus = req.body.status;
      if (!nextStatus || !checkTransition("InvoiceReadyRecord", existing.status, nextStatus)) {
        return res.status(400).json({
          error: `Invalid status transition for invoice-ready record from '${existing.status}' to '${nextStatus}'.`
        });
      }

      const record = await prisma.invoiceReadyRecord.update({
        where: { id: req.params.id },
        data: {
          status: nextStatus
        }
      });
      await logAudit(
        "edit",
        "InvoiceReadyRecord",
        record.id,
        `Updated invoice-ready record ${record.code} status to ${record.status}`,
        user || role
      );
      res.json(maskEntity(record, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to update invoice-ready record");
    }
  });

  // Document download/upload simulator

export default router;
