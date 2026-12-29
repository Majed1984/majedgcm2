import { sendRouteError, sendServerError } from "../lib/http-runtime";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, sendNotification, notifyApproverRoles, ai, Type, isSameActor, formatAuditUser, withSerializableTransaction, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { APPROVAL_ROUTING_MATRIX, resolveProposalPendingApproval } from "../../src/lib/approvalRouting";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateProposalHtml } from "../lib/templates/proposalPdfTemplate";

const router = express.Router();

const CANONICAL_PROPOSAL_SLOTS = ["Admin", "Team Lead"] as const;

function isLegacySeededProposalPlaceholder(
  slots: Array<{ approvalRole: string; approvalStatus: string }>
): boolean {
  return (
    slots.length > 0 &&
    slots.every(
      (slot) =>
        slot.approvalRole === "MD / Executive Director" &&
        slot.approvalStatus === "Pending"
    )
  );
}

export async function getProposalCurrentRevision(proposalId: string, txClient: any = prisma): Promise<number> {
  const [versionCount, revisionAuditCount] = await Promise.all([
    txClient.proposalVersion.count({ where: { proposalId } }),
    txClient.auditLog.count({
      where: { entity: "Proposal", entityId: proposalId, action: "revision" }
    })
  ]);
  return Math.max(versionCount, revisionAuditCount);
}

export async function verifyProposalApprovalEvidence(
  proposalId: string,
  txClient: any = prisma
): Promise<{ valid: boolean; error?: string }> {
  const approvals = await txClient.proposalApproval.findMany({
    where: { proposalId }
  });

  if (approvals.some((a: any) => a.approvalStatus === "Rejected")) {
    return {
      valid: false,
      error: "Proposal has a rejected approval record and cannot be approved or submitted without a new revision."
    };
  }

  const adminApproval = approvals.find(
    (a: any) => a.approvalRole === "Admin" && a.approvalStatus === "Approved"
  );
  const teamLeadApproval = approvals.find(
    (a: any) => a.approvalRole === "Team Lead" && a.approvalStatus === "Approved"
  );

  if (!adminApproval || !teamLeadApproval) {
    return {
      valid: false,
      error: "Cannot transition or submit proposal without verified approvals from both Admin and Team Lead."
    };
  }

  // Verify two distinct approvers
  const adminBy = String(adminApproval.approvedBy || "").trim();
  const teamLeadBy = String(teamLeadApproval.approvedBy || "").trim();
  if (!adminBy || !teamLeadBy) {
    return {
      valid: false,
      error: "Proposal approval evidence is missing approver identity. Approvals must be attributed to authenticated users."
    };
  }
  const adminId = adminBy.match(/\[id:(.*?)\]/)?.[1];
  const teamLeadId = teamLeadBy.match(/\[id:(.*?)\]/)?.[1];
  const adminEmail = adminBy.match(/<(.*?)>/)?.[1]?.toLowerCase();
  const teamLeadEmail = teamLeadBy.match(/<(.*?)>/)?.[1]?.toLowerCase();

  if (
    (adminId && teamLeadId && adminId === teamLeadId) ||
    (adminEmail && teamLeadEmail && adminEmail === teamLeadEmail) ||
    (!adminId && !teamLeadId && !adminEmail && !teamLeadEmail && adminBy === teamLeadBy)
  ) {
    return {
      valid: false,
      error: "Separation of duties: Two distinct authorized approvers are required for Admin and Team Lead slots."
    };
  }

  // Verify creator did not approve either slot
  const firstCreateAudit = await txClient.auditLog.findFirst({
    where: { entity: "Proposal", entityId: proposalId, action: { in: ["create", "CREATE"] } },
    orderBy: { createdAt: "asc" }
  });
  if (firstCreateAudit?.details) {
    const creatorMatch = firstCreateAudit.details.match(/\[User: (.*?)\]/);
    const creatorTag = creatorMatch ? creatorMatch[1].trim() : "";
    const creatorId = creatorTag.match(/\[id:(.*?)\]/)?.[1];
    const creatorEmail = creatorTag.match(/<(.*?)>/)?.[1]?.toLowerCase();
    for (const app of [adminApproval, teamLeadApproval]) {
      const appBy = String(app.approvedBy || "");
      const appId = appBy.match(/\[id:(.*?)\]/)?.[1];
      const appEmail = appBy.match(/<(.*?)>/)?.[1]?.toLowerCase();
      if (
        (creatorId && appId && creatorId === appId) ||
        (creatorEmail && appEmail && creatorEmail === appEmail)
      ) {
        return {
          valid: false,
          error: "Separation of duties: Proposal creator cannot approve their own Proposal."
        };
      }
    }
  }

  // Verify revision binding
  const currentRev = await getProposalCurrentRevision(proposalId, txClient);
  for (const app of [adminApproval, teamLeadApproval]) {
    const revMatch = String(app.comments || "").match(/\[Rev:(\d+)\]/);
    if (!revMatch) {
      return {
        valid: false,
        error: `Approval evidence for ${app.approvalRole} is missing revision evidence. Fresh approvals bound to revision ${currentRev} are required.`
      };
    }
    const approvedRev = parseInt(revMatch[1], 10);
    if (approvedRev !== currentRev) {
      return {
        valid: false,
        error: `Approval evidence for ${app.approvalRole} belongs to revision ${approvedRev}, but current revision is ${currentRev}. Fresh approvals are required.`
      };
    }
  }

  const latestRevisionAudit = await txClient.auditLog.findFirst({
    where: { entity: "Proposal", entityId: proposalId, action: "revision" },
    orderBy: { createdAt: "desc" }
  });
  if (latestRevisionAudit) {
    const revTime = new Date(latestRevisionAudit.createdAt).getTime();
    const adminTime = adminApproval.approvedAt ? new Date(adminApproval.approvedAt).getTime() : 0;
    const tlTime = teamLeadApproval.approvedAt ? new Date(teamLeadApproval.approvedAt).getTime() : 0;
    if (adminTime < revTime || tlTime < revTime) {
      return {
        valid: false,
        error: "Approval evidence predates the latest revision request. Fresh approvals are required for the current revision."
      };
    }
  }

  return { valid: true };
}

export async function validateProposalAwardForContract(
  proposalId: string,
  expectedClientId?: string | null,
  txClient: any = prisma
): Promise<{ valid: boolean; status?: number; error?: string; proposal?: any }> {
  const prop = await txClient.proposal.findUnique({ where: { id: proposalId } });
  if (!prop) {
    return { valid: false, status: 404, error: "Linked proposal not found" };
  }
  if (prop.status !== "WON") {
    return {
      valid: false,
      status: 400,
      error: `Cannot create or link contract from proposal in status '${prop.status}'. Proposal must be awarded by the client ('WON') before conversion to contract.`
    };
  }
  if (expectedClientId && prop.clientId && expectedClientId !== prop.clientId) {
    return {
      valid: false,
      status: 400,
      error: "Contract clientId does not match the awarded proposal's clientId."
    };
  }

  // Verify that verified client award evidence was recorded in the audit trail (fail-closed)
  const auditLogs = await txClient.auditLog.findMany({
    where: { entity: "Proposal", entityId: prop.id }
  });
  if (!auditLogs || auditLogs.length === 0) {
    return {
      valid: false,
      status: 400,
      error: "Proposal lacks verified client award evidence in audit trail and cannot be linked to a contract."
    };
  }

  const hasAwardLog = auditLogs.some(
    (l: any) =>
      l.action === "award" ||
      (l.details && (l.details.includes("Client Award Recorded") || l.details.includes("status to WON")))
  );
  if (!hasAwardLog) {
    return {
      valid: false,
      status: 400,
      error: "Proposal lacks verified client award evidence in audit trail and cannot be linked to a contract."
    };
  }
  const approvalCheck = await verifyProposalApprovalEvidence(prop.id, txClient);
  if (!approvalCheck.valid) {
    return {
      valid: false,
      status: 400,
      error: approvalCheck.error || "Proposal lacks verified internal approvals for the awarded revision."
    };
  }

  return { valid: true, proposal: prop };
}

  router.get("/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view") || shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied. Financial clearance required to export proposal PDF." });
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
      return sendServerError(res, req, e, "Failed to generate proposal PDF");
    }
  });

  router.get("/:id/versions", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const rows = await prisma.proposalVersion.findMany({
        where: { proposalId: req.params.id },
        orderBy: [{ revisionNumber: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      });
      const { items } = applyPaginationHeaders(res, rows, pagination.limit);
      res.json(items);
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to fetch versions");
    }
  });


  router.post("/:id/upload-final", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "edit") && !hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied. Insufficient permissions to upload final proposal." });
    }
    try {
      const proposal = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });

      if (["WON", "LOST", "SUBMITTED", "CANCELLED"].includes(proposal.status)) {
        return res.status(400).json({
          error: `Cannot upload a new final revision for a proposal in '${proposal.status}' status.`
        });
      }

      const versions = await prisma.proposalVersion.findMany({ where: { proposalId: req.params.id } });
      const revNum = versions.length;

      const updatedProposal = await prisma.$transaction(async (tx) => {
        await tx.proposalVersion.create({
          data: {
            proposalId: proposal.id,
            versionNumber: `PROP-${proposal.code}-REV${revNum}`,
            revisionNumber: revNum,
            fileDocumentId: req.body.fileDocumentId || "DOC-DUMMY",
            uploadedBy: formatAuditUser(user || role),
            isLocked: true,
            status: "ACTIVE"
          }
        });

        // Clear or supersede previous pending/rejected/approved records for fresh revision
        await tx.proposalApproval.deleteMany({
          where: { proposalId: proposal.id }
        });

        // Initialize fresh required approvals
        await tx.proposalApproval.createMany({
          data: [
            { proposalId: proposal.id, approvalRole: "Admin" },
            { proposalId: proposal.id, approvalRole: "Team Lead" }
          ]
        });

        // Update proposal status
        return await tx.proposal.update({
          where: { id: proposal.id },
          data: { 
            status: "INTERNAL_APPROVAL_PENDING",
            rejectReason: null
          }
        });
      });

      await logAudit("upload", "Proposal", proposal.id, `Final proposal file uploaded (Rev ${revNum})`, user || role);
      await notifyApproverRoles(
        APPROVAL_ROUTING_MATRIX.proposal.requiredRoles,
        "Internal approval pending",
        `Proposal ${proposal.code} requires dual sign-off (Admin / Executive Director + Team Lead / Sales Manager).`,
        { excludeUserId: user?.id }
      );
      res.json(updatedProposal);
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to upload final proposal");
    }
  });


  router.post("/:id/approve", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    const { approvalRole, status: approvalStatus, comments } = req.body;

    if (!approvalStatus || !["Approved", "Rejected"].includes(approvalStatus)) {
      return res.status(400).json({ error: "Invalid status. Must be 'Approved' or 'Rejected'." });
    }

    const targetRole = approvalRole || (role === "Admin" || role === "System Admin" || role === "MD / Executive Director" ? "Admin" : "Team Lead");

    if (!hasPermission(role, 'proposals', 'approve')) return res.status(403).json({ error: 'Access denied. Proposal approval authority required.' });
    if (!['Admin', 'Team Lead'].includes(targetRole)) return res.status(400).json({ error: 'Unsupported proposal approval slot.' });

    // R01: Verify authenticated user authority to fulfill the requested approval role
    const adminRoles = ["Admin", "System Admin", "MD / Executive Director"];
    const teamLeadRoles = ["Team Lead", "Sales Manager", "Admin", "System Admin", "MD / Executive Director"];

    if (targetRole === "Admin" && !adminRoles.includes(role)) {
      return res.status(403).json({ error: `Access denied. Role '${role}' is not authorized to provide Admin approval.` });
    }
    if (targetRole === "Team Lead" && !teamLeadRoles.includes(role)) {
      return res.status(403).json({ error: `Access denied. Role '${role}' is not authorized to provide Team Lead approval.` });
    }

    try {
      const proposal = await prisma.proposal.findUnique({ 
        where: { id: req.params.id }, 
        include: { approvals: true } 
      });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });
      if (req.body.expectedUpdatedAt !== undefined && req.body.expectedUpdatedAt !== proposal.updatedAt.toISOString()) return res.status(409).json({ error: 'Proposal changed since this approval page was loaded. Refresh and review it before deciding.' });

      if (["REVISION_STAGE", "REVISION", "WON", "LOST", "SUBMITTED", "CANCELLED"].includes(proposal.status)) {
        return res.status(400).json({
          error: `Cannot approve or reject a proposal in '${proposal.status}' status. Submit a final revision for approval first.`
        });
      }

      // R02: Unconditional Separation of Duties — creator cannot approve own proposal (even if executive)
      const firstAudit = await prisma.auditLog.findFirst({
        where: { entity: "Proposal", entityId: proposal.id, action: { in: ["create", "CREATE"] } },
        orderBy: { createdAt: "asc" }
      });
      if (firstAudit && isSameActor(firstAudit.details, user, role)) {
        return res.status(403).json({ error: "Separation of duties: Requester cannot approve their own Proposal." });
      }

      // R02: Require two distinct authorized approvers across Admin and Team Lead slots
      if (approvalStatus === "Approved") {
        const otherApprovedSlot = (proposal.approvals || []).find(
          (a: any) => a.approvalRole !== targetRole && a.approvalStatus === "Approved"
        );
        if (otherApprovedSlot && isSameActor(otherApprovedSlot.approvedBy, user, role)) {
          return res.status(403).json({
            error: "Separation of duties: Two distinct authorized approvers are required. The same user cannot approve both Admin and Team Lead slots."
          });
        }
      }

      let finalOutcome: "REJECTED" | "READY_FOR_SUBMISSION" | null = null;
      let currentRev = await getProposalCurrentRevision(proposal.id);
      const approverIdentity = formatAuditUser(user || role);
      const approverLabel = user?.name ? `${user.name} (${approverIdentity})` : approverIdentity;

      // R02: Atomic update of approval and proposal status
      await withSerializableTransaction(async (tx) => {
        finalOutcome = null;
        const version = new Date(Math.max(Date.now(), proposal.updatedAt.getTime() + 1));
        const parent = await tx.proposal.updateMany({ where: { id: proposal.id, updatedAt: proposal.updatedAt }, data: { updatedAt: version } });
        if (parent.count !== 1) throw Object.assign(new Error('Proposal changed concurrently. Refresh and review before deciding.'), { httpStatus: 409 });

        let slots = await tx.proposalApproval.findMany({ where: { proposalId: proposal.id } });

        // Heal uninitialized or legacy seeded "MD / Executive Director" pending placeholder slots into canonical Admin + Team Lead dual sign-off slots
        const isAwaitingApproval = ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING"].includes(proposal.status);
        if (isAwaitingApproval && (slots.length === 0 || isLegacySeededProposalPlaceholder(slots))) {
          if (slots.length > 0) {
            await tx.proposalApproval.deleteMany({ where: { proposalId: proposal.id } });
          }
          await tx.proposalApproval.createMany({
            data: [
              { proposalId: proposal.id, approvalRole: "Admin", approvalStatus: "Pending" },
              { proposalId: proposal.id, approvalRole: "Team Lead", approvalStatus: "Pending" }
            ]
          });
          slots = await tx.proposalApproval.findMany({ where: { proposalId: proposal.id } });
        }

        if (slots.some((slot: any) => !CANONICAL_PROPOSAL_SLOTS.includes(slot.approvalRole))) {
          throw Object.assign(new Error('Legacy approval slots require an authorized revision before review.'), { httpStatus: 409 });
        }

        const approval = slots.find((slot: any) => slot.approvalRole === targetRole && slot.approvalStatus === "Pending");
        if (!approval) {
          const existingSlot = slots.find((slot: any) => slot.approvalRole === targetRole);
          const remaining = slots
            .filter((slot: any) => slot.approvalStatus === "Pending")
            .map((slot: any) => slot.approvalRole);
          const detail = existingSlot
            ? `${targetRole} approval slot is already ${existingSlot.approvalStatus}.${remaining.length ? ` Remaining pending slot(s): ${remaining.join(", ")}.` : ""}`
            : `No pending approval for role ${targetRole}`;
          throw Object.assign(new Error(detail), { httpStatus: 400 });
        }

        const other = slots.find((slot: any) => slot.approvalRole !== targetRole && slot.approvalStatus === 'Approved');
        if (approvalStatus === 'Approved' && other && isSameActor(other.approvedBy, user, role)) throw Object.assign(new Error('Separation of duties: Two distinct authorized approvers are required.'), { httpStatus: 403 });
        currentRev = await getProposalCurrentRevision(proposal.id, tx);
        const boundComments = comments ? `${comments} [Rev:${currentRev}]` : `[Rev:${currentRev}]`;
        const decision = await tx.proposalApproval.updateMany({ where: { id: approval.id, proposalId: proposal.id, approvalRole: targetRole, approvalStatus: 'Pending' }, data: { approvalStatus, approvedBy: approverLabel, approvedAt: new Date(), comments: boundComments } });
        if (decision.count !== 1) throw Object.assign(new Error('Approval already changed. Refresh before retrying.'), { httpStatus: 409 });

        const allApprovals = await tx.proposalApproval.findMany({
          where: { proposalId: proposal.id }
        });

        const hasRejected = allApprovals.some(a => a.approvalStatus === "Rejected");
        const allApproved = allApprovals.length >= 2 && allApprovals.every(a => a.approvalStatus === "Approved");

        if (hasRejected || approvalStatus === "Rejected") {
          finalOutcome = "REJECTED";
          // R02: Rejected proposals must NEVER become READY_FOR_SUBMISSION
          await tx.proposal.update({
            where: { id: proposal.id },
            data: { 
              status: "REJECTED",
              rejectReason: comments || `Rejected by ${targetRole}`
            }
          });
          await logAudit("reject", "Proposal", proposal.id, `Proposal rejected by ${targetRole}: ${comments || "No comments"}`, user || role, tx);
        } else if (allApproved) {
          const check = await verifyProposalApprovalEvidence(proposal.id, tx);
          if (!check.valid) {
            const err: any = new Error(check.error || "Invalid approval evidence");
            err.httpStatus = 403;
            throw err;
          }
          finalOutcome = "READY_FOR_SUBMISSION";
          await tx.proposal.update({
            where: { id: proposal.id },
            data: { status: "READY_FOR_SUBMISSION" }
          });
          await logAudit("approve", "Proposal", proposal.id, `Proposal Ready for Submission (Rev ${currentRev}) - all approvals completed`, user || role, tx);
        }
        await logAudit("approve", "ProposalApproval", approval.id, `Approval ${approvalStatus} by ${targetRole} [Rev:${currentRev}]`, user || role, tx);
      });

      if (finalOutcome === "REJECTED") {
        await sendNotification("Salesperson", "Proposal Rejected", `Proposal ${proposal.code} was rejected by ${targetRole}: ${comments || "Review required"}`).catch(() => {});
      } else if (finalOutcome === "READY_FOR_SUBMISSION") {
        await sendNotification("Salesperson", "Proposal ready for submission", `All internal approvals completed for ${proposal.code}.`).catch(() => {});
      } else if (approvalStatus === "Approved") {
        const refreshedSlots = await prisma.proposalApproval.findMany({ where: { proposalId: proposal.id } });
        const pendingInfo = resolveProposalPendingApproval(refreshedSlots);
        if (pendingInfo.requiredRoles.length > 0) {
          await notifyApproverRoles(
            pendingInfo.requiredRoles,
            "Second-Stage Proposal Approval Needed",
            `Proposal ${proposal.code} passed ${targetRole} sign-off and now requires ${pendingInfo.slotSummaryEn}.`,
            { excludeUserId: user?.id }
          ).catch(() => {});
        }
      }

      res.json({ success: true, status: approvalStatus, revision: currentRev });
    } catch(e: any) {
      if ([400, 403, 409].includes(e?.httpStatus)) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message }));
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to process approval");
    }
  });


  router.post("/:id/submit", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "edit")) {
      return res.status(403).json({ error: "Access denied. Insufficient permissions to submit proposals." });
    }
    try {
      const proposal = await prisma.proposal.findUnique({
        where: { id: req.params.id },
        include: { approvals: true }
      });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });

      if (proposal.status === "REJECTED") {
        return res.status(400).json({ error: "Cannot submit a rejected proposal. A new revision must be prepared." });
      }
      if (proposal.status !== "READY_FOR_SUBMISSION" && proposal.status !== "APPROVED") {
        return res.status(400).json({ error: `Cannot submit proposal in status '${proposal.status}'. It must be READY_FOR_SUBMISSION with all internal approvals completed.` });
      }

      // R01/R02: Verify actual approval evidence bound to current revision and distinct approvers
      const approvalCheck = await verifyProposalApprovalEvidence(proposal.id);
      if (!approvalCheck.valid) {
        return res.status(400).json({
          error: approvalCheck.error || "Cannot submit proposal without verified approvals from both Admin and Team Lead."
        });
      }

      const { submissionChannel, submissionRecipient, recipientName, referenceNumber, notes: submitNotes } = req.body || {};
      const trimmedNotes = submitNotes && String(submitNotes).trim() ? String(submitNotes).trim() : "";
      const dispatchMeta: string[] = [];
      if (submissionChannel) dispatchMeta.push(`Channel: ${String(submissionChannel).trim()}`);
      if (recipientName) dispatchMeta.push(`Contact: ${String(recipientName).trim()}`);
      if (submissionRecipient) dispatchMeta.push(`Recipient: ${String(submissionRecipient).trim()}`);
      if (referenceNumber) dispatchMeta.push(`Ref: ${String(referenceNumber).trim()}`);
      if (trimmedNotes) dispatchMeta.push(`Notes: ${trimmedNotes}`);

      const nextNotes = trimmedNotes
        ? `${proposal.notes ? proposal.notes + "\n" : ""}[Dispatch Note${submissionChannel ? ` - ${submissionChannel}` : ""}]: ${trimmedNotes}`
        : undefined;

      const updated = await prisma.proposal.update({
        where: { id: req.params.id },
        data: {
          status: "SUBMITTED",
          ...(nextNotes !== undefined ? { notes: nextNotes } : {})
        }
      });
      const auditDetails = dispatchMeta.length > 0
        ? `Proposal Submitted to Client (${dispatchMeta.join(" | ")})`
        : `Proposal Submitted to Client`;
      await logAudit("submit", "Proposal", updated.id, auditDetails, user || role);
      await notifyApproverRoles(
        ["Sales Manager", "Salesperson"],
        "Proposal submitted",
        `Proposal ${updated.code} has been submitted to the client.`,
        { excludeUserId: user?.id }
      ).catch(() => {});
      res.json(updated);
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to submit proposal");
    }
  });


  router.post("/:id/revision", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "edit") && !hasPermission(role, "proposals", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "Proposal not found" });

      if (["WON", "LOST", "CANCELLED"].includes(existing.status)) {
        return res.status(400).json({
          error: `Cannot request revision on a proposal in terminal '${existing.status}' status.`
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        // Invalidate prior approvals when entering a new revision
        await tx.proposalApproval.deleteMany({
          where: { proposalId: req.params.id }
        });
        await tx.proposalApproval.createMany({
          data: [
            { proposalId: req.params.id, approvalRole: "Admin", approvalStatus: "Pending" },
            { proposalId: req.params.id, approvalRole: "Team Lead", approvalStatus: "Pending" }
          ]
        });

        const prop = await tx.proposal.update({
          where: { id: req.params.id },
          data: { 
            status: "REVISION_STAGE",
            rejectReason: req.body.revisionNotes || null
          }
        });

        await logAudit(
          "revision",
          "Proposal",
          prop.id,
          `Revision Requested: ${req.body.revisionNotes || "Client revision"}`,
          user || role,
          tx
        );
        return prop;
      });

      await notifyApproverRoles(
        ["Sales Manager", "Salesperson"],
        "Revision requested",
        `Client requested revision on Proposal ${updated.code}.`,
        { excludeUserId: user?.id }
      ).catch(() => {});
      res.json(updated);
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to process revision");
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
    const statusParam = (req.query.status as string || "").trim();

    const conditions: any[] = [];
    if (search) {
      conditions.push({
        OR: [
          { code: { contains: search } },
          { title: { contains: search } },
          { client: { name: { contains: search } } },
          { rfq: { title: { contains: search } } }
        ]
      });
    }

    if (statusParam && statusParam !== "ALL") {
      if (statusParam === "DRAFT_COSTING") {
        conditions.push({ status: { in: ["DRAFT", "ESTIMATION", "COSTING"] } });
      } else if (statusParam === "PENDING_APPROVAL") {
        conditions.push({ status: { in: ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION"] } });
      } else if (statusParam === "SUBMITTED") {
        conditions.push({ status: { in: ["SUBMITTED", "UNDER_REVIEW"] } });
      } else if (statusParam === "WON") {
        conditions.push({ status: { in: ["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"] } });
      } else if (statusParam === "LOST") {
        conditions.push({ status: { in: ["LOST", "REJECTED"] } });
      } else {
        conditions.push({ status: statusParam });
      }
    }

    const where: any = conditions.length > 0 ? { AND: conditions } : {};
    const maskFinance = shouldMask(role, "finance_totals");

    const [props, total, summaryRows] = await Promise.all([
      prisma.proposal.findMany({
        where,
        include: { client: true, rfq: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      }),
      prisma.proposal.count({ where }),
      prisma.proposal.findMany({
        where,
        select: { status: true, value: true }
      })
    ]);

    const rawTotalValue = summaryRows.reduce((acc, p) => acc + (Number(p.value) || 0), 0);
    const summary = {
      totalValue: maskFinance ? "Restricted" : rawTotalValue,
      draftCount: summaryRows.filter((p) => ["DRAFT", "ESTIMATION", "COSTING"].includes(p.status)).length,
      pendingCount: summaryRows.filter((p) => ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "READY_FOR_SUBMISSION", "SUBMITTED", "UNDER_REVIEW"].includes(p.status)).length,
      wonCount: summaryRows.filter((p) => ["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"].includes(p.status)).length,
    };

    res.json({ items: maskEntity(props, role), total, page, pageSize, summary });
  });


  router.post("/", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const fields = ProposalUpdateSchema.safeParse(req.body);
      if (!fields.success) return res.status(400).json({ error: "Invalid proposal fields", details: fields.error.issues });
      const code = req.body.code || (await generateCode("Proposal", "proposals"));
      
      let initialValue = parseFloat(req.body.value) || 0;
      const rfqId = req.body.rfqId;
      const clientId = req.body.clientId;

      if (clientId) {
        const clientRec = await prisma.client.findUnique({ where: { id: clientId } });
        if (!clientRec) {
          return res.status(404).json({ error: "Client not found." });
        }
        if (clientRec.status === "ARCHIVED") {
          return res.status(400).json({ error: "Cannot create a proposal for an archived client." });
        }
      }

      let linkedTransaction: any = null;
      if (rfqId) {
        const rfqRec = await prisma.rfq.findUnique({ where: { id: rfqId } });
        if (!rfqRec) {
          return res.status(404).json({ error: "Referenced RFQ not found." });
        }
        if (rfqRec.status === "Declined") {
          return res.status(400).json({ error: "Cannot create a proposal for a declined RFQ." });
        }
        if (clientId && rfqRec.clientId !== clientId) {
          return res.status(400).json({ error: "Proposal clientId does not match the referenced RFQ client." });
        }
        linkedTransaction = await prisma.transactionHeader.findFirst({
          where: { rfqId },
          include: { financialSummary: true }
        });
        if ((!initialValue || initialValue === 0) && linkedTransaction?.financialSummary?.totalRevenueExVat) {
          initialValue = Number(linkedTransaction.financialSummary.totalRevenueExVat);
        }
      }

      // R08: Enforce safe initial state on creation (DRAFT or COSTING). Reject caller-supplied WON, APPROVED, etc.
      const requestedStatus = req.body.status;
      if (requestedStatus && !["DRAFT", "COSTING"].includes(requestedStatus)) {
        return res.status(400).json({
          error: `Invalid initial status '${requestedStatus}'. New proposals must be initialized in DRAFT or COSTING status.`
        });
      }
      const initialStatus = requestedStatus === "COSTING" ? "COSTING" : "DRAFT";

      const result = await withSerializableTransaction(async tx => {
        if (rfqId) {
          const source = await tx.rfq.findUnique({where:{id:rfqId}});
          if (!source || source.status === "Declined" || (clientId && source.clientId !== clientId))
            throw Object.assign(new Error("Enquiry changed during proposal creation"), { httpStatus:409 });
          const existing = await tx.proposal.findFirst({ where: { rfqId } });
          if (existing) return { created: false, proposal: existing };
        }
        const proposal = await tx.proposal.create({
          data: {
            code,
            title: req.body.title || "Proposal",
            value: initialValue,
            clientId: req.body.clientId,
            rfqId: req.body.rfqId,
            status: initialStatus,
            rejectReason: req.body.rejectReason || null,
            targetMargin: fields.data.targetMargin,
            deliverables: fields.data.deliverables,
            notes: fields.data.notes
          }
        });
        if (linkedTransaction && !linkedTransaction.proposalId) {
          await tx.transactionHeader.update({
            where: { id: linkedTransaction.id },
            data: { proposalId: proposal.id }
          });
        }
        await logAudit(
          "create",
          "Proposal",
          proposal.id,
          `Created Proposal ${proposal.title} (${code}) with value $${proposal.value}`,
          user || role, tx
        );
        return { created:true, proposal };
      });
      res.status(result.created ? 201 : 200).json(maskEntity(result.proposal, role));
    } catch(e: any) {
      if (e.httpStatus === 409) return sendRouteError(res, req, e, 409, "Unable to complete the request.", () => ({error:e.message}));
      if (e.code === "P2002" && req.body.rfqId) {
        const existing = await prisma.proposal.findFirst({where:{rfqId:req.body.rfqId}}).catch(() => null);
        if (existing && existing.clientId === req.body.clientId) return res.json(maskEntity(existing,role));
        return res.sendStatus(409);
      }
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to create Proposal");
    }
  });


  router.put("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const original = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!original) return res.status(404).json({ error: "Not found" });

      if (req.body.expectedUpdatedAt !== undefined && req.body.expectedUpdatedAt !== original.updatedAt.toISOString()) return res.status(409).json({ error: 'Proposal changed since this form was loaded. Refresh before saving.' });

      for (const field of ['clientId', 'rfqId']) {
        if (req.body[field] !== undefined && (typeof req.body[field] !== 'string' || !req.body[field].trim())) {
          return res.status(400).json({ error: `${field} must identify an existing commercial record.` });
        }
      }
      const requestedStatus = req.body.status;
      const isOutcomeTransition = original.status === "SUBMITTED" && (requestedStatus === "WON" || requestedStatus === "LOST");
      const valueChanged =
        req.body.value !== undefined && Math.abs(parseFloat(req.body.value) - Number(original.value)) > 0.001;
      const titleChanged = req.body.title !== undefined && String(req.body.title) !== String(original.title);
      const clientChanged = req.body.clientId !== undefined && String(req.body.clientId) !== String(original.clientId);
      const rfqChanged = req.body.rfqId !== undefined && req.body.rfqId !== original.rfqId;
      const sourceChanged = clientChanged || rfqChanged;
      const contentKeys = isOutcomeTransition ? ["targetMargin", "deliverables"] : ["targetMargin", "deliverables", "notes"];
      const contentChanged = contentKeys.some(key => req.body[key] !== undefined && (key === "targetMargin" ? req.body[key] !== original.targetMargin : String(req.body[key] ?? "") !== String((original as any)[key] ?? "")));
      const commercialModified = valueChanged || titleChanged || sourceChanged || contentChanged;

      if (commercialModified && ["WON", "LOST", "SUBMITTED", "CANCELLED"].includes(original.status)) {
        return res.status(400).json({
          error: `Commercial terms cannot be edited directly while proposal is in '${original.status}' status.`
        });
      }

      if (
        commercialModified &&
        requestedStatus &&
        ["APPROVED", "READY_FOR_SUBMISSION", "SUBMITTED", "WON"].includes(requestedStatus)
      ) {
        return res.status(400).json({
          error: "Cannot modify proposal commercial terms while simultaneously transitioning to an approved, submitted, or awarded state. Commercial changes require fresh approvals."
        });
      }

      if (requestedStatus && requestedStatus !== original.status && ["REJECTED", "LOST"].includes(requestedStatus)) {
        if (!hasPermission(role, "proposals", "approve")) {
          return res.status(403).json({
            error: `Access denied. Proposal approval authority is required to mark a proposal as ${requestedStatus}.`
          });
        }
      }

      let awardRef: string | null = null;

      if (requestedStatus && requestedStatus !== original.status) {
        if (requestedStatus === "APPROVED" || requestedStatus === "READY_FOR_SUBMISSION") {
          // Verify actual approval evidence bound to current revision first
          const approvalCheck = await verifyProposalApprovalEvidence(original.id);
          if (!approvalCheck.valid) {
            return res.status(400).json({
              error: approvalCheck.error || "Cannot transition proposal to READY_FOR_SUBMISSION without verified approvals from both Admin and Team Lead."
            });
          }

          // R01/R02: Unconditional creator self-approval block
          const firstLog = await prisma.auditLog.findFirst({
            where: { entity: "Proposal", entityId: original.id, action: { in: ["create", "CREATE"] } },
            orderBy: { createdAt: "asc" }
          });
          if (firstLog && isSameActor(firstLog.details, user, role)) {
            return res.status(403).json({ error: "Separation of duties: Requester cannot approve their own Proposal request." });
          }
        }

        if (requestedStatus === "WON") {
          // R08: Establish WON only through authorized award transition with required evidence
          if (original.status !== "SUBMITTED") {
            return res.status(400).json({
              error: `Invalid transition to WON from status '${original.status}'. Proposal must be in SUBMITTED status before client award.`
            });
          }
          const awardRoles = ["Sales Manager", "Admin", "System Admin", "MD / Executive Director"];
          if (!awardRoles.includes(role)) {
            return res.status(403).json({
              error: `Access denied. Role '${role}' is not authorized to record client contract award.`
            });
          }
          awardRef = req.body.awardReference || req.body.awardNotes || req.body.clientPoNumber || req.body.notes;
          if (!awardRef || String(awardRef).trim() === "") {
            return res.status(400).json({
              error: "Client award evidence (awardReference, awardNotes, or clientPoNumber) is required to record WON status."
            });
          }
          const approvalCheck = await verifyProposalApprovalEvidence(original.id);
          if (!approvalCheck.valid) {
            return res.status(400).json({
              error: approvalCheck.error || "Cannot award proposal without verified internal approvals for the submitted revision."
            });
          }
        }

        if (requestedStatus === "SUBMITTED") {
          const approvalCheck = await verifyProposalApprovalEvidence(original.id);
          if (!approvalCheck.valid) {
            return res.status(400).json({
              error: approvalCheck.error || "Cannot submit proposal without verified approvals from both Admin and Team Lead."
            });
          }
        }
      }

      const validation = ProposalUpdateSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
      }
      if (validation.data.status && !checkTransition("Proposal", original.status, validation.data.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }
      
      const allowedProposalFields = ["title", "value", "clientId", "rfqId", "status", "rejectReason", "targetMargin", "deliverables", "notes"];
      const updateData: any = {};
      for (const key of allowedProposalFields) {
        if (key in (validation.data as any) && (validation.data as any)[key] !== undefined) {
          if (key === "value") {
            updateData[key] = parseFloat((validation.data as any)[key]) || 0;
          } else {
            updateData[key] = (validation.data as any)[key];
          }
        }
      }

      if (requestedStatus === "WON") {
        const awardParts: string[] = [];
        const poStr = req.body.clientPoNumber ? String(req.body.clientPoNumber).trim() : "";
        const refStr = req.body.awardReference ? String(req.body.awardReference).trim() : "";
        const awardNotesStr = req.body.awardNotes ? String(req.body.awardNotes).trim() : "";
        if (poStr) awardParts.push(`Client PO: ${poStr}`);
        if (refStr && refStr !== poStr) awardParts.push(`Award Ref: ${refStr}`);
        if (awardNotesStr) awardParts.push(`Award Notes: ${awardNotesStr}`);
        if (awardParts.length > 0) {
          const baseNotes = updateData.notes !== undefined ? String(updateData.notes ?? "") : String(original.notes ?? "");
          const awardLine = `[Client Award] ${awardParts.join(" | ")}`;
          if (!baseNotes.includes(awardLine)) {
            updateData.notes = baseNotes ? `${baseNotes}\n${awardLine}` : awardLine;
          }
        }
      }

      const prop = await withSerializableTransaction(async (tx) => {
        // Claim the reviewed revision before any content or status mutation.
        updateData.updatedAt = new Date(Math.max(Date.now(), original.updatedAt.getTime() + 1));
        const claimed = await tx.proposal.updateMany({ where: { id: original.id, updatedAt: original.updatedAt }, data: { updatedAt: updateData.updatedAt } });
        if (claimed.count !== 1) throw Object.assign(new Error('Proposal changed concurrently. Refresh before saving.'), { httpStatus: 409 });
        if (sourceChanged) {
          const [approvals, versions, transaction] = await Promise.all([
            tx.proposalApproval.count({ where: { proposalId: original.id } }),
            tx.proposalVersion.count({ where: { proposalId: original.id } }),
            tx.transactionHeader.findFirst({ where: { OR: [{ proposalId: original.id }, { rfqId: original.rfqId }] }, select: { id: true } }),
          ]);
          if (!['DRAFT', 'COSTING'].includes(original.status) || approvals || versions || transaction) {
            throw Object.assign(new Error('Proposal source is locked after approval, version or quotation activity. Create a new proposal for a different enquiry/client.'), { httpStatus: 409 });
          }
          const nextClientId = req.body.clientId ?? original.clientId;
          const nextRfqId = req.body.rfqId ?? original.rfqId;
          const [client, enquiry] = await Promise.all([
            tx.client.findUnique({ where: { id: nextClientId }, select: { id: true, status: true } }),
            tx.rfq.findUnique({ where: { id: nextRfqId }, select: { id: true, clientId: true, status: true } }),
          ]);
          if (!client || !enquiry) throw Object.assign(new Error('Referenced client or enquiry not found.'), { httpStatus: 404 });
          if (client.status === 'ARCHIVED' || enquiry.status === 'Declined') throw Object.assign(new Error('Cannot use an archived client or declined enquiry.'), { httpStatus: 400 });
          if (enquiry.clientId !== client.id) throw Object.assign(new Error('Proposal clientId must match the selected enquiry client.'), { httpStatus: 400 });
        }
        // If commercial terms changed after approvals existed, invalidate prior approvals and require re-approval
        if (commercialModified) {
          const existingApprovals = await tx.proposalApproval.count({ where: { proposalId: original.id } });
          if (existingApprovals > 0) {
            await tx.proposalApproval.deleteMany({ where: { proposalId: original.id } });
            await tx.proposalApproval.createMany({
              data: [
                { proposalId: original.id, approvalRole: "Admin", approvalStatus: "Pending" },
                { proposalId: original.id, approvalRole: "Team Lead", approvalStatus: "Pending" }
              ]
            });
          }
          if (
            !updateData.status &&
            ["READY_FOR_SUBMISSION", "APPROVED", "SUBMITTED", "WON"].includes(original.status)
          ) {
            updateData.status = "INTERNAL_APPROVAL_PENDING";
          }
          await logAudit(
            "revision",
            "Proposal",
            original.id,
            `Commercial terms modified on Proposal ${original.code}; prior approvals invalidated`,
            user || role,
            tx
          );
        }

        // Ensure canonical dual-signoff slots exist when entering an internal approval pending status
        const enteringApprovalGate =
          updateData.status &&
          ["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"].includes(updateData.status) &&
          !["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"].includes(original.status);
        if (enteringApprovalGate) {
          const currentSlots = await tx.proposalApproval.findMany({ where: { proposalId: original.id } });
          if (currentSlots.length === 0 || isLegacySeededProposalPlaceholder(currentSlots)) {
            if (currentSlots.length > 0) {
              await tx.proposalApproval.deleteMany({ where: { proposalId: original.id } });
            }
            await tx.proposalApproval.createMany({
              data: [
                { proposalId: original.id, approvalRole: "Admin", approvalStatus: "Pending" },
                { proposalId: original.id, approvalRole: "Team Lead", approvalStatus: "Pending" }
              ]
            });
          }
        }

        const updatedProp = await tx.proposal.update({
          where: { id: req.params.id },
          data: updateData
        });

        if (requestedStatus === "WON" && awardRef) {
          await logAudit(
            "award",
            "Proposal",
            updatedProp.id,
            `Client Award Recorded [Ref: ${awardRef}] - Updated Proposal ${updatedProp.title} status to WON`,
            user || role,
            tx
          );
        } else {
          await logAudit(
            "edit",
            "Proposal",
            updatedProp.id,
            `Updated Proposal ${updatedProp.title} status to ${updatedProp.status}`,
            user || role,
            tx
          );
        }

        return updatedProp;
      });

      if (
        updateData.status &&
        ["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"].includes(updateData.status) &&
        !["INTERNAL_APPROVAL_PENDING", "PENDING_APPROVAL"].includes(original.status)
      ) {
        await notifyApproverRoles(
          APPROVAL_ROUTING_MATRIX.proposal.requiredRoles,
          "Internal approval pending",
          `Proposal ${prop.code} (${prop.title}) requires dual sign-off (Admin / Executive Director + Team Lead / Sales Manager).`,
          { excludeUserId: user?.id }
        ).catch(() => {});
      }
      
      res.json(maskEntity(prop, role));
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendRouteError(res, req, e, e?.httpStatus, "Failed to update Proposal", () => ({ error: e.httpStatus ? e.message : "Failed to update Proposal" }));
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
      sendServerError(res, req, e, "Failed to fetch Proposal transaction");
    }
  });

  router.post("/:id/transaction", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { clientId, subject, transactionType, currency, rfqId } = req.body;
    try {
      const proposal = await prisma.proposal.findUnique({ where: { id: req.params.id } });
      if (!proposal) return res.status(404).json({ error: "Proposal not found" });
      if (clientId && clientId !== proposal.clientId) {
        return res.status(400).json({ error: "Client ID does not match the proposal's client." });
      }
      const code = await generateCode("Transaction", "transactions");
      
      const newTransaction = await prisma.transactionHeader.create({
        data: {
          proposalId: proposal.id,
          rfqId: rfqId || proposal.rfqId || null,
          clientId: proposal.clientId,
          subject: subject || proposal.title,
          transactionType: transactionType || "PROPOSAL",
          currency: currency || "SAR",
          code,
          status: "Draft",
          createdBy: user?.email || user?.id || role,
          financialSummary: {
            create: {
              currency: currency || "SAR",
              vatRatePercentage: 15,
              totalCostExVat: 0,
              totalRevenueExVat: 0,
              netProfitExVat: 0,
              markupPercentage: 0,
              grossMarginPercentage: 0,
              clientVatAmount: 0,
              clientGrandTotalIncVat: 0
            }
          },
          terms: {
            create: {
              quoteValidityDays: 30,
              paymentTerms: "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
              deliveryWindowMinDays: 7,
              deliveryWindowMaxDays: 14,
              subVendorDeliveryType: "DIRECT_TO_SITE",
              clientFacingDeliveryMinDays: 7,
              clientFacingDeliveryMaxDays: 14
            }
          }
        },
        include: { financialSummary: true, terms: true }
      });
      res.status(201).json(maskEntity(newTransaction, role));
    } catch (e: any) {
      console.error(e);
      sendServerError(res, req, e, "Failed to create Proposal transaction");
    }
  });

  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const prop = await prisma.proposal.findUnique({
      where: { id: req.params.id },
      include: { client: true, rfq: true, contract: true, approvals: true }
    });
    if (!prop) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(prop, role));
  });
  
  // Convert Proposal to Contract

  router.post("/:id/convert", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "contracts", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.contract.findUnique({ where: { proposalId: req.params.id } });
      if (existing) {
        return res.status(200).json(maskEntity(existing, role));
      }

      const awardCheck = await validateProposalAwardForContract(req.params.id);
      if (!awardCheck.valid) {
        return res.status(awardCheck.status || 400).json({ error: awardCheck.error });
      }
      const prop = awardCheck.proposal!;

      const contract = await prisma.$transaction(async (tx) => {
        const existing = await tx.contract.findUnique({ where: { proposalId: prop.id } });
        if (existing) return existing;

        const code = await generateCode("Contract", "contracts", undefined, tx);
        const newContract = await tx.contract.create({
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

        await logAudit(
          "convert",
          "Proposal",
          prop.id,
          `Converted Proposal ${prop.code} to Contract ${code}`,
          user || role,
          tx
        );
        await logAudit(
          "create",
          "Contract",
          newContract.id,
          `Created Contract ${newContract.title} (${code}) from Proposal ${prop.code}`,
          user || role,
          tx
        );
        return newContract;
      });

      res.json(maskEntity(contract, role));
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to convert proposal to contract");
    }
  });

export default router;
