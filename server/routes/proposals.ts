import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateProposalHtml } from "../lib/templates/proposalPdfTemplate";

const router = express.Router();

  router.get("/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    if (shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied: restricted financial document" });
    }
    try {
      const proposal = await prisma.proposal.findUnique({
        where: { id: req.params.id },
        include: { client: true, rfq: true, contract: true }
      });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });

      const html = generateProposalHtml({ proposal });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_PROPOSAL_${proposal.code}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate proposal PDF:", e);
      return res.status(500).json({ error: "Failed to generate proposal PDF", details: e.message });
    }
  });

  router.get("/:id/versions", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const versions = await prisma.proposalVersion.findMany({
        where: { proposalId: req.params.id },
        orderBy: { revisionNumber: 'desc' }
      });
      res.json(maskEntity(versions, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to fetch versions" });
    }
  });


  router.post("/:id/upload-final", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const proposal = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });

      // Create new version
      const versions = await prisma.proposalVersion.findMany({ where: { proposalId: req.params.id } });
      const revNum = versions.length;
      const docCode = req.body.fileDocumentId || await generateCode("Document", "documents");

      await prisma.proposalVersion.create({
        data: {
          proposalId: proposal.id,
          versionNumber: `PROP-${proposal.code}-REV${revNum}`,
          revisionNumber: revNum,
          fileDocumentId: docCode,
          uploadedBy: role,
          isLocked: true,
          status: "ACTIVE"
        }
      });

      // Update proposal status
      const updatedProposal = await prisma.proposal.update({
        where: { id: proposal.id },
        data: { status: "INTERNAL_APPROVAL_PENDING" }
      });

      // Initialize approvals
      await prisma.proposalApproval.createMany({
        data: [
          { proposalId: proposal.id, approvalRole: "Admin" },
          { proposalId: proposal.id, approvalRole: "Team Lead" }
        ]
      });

      await logAudit("upload", "Proposal", proposal.id, `Final proposal file uploaded (Rev ${revNum})`, role);
      await sendNotification("Admin", "Internal approval pending", `Proposal ${proposal.code} requires Admin approval.`);
      await sendNotification("Team Lead", "Internal approval pending", `Proposal ${proposal.code} requires Team Lead approval.`);
      res.json(maskEntity(updatedProposal, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to upload final proposal" });
    }
  });


  router.post("/:id/approve", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { approvalRole, status: approvalStatus, comments } = req.body;
      const proposal = await prisma.proposal.findUnique({ where: { id: req.params.id }, include: { approvals: true } });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });

      const approval = await prisma.proposalApproval.findFirst({
        where: { proposalId: proposal.id, ...(approvalRole ? { approvalRole } : {}), approvalStatus: "Pending" }
      });

      if (approval) {
        await prisma.proposalApproval.update({
          where: { id: approval.id },
          data: { approvalStatus, approvedBy: role, approvedAt: new Date(), comments }
        });
      }

      if (approvalStatus === "Rejected" || approvalStatus === "REJECTED") {
        await prisma.proposal.update({
          where: { id: proposal.id },
          data: { status: "REJECTED", rejectReason: comments || "Rejected" }
        });
        await logAudit("reject", "Proposal", proposal.id, `Proposal Rejected by ${approvalRole || role}: ${comments || "Rejected"}`, role);
        await sendNotification("Salesperson", "Proposal rejected", `Proposal ${proposal.code} was rejected by ${approvalRole || role}.`);
      } else if (approvalStatus === "Approved" || approvalStatus === "APPROVED" || !approvalStatus) {
        const remainingPending = await prisma.proposalApproval.count({
          where: { proposalId: proposal.id, approvalStatus: "Pending" }
        });

        if (remainingPending === 0) {
          await prisma.proposal.update({
            where: { id: proposal.id },
            data: { status: "READY_FOR_SUBMISSION" }
          });
          await logAudit("approve", "Proposal", proposal.id, `Proposal Ready for Submission`, "SYSTEM");
          await sendNotification("Salesperson", "Proposal ready for submission", `All internal approvals are completed for ${proposal.code}. Proposal is ready for client submission.`);
        }
      }

      if (approval) {
        await logAudit("approve", "ProposalApproval", approval.id, `Approval ${approvalStatus} by ${approvalRole || role}`, role);
      }
      await sendNotification(approvalRole || "Admin", "Proposal Decision", `${approvalRole || role} processed proposal ${proposal.code}`);
      res.json({ success: true });
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to process approval" });
    }
  });


  router.post("/:id/submit", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "Proposal not found" });
      if (!["APPROVED", "READY_FOR_SUBMISSION"].includes(existing.status)) {
        return res.status(400).json({ error: `Proposal must be APPROVED or READY_FOR_SUBMISSION before client submission (current: ${existing.status}).` });
      }
      const updated = await prisma.proposal.update({
        where: { id: req.params.id },
        data: { status: "SUBMITTED" }
      });
      const followUpCode = await generateCode("ProposalFollowUp", "proposals");
      await prisma.proposalFollowUp.create({
        data: {
          code: followUpCode,
          proposalId: updated.id,
          assignedUserId: role,
          followUpDueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          followUpStatus: "Pending",
          followUpNotes: req.body?.notes || "Initial follow-up after client dispatch"
        }
      }).catch(() => {});
      await logAudit("submit", "Proposal", updated.id, `Proposal Submitted to Client`, role);
      await sendNotification("Team", "Proposal submitted", `Proposal ${updated.code} has been submitted.`);
      res.json(maskEntity(updated, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to submit proposal" });
    }
  });


  router.post("/:id/revision", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      // Logic for revision request
      const updated = await prisma.proposal.update({
        where: { id: req.params.id },
        data: { status: "REVISION_STAGE" }
      });

      await logAudit("revision", "Proposal", updated.id, `Revision Requested: ${req.body.revisionNotes}`, role);
      await sendNotification("Team", "Revision requested", `Client requested revision on ${updated.code}`);
      res.json(maskEntity(updated, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to process revision" });
    }
  });


  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 25;
    const search = (req.query.search as string || "").trim();
    
    const where: any = search ? {
      OR: [
        { code: { contains: search } },
        { client: { name: { contains: search } } },
        { rfq: { title: { contains: search } } }
      ]
    } : {};
    
    const [props, total] = await Promise.all([
      prisma.proposal.findMany({
        where,
        include: { client: true, rfq: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      }),
      prisma.proposal.count({ where })
    ]);
    
    res.json({ items: maskEntity(props, role), total, page, pageSize });
  });


  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      if (req.body.clientId) {
        const client = await prisma.client.findUnique({ where: { id: req.body.clientId } });
        if (client && client.status === "ARCHIVED") {
          return res.status(400).json({ error: "Cannot create a proposal for an archived client." });
        }
      }
      if (req.body.rfqId) {
        const rfq = await prisma.rfq.findUnique({ where: { id: req.body.rfqId } });
        if (rfq && rfq.status === "Declined") {
          return res.status(400).json({ error: "Cannot create a proposal for a declined RFQ." });
        }
      }

      const code = await generateCode("Proposal", "proposals");
      
      const proposal = await prisma.proposal.create({
        data: {
          code,
          rfqId: req.body.rfqId,
          clientId: req.body.clientId,
          title: req.body.title,
          value: parseFloat(req.body.value) || 0,
          status: "DRAFT",
          ...(req.body.rejectReason !== undefined && { rejectReason: req.body.rejectReason })
        }
      });
      
      await logAudit(
        "create",
        "Proposal",
        proposal.id,
        `Created Proposal ${proposal.title} (${code}) with value $${proposal.value}`,
        role
      );
      
      res.json(maskEntity(proposal, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create Proposal" });
    }
  });


  router.put("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const original = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!original) return res.status(404).json({ error: "Not found" });

      const requestedStatus = req.body.status;
      if (requestedStatus && requestedStatus !== original.status) {
        if (["APPROVED", "READY_FOR_SUBMISSION", "REJECTED"].includes(requestedStatus)) {
          if (!hasPermission(role, "proposals", "approve")) {
            return res.status(403).json({ error: "Access denied: approving or rejecting a proposal requires approval authority." });
          }
        }
        if (requestedStatus === "APPROVED" || requestedStatus === "READY_FOR_SUBMISSION" || requestedStatus === "SUBMITTED" || requestedStatus === "WON") {
          // Check: requester cannot approve own request
          const auditLogs = await prisma.auditLog.findMany({
            where: { entity: "Proposal", entityId: original.id },
            orderBy: { createdAt: "asc" },
            take: 1
          });
          const firstLog = auditLogs[0];
          let creatorRole = "";
          if (firstLog && firstLog.details) {
            const match = firstLog.details.match(/\[User: (.*?)\]/);
            if (match) creatorRole = match[1];
          }
          const isHighPrivilege = ["Admin", "System Admin", "MD / Executive Director"].includes(role);
          if (creatorRole && creatorRole === role && !isHighPrivilege) {
            return res.status(403).json({ error: "Requester cannot approve their own Proposal request." });
          }
        }
      }

      const { submissionChannel, submissionRecipient, ...schemaBody } = req.body || {};
      const validation = ProposalUpdateSchema.safeParse(schemaBody);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
      }
      if (validation.data.status && !checkTransition("Proposal", original.status, validation.data.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }
      
      const { targetMargin, deliverables, notes, ...updateData } = validation.data as any;

      const prop = await prisma.proposal.update({
        where: { id: req.params.id },
        data: updateData
      });
      
      await logAudit(
        "edit",
        "Proposal",
        prop.id,
        `Updated Proposal ${prop.title} status to ${prop.status}`,
        role
      );
      
      res.json(maskEntity(prop, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update Proposal" });
    }
  });


  router.get("/:id/transaction", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const transaction = await prisma.transactionHeader.findFirst({
        where: { proposalId: req.params.id },
        include: { lineItems: true, financialSummary: true }
      });
      if (!transaction) return res.json(null);
      res.json(maskEntity(transaction, role));
    } catch(e) {
      console.error(e);
      res.status(500).json({ error: "Failed to fetch Proposal transaction" });
    }
  });

  router.post("/:id/transaction", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { clientId, subject, transactionType, currency, rfqId } = req.body;
    try {
      const code = await generateCode("TransactionHeader", "transactions");
      
      const newTransaction = await prisma.transactionHeader.create({
        data: {
          proposalId: req.params.id,
          rfqId: rfqId || null,
          clientId,
          subject,
          transactionType: transactionType || "PROPOSAL",
          currency: currency || "SR",
          code,
          status: "Draft",
          createdBy: role
        }
      });
      res.status(201).json(newTransaction);
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: "Failed to create Proposal transaction" });
    }
  });

  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const prop = await prisma.proposal.findUnique({
      where: { id: req.params.id },
      include: { client: true, rfq: true, contract: true }
    });
    if (!prop) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(prop, role));
  });
  
  // Convert Proposal to Contract

  router.post("/:id/convert", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const prop = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!prop) return res.status(404).json({ error: "Not found" });

      const existingContract = await prisma.contract.findUnique({ where: { proposalId: prop.id } });
      if (existingContract) {
        return res.json(maskEntity(existingContract, role));
      }

      if (prop.status !== "WON") {
        return res.status(400).json({
          error: `Only WON proposals can be converted to a binding contract (current status: ${prop.status}).`,
          code: "PROPOSAL_NOT_WON"
        });
      }
      
      const code = await generateCode("Contract", "contracts");
      
      const contract = await prisma.$transaction(async (tx) => {
        const created = await tx.contract.create({
          data: {
            code,
            proposalId: prop.id,
            clientId: prop.clientId,
            title: prop.title,
            value: prop.value,
            status: "DRAFT"
          }
        });
        if (prop.rfqId) {
          await tx.rfq.update({
            where: { id: prop.rfqId },
            data: { status: "Closed Won" }
          }).catch(() => {});
        }
        return created;
      });
      
      await logAudit(
        "convert",
        "Proposal",
        prop.id,
        `Converted Proposal ${prop.code} to Contract ${code}`,
        role
      );
      
      res.json(maskEntity(contract, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to convert" });
    }
  });

  // Contracts

export default router;
