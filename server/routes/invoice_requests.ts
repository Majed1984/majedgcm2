import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, InvoiceRequestUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const items = await prisma.invoiceRequest.findMany({
      include: { project: { include: { contract: { include: { client: true } } } } },
      orderBy: { createdAt: 'desc' }
    });
    res.json(maskEntity(items, role));
  });


  router.put("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    
    const validation = InvoiceRequestUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
    }

    try {
      const current = await prisma.invoiceRequest.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "Not found" });
      
      if (validation.data.status && validation.data.status !== current.status) {
        if (["APPROVED", "REJECTED"].includes(validation.data.status) && !hasPermission(role, "finance", "approve")) {
          return res.status(403).json({ error: "Access denied: Approving or rejecting billing requests requires approval authority." });
        }
        if (!checkTransition("InvoiceRequest", current.status, validation.data.status)) {
          return res.status(400).json({ error: "Invalid status transition" });
        }
      }

      const ir = await prisma.invoiceRequest.update({
        where: { id: req.params.id },
        data: validation.data
      });
      
      await logAudit(
        "UPDATE",
        "InvoiceRequest",
        ir.id,
        `Updated Invoice Request ${ir.code}`,
        role
      );
      
      res.json(ir);
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update IR" });
    }
  });

  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit") && !hasPermission(role, "finance", "create") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { projectId, milestoneId, stageId, requestType, amount, description, progressPercent, quantity } = req.body;
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }

      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: "Valid positive amount is required" });
      }

      const code = await generateCode("BREQ", "BillingRequest");
      const ir = await prisma.invoiceRequest.create({
        data: {
          code,
          projectId,
          milestoneId: milestoneId || null,
          stageId: stageId || null,
          requestType: requestType || "PROGRESS",
          amount: parsedAmount,
          description: description || "Progress Billing Request",
          progressPercent: progressPercent ? parseFloat(progressPercent) : null,
          quantity: quantity ? parseFloat(quantity) : null,
          status: "PENDING"
        }
      });

      await logAudit(
        "create",
        "InvoiceRequest",
        ir.id,
        `Created Invoice Request ${ir.code} for SAR ${ir.amount}`,
        role
      );

      res.status(201).json(ir);
    } catch (e: any) {
      console.error("Failed to create invoice request:", e);
      res.status(500).json({ error: "Failed to create invoice request" });
    }
  });

  router.post("/:id/approve", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "approve") && !hasPermission(role, "projects", "approve")) {
      return res.status(403).json({ error: "Access denied: Billing approval requires approval authority." });
    }
    try {
      const current = await prisma.invoiceRequest.findUnique({
        where: { id: req.params.id },
        include: { project: true }
      });
      if (!current) return res.status(404).json({ error: "Invoice request not found" });
      if (current.status !== "PENDING") {
        return res.status(409).json({
          error: `Invoice request ${current.code} is already ${current.status} and cannot be approved again.`,
          code: "ALREADY_PROCESSED"
        });
      }

      const updated = await prisma.invoiceRequest.update({
        where: { id: req.params.id },
        data: { status: "APPROVED" }
      });

      const project = await prisma.project.findUnique({
        where: { id: current.projectId },
        include: { contract: true }
      });
      const resolvedClientId = project?.clientId || project?.contract?.clientId || null;
      const resolvedContractId = project?.contractId || null;

      // Generate InvoiceReadyRecord
      const irCode = await generateCode("IR", "InvoiceReady");
      const readyRecord = await prisma.invoiceReadyRecord.create({
        data: {
          code: irCode,
          clientId: resolvedClientId,
          client_id: resolvedClientId,
          contractId: resolvedContractId,
          contract_id: resolvedContractId,
          projectId: current.projectId,
          project_id: current.projectId,
          milestoneId: current.milestoneId,
          stageId: current.stageId,
          amount: current.amount,
          vatAmount: Number((current.amount * 0.15).toFixed(2)),
          totalAmount: Number((current.amount * 1.15).toFixed(2)),
          billing_amount: current.amount,
          total_billing: current.amount,
          sourceModule: "projects",
          source_module: "PROJECTS",
          sourceType: current.requestType || "MANUAL",
          source_type: current.requestType || "MANUAL",
          source_key: current.id,
          description: current.description || "",
          status: "PENDING"
        }
      });

      await logAudit(
        "approve",
        "InvoiceRequest",
        current.id,
        `Approved Invoice Request ${current.code}. Generated Invoice Ready ${irCode}.`,
        role
      );

      res.json({ invoiceRequest: updated, invoiceReadyRecord: readyRecord });
    } catch (e: any) {
      console.error("Failed to approve billing request:", e);
      res.status(500).json({ error: "Failed to approve billing request" });
    }
  });

export default router;
