import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {catalogueError} from "../services/quotation-catalogue";
import { reserveGeminiRequest } from "../services/gemini-budget";
import { classificationError, enquiryCategorySchema, projectDisciplineSchema } from "../../src/lib/enquiryClassification";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, notifyApproverRoles, ai, Type, isSameActor, withSerializableTransaction, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import {
  listRfqVendorBids,
  createRfqVendorBid,
  selectRfqVendorBid,
  buildQuoteFromSelectedBids,
  getRfqSourcingAvailability,
  saveRfqLineSourcing,
} from "../modules/commercial/material-trading.service";

const router = express.Router();

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
    const search = (req.query.search as string || "").trim();
    
    const category = req.query.enquiryCategory;
    const discipline = req.query.projectDiscipline;
    if (category !== undefined && !enquiryCategorySchema.safeParse(category).success) return res.status(400).json({ error: "Invalid enquiry type" });
    if (discipline !== undefined && !projectDisciplineSchema.safeParse(discipline).success) return res.status(400).json({ error: "Invalid project discipline" });
    const where: any = search ? {
      OR: [
        { title: { contains: search } },
        { code: { contains: search } },
        { client: { name: { contains: search } } }
      ]
    } : {};
    
    if (category) where.enquiryCategory = category;
    if (discipline) where.projectDiscipline = discipline;
    if (req.query.type) where.type = String(req.query.type);
    if (req.query.status) where.status = String(req.query.status);
    const [rfqs, total, statusCounts] = await Promise.all([
      prisma.rfq.findMany({
        where,
        include: { client: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      }),
      prisma.rfq.count({ where }),
      prisma.rfq.groupBy({ by: ["status"], where, _count: { _all: true } })
    ]);
    
    const countStatuses = (statuses: string[]) => statusCounts.reduce((sum, group) => sum + (statuses.includes(group.status) ? group._count._all : 0), 0);
    const summary = {
      total,
      pending: countStatuses(['Pending Review']),
      sourcing: countStatuses(['Assigned', 'On Sourcing', 'Proposal Preparation']),
      won: countStatuses(['Closed Won']),
    };
    res.json({ items: maskEntity(rfqs, role), total, page, pageSize, summary });
  });
  

  router.post("/", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const classificationIssue = classificationError(req.body.enquiryCategory, req.body.projectDiscipline);
      if (!req.body.enquiryCategory || classificationIssue) return res.status(400).json({ error: classificationIssue || "Enquiry type is required" });
      if (!req.body.clientId) {
        return res.status(400).json({ error: "clientId is required" });
      }
      const client = await prisma.client.findUnique({
        where: { id: req.body.clientId }
      });
      if (!client) {
        return res.status(404).json({ error: "Client not found" });
      }
      if (client.status === "ARCHIVED") {
        return res.status(400).json({ error: "Cannot create an RFQ for an archived client." });
      }

      const {
        code: bodyCode,
        clientId,
        type,
        title,
        description,
        requestedScope,
        priority,
        submissionDeadline,
        sourcingDeadline,
        followUpFrequencyDays,
        notes,
        aiAnalysis
      } = req.body;

      if (req.body.status && req.body.status !== "Pending Review") {
        return res.status(400).json({ error: `New RFQs must be initialized in 'Pending Review' status.` });
      }
      const rfq = await withSerializableTransaction(async tx => {
      const code = bodyCode || (await generateCode("Rfq", "rfqs", undefined, tx));
      
      const rfq = await tx.rfq.create({
        data: {
          code,
          clientId,
          type: type || "INBOUND",
          enquiryCategory: req.body.enquiryCategory,
          projectDiscipline: req.body.projectDiscipline ?? null,
          title: title || "New RFQ",
          description: description ?? null,
          requestedScope: requestedScope ?? null,
          priority: priority || "Medium",
          status: "Pending Review",
          followUpFrequencyDays: followUpFrequencyDays !== undefined ? Number(followUpFrequencyDays) : undefined,
          notes: notes ?? null,
          aiAnalysis: aiAnalysis ?? null,
          submissionDeadline: submissionDeadline ? new Date(submissionDeadline) : null,
          sourcingDeadline: sourcingDeadline ? new Date(sourcingDeadline) : null
        }
      });
      
      await logAudit(
        "create",
        "Rfq",
        rfq.id,
        `Created RFQ ${rfq.title} (${code})`,
        user || role, tx
      );
      
        return rfq;
      });
      res.json(maskEntity(rfq, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to create RFQ");
    }
  });




  router.post("/:id/review", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "approve")) {
      return res.status(403).json({ error: "Access denied. RFQ approval permission required to review RFQ." });
    }
    try {
      const { action, reason } = req.body;
      if (action !== "Accept" && action !== "Decline") {
        return res.status(400).json({ error: "Invalid review action. Expected 'Accept' or 'Decline'." });
      }
      if (action === "Decline" && (!reason || !String(reason).trim())) {
        return res.status(400).json({ error: "Decline reason is required" });
      }

      const current = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!current) {
        return res.status(404).json({ error: "RFQ not found" });
      }

      const nextStatus = action === "Decline" ? "Declined" : "Accepted";
      if (!checkTransition("Rfq", current.status, nextStatus)) {
        return res.status(400).json({ error: `Invalid RFQ status transition from '${current.status}' to '${nextStatus}'.` });
      }

      if (action === "Accept") {
        const firstLog = await prisma.auditLog.findFirst({
          where: { entity: "Rfq", entityId: current.id, action: { in: ["create", "CREATE"] } },
          orderBy: { createdAt: "asc" }
        });
        if (firstLog && isSameActor(firstLog.details, user, role)) {
          return res.status(403).json({ error: "Separation of duties: Requester cannot accept their own RFQ." });
        }
      }
      
      const rfq = await prisma.rfq.update({
        where: { id: req.params.id },
        data: {
          status: nextStatus,
          declineReason: action === "Decline" ? reason : null,
          declinedBy: action === "Decline" ? (user?.email || role) : null,
          declinedAt: action === "Decline" ? new Date() : null,
        }
      });
      
      await logAudit("update", "Rfq", rfq.id, `RFQ ${action === 'Decline' ? 'Declined' : 'Accepted'}`, user || role);
      if (action === "Decline") {
        await sendNotification("Admin", "RFQ Declined", `RFQ ${rfq.code} was declined`);
        await sendNotification("MD / Executive Director", "RFQ Declined", `RFQ ${rfq.code} was declined`);
      } else {
        await notifyApproverRoles(
          ["Sales Manager", "Team Lead", "Salesperson"],
          "RFQ Accepted",
          `RFQ ${rfq.code} was accepted`,
          { excludeUserId: user?.id }
        );
      }
      res.json(maskEntity(rfq, role));
    } catch(e) {
      sendServerError(res, req, e, "Failed to review RFQ");
    }
  });


  router.post("/:id/assign", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied. Insufficient permissions to assign RFQ." });
    }
    try {
      const current = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "RFQ not found" });
      if (!checkTransition("Rfq", current.status, "Assigned")) {
        return res.status(400).json({ error: `Cannot assign RFQ in '${current.status}' status.` });
      }
      const { assignedTeamId, assignedUserIds, assignmentNotes, sourcingDeadline, priority } = req.body;
      const rfq = await prisma.rfq.update({
        where: { id: req.params.id },
        data: {
          status: "Assigned",
          assignedTeamId,
          assignedUserIds,
          assignmentNotes,
          sourcingDeadline: sourcingDeadline ? new Date(sourcingDeadline) : null,
          priority: priority || "Medium",
          assignedBy: user?.email || role,
          assignedAt: new Date()
        }
      });
      await logAudit("update", "Rfq", rfq.id, `RFQ Assigned`, user || role);
      await notifyApproverRoles(
        ["Sales Manager", "Team Lead", "Salesperson"],
        "RFQ Assigned",
        `RFQ ${rfq.code} has been assigned for sourcing`,
        { excludeUserId: user?.id }
      );
      res.json(maskEntity(rfq, role));
    } catch(e) {
      sendServerError(res, req, e, "Failed to assign RFQ");
    }
  });


  router.post("/:id/start-sourcing", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied. Insufficient permissions to start sourcing for RFQ." });
    }
    try {
      const current = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "RFQ not found" });
      if (!checkTransition("Rfq", current.status, "On Sourcing")) {
        return res.status(400).json({ error: `Cannot start sourcing for RFQ in '${current.status}' status.` });
      }
      const rfq = await prisma.rfq.update({
        where: { id: req.params.id },
        data: { status: "On Sourcing" }
      });
      await logAudit("update", "Rfq", rfq.id, `RFQ Sourcing Started`, user || role);
      await notifyApproverRoles(
        ["Sales Manager", "Team Lead", "Salesperson"],
        "Sourcing Started",
        `Sourcing started for RFQ ${rfq.code}`,
        { excludeUserId: user?.id }
      );
      res.json(maskEntity(rfq, role));
    } catch(e) {
      sendServerError(res, req, e, "Failed to start sourcing");
    }
  });


  router.post("/:id/create-proposal", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied. Proposal creation permission required." });
    }
    try {
      const rfq = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!rfq) return res.status(404).json({ error: "RFQ not found" });

      const eligibleStatuses = ["Accepted", "Assigned", "On Sourcing", "Proposal Preparation"];
      if (!eligibleStatuses.includes(rfq.status)) {
        return res.status(400).json({
          error: `Cannot create proposal from RFQ in '${rfq.status}' status. RFQ must be accepted or in sourcing first.`
        });
      }

      const linkedTx = await prisma.transactionHeader.findFirst({
        where: { rfqId: rfq.id },
        include: { financialSummary: true, lineItems:{include:{material:true}} },
        orderBy: { createdAt: "desc" }
      });
      const initialValue = Number(linkedTx?.financialSummary?.totalRevenueExVat || 0);

      const { proposal, created } = await withSerializableTransaction(async (tx) => {
        // 3c: Idempotent one-proposal-per-RFQ enforcement
        const existingProposal = await tx.proposal.findFirst({
          where: { rfqId: rfq.id },
          orderBy: { createdAt: "asc" },
        });
        if (existingProposal) {
          return { proposal: existingProposal, created: false };
        }

        const issue=catalogueError(linkedTx?.lineItems || []);
        if(issue) throw Object.assign(new Error(issue.error),{catalogueIssue:issue});
        await tx.rfq.update({
          where: { id: req.params.id },
          data: { status: "Proposal Preparation" }
        });

        const code = await generateCode("Proposal", "proposals", undefined, tx);
        const createdProposal = await tx.proposal.create({
          data: {
            code,
            rfqId: rfq.id,
            clientId: rfq.clientId,
            title: rfq.title,
            value: initialValue,
            status: "DRAFT"
          }
        });

        if (linkedTx && !linkedTx.proposalId) {
          await tx.transactionHeader.update({
            where: { id: linkedTx.id },
            data: { proposalId: createdProposal.id }
          });
        }

        return { proposal: createdProposal, created: true };
      });

      if (created) {
        await logAudit("create", "Proposal", proposal.id, `Created proposal from RFQ ${rfq.code}`, user || role);
      }
      res.json(maskEntity(proposal, role));
    } catch(e: any) {
      if(e.catalogueIssue) return sendRouteError(res, req, e, 400, "Invalid catalogue selection", () => e.catalogueIssue);
      // Concurrent race against partial unique index Proposal_rfqId_unique_nonnull_idx -> return existing idempotently
      if (e?.code === "P2002") {
        const existing = await prisma.proposal.findFirst({ where: { rfqId: req.params.id }, orderBy: { createdAt: "asc" } });
        if (existing) return res.json(maskEntity(existing, role));
      }
      sendServerError(res, req, e, "Failed to create proposal");
    }
  });

  // --- RFQ Messages ---

  router.get("/:id/messages", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const rows = await prisma.rfqMessage.findMany({
        where: { rfqId: req.params.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      });
      const { items } = applyPaginationHeaders(res, rows, pagination.limit);
      res.json(items);
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to load messages");
    }
  });


  router.post("/:id/messages", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      const text = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      if (!text) {
        return res.status(400).json({ error: "Message content is required." });
      }
      const rfqRecord = await prisma.rfq.findUnique({ where: { id: req.params.id }, select: { id: true, code: true } });
      if (!rfqRecord) {
        return res.status(404).json({ error: "RFQ not found" });
      }
      const message = await prisma.rfqMessage.create({
        data: {
          rfqId: rfqRecord.id,
          senderId: user?.id || role,
          senderRole: role,
          message: text,
          attachmentId: req.body.attachmentId || null
        }
      });
      await logAudit("create", "RfqMessage", message.id, `Message added to RFQ ${rfqRecord.code}`, user || role);
      await notifyApproverRoles(
        ["Sales Manager", "Team Lead", "Salesperson"],
        "RFQ Discussion Update",
        `New message on RFQ ${rfqRecord.code}`,
        { excludeUserId: user?.id }
      );
      res.json(message);
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to send message");
    }
  });

  // --- Proposal Workflow Endpoints ---

  router.put("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const rfq = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!rfq) return res.status(404).json({ error: "Not found" });

      const requestedStatus = req.body.status;
      if (requestedStatus && requestedStatus !== rfq.status) {
        const normalizedReq = String(requestedStatus).toUpperCase();
        if (normalizedReq === "ACCEPTED" || normalizedReq === "APPROVED" || normalizedReq === "DECLINED") {
          if (!hasPermission(role, "rfqs", "approve")) {
            return res.status(403).json({ error: "Access denied. RFQ approval permission required for this status transition." });
          }
        }
        if (normalizedReq === "ACCEPTED" || normalizedReq === "APPROVED") {
          // Check: requester cannot approve own request
          const firstLog = await prisma.auditLog.findFirst({
            where: { entity: "Rfq", entityId: rfq.id, action: { in: ["create", "CREATE"] } },
            orderBy: { createdAt: "asc" }
          });
          if (firstLog && isSameActor(firstLog.details, user, role)) {
            return res.status(403).json({ error: "Requester cannot approve their own RFQ request." });
          }
        }
      }

      const validation = RfqUpdateSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
      }
      if (validation.data.status && !checkTransition("Rfq", rfq.status, validation.data.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }
      
      const nextCategory = validation.data.enquiryCategory ?? rfq.enquiryCategory;
      const nextDiscipline = 'projectDiscipline' in validation.data
        ? validation.data.projectDiscipline
        : nextCategory === 'PROJECT' ? rfq.projectDiscipline : null;
      const classificationIssue = classificationError(nextCategory, nextDiscipline);
      if (classificationIssue) return res.status(400).json({ error: classificationIssue });
      const allowedRfqFields = [
        "enquiryCategory","projectDiscipline","type","title","description","requestedScope","priority","submissionDeadline",
        "status","declineReason","sourcingDeadline","aiAnalysis","revisionCount","followUpFrequencyDays","notes"
      ];
      const updateData: any = {};
      for (const key of allowedRfqFields) {
        if (key in (validation.data as any) && (validation.data as any)[key] !== undefined) {
          if ((key === "submissionDeadline" || key === "sourcingDeadline" || key === "declinedAt") && (validation.data as any)[key]) {
            updateData[key] = new Date((validation.data as any)[key]);
          } else {
            updateData[key] = (validation.data as any)[key];
          }
        }
      }

      if (nextCategory !== "PROJECT") updateData.projectDiscipline = null;
      const updated = await withSerializableTransaction(async tx=>{
        const forged = ["clientId","assignedBy","declinedBy","adminApproved","teamLeadApproved"].find(k=>k in req.body && req.body[k] !== (rfq as any)[k]);
        if (forged) {
          const linked=await tx.proposal.count({where:{rfqId:rfq.id}});
          throw Object.assign(new Error("Use the designated review or assignment action."),{httpStatus:linked?409:403,code:linked?"RFQ_LOCKED_BY_PROPOSAL":"RFQ_PROTECTED_FIELD",field:forged});
        }
        const row=await tx.rfq.update({where:{id:rfq.id},data:updateData});
        await logAudit("edit","Rfq",row.id,`Updated RFQ ${row.title} status to ${row.status}`,user||role,tx);
        return row;
      });
      res.json(maskEntity(updated, role));
    } catch(e:any) {
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code,field:e.field}));
      sendServerError(res, req, e, "Failed to update RFQ");
    }
  });


  router.delete("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "delete")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const rfq = await prisma.rfq.findUnique({
        where: { id: req.params.id },
        include: {
          _count: {
            select: {
              proposals: true,
              salesOrders: true,
              purchaseOrders: true,
            },
          },
        },
      });
      if (!rfq) {
        return res.status(404).json({ error: "RFQ not found" });
      }
      const links: string[] = [];
      if (rfq._count.proposals > 0) links.push(`${rfq._count.proposals} proposal(s)`);
      if (rfq._count.salesOrders > 0) links.push(`${rfq._count.salesOrders} sales order(s)`);
      if (rfq._count.purchaseOrders > 0) links.push(`${rfq._count.purchaseOrders} purchase order(s)`);
      if (links.length > 0) {
        return res.status(409).json({
          error: `Cannot delete RFQ ${rfq.code} because it is referenced by ${links.join(", ")}.`,
          code: "RFQ_REFERENCED",
        });
      }
      await prisma.rfq.delete({ where: { id: rfq.id } });
      await logAudit("delete", "Rfq", rfq.id, `Deleted RFQ ${rfq.code} (${rfq.title})`, user || role);
      res.json({ success: true });
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to delete RFQ");
    }
  });


  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const rfq = await prisma.rfq.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        proposals: true,
        vendorBids: {
          include: {
            vendor: { select: { id: true, code: true, name: true } },
            material: { select: { id: true, code: true, name: true, unit: true } },
          },
          orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }],
        },
        salesOrders: {
          select: { id: true, code: true, status: true, procurementStatus: true, grossTotal: true },
        },
      }
    });
    if (!rfq) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(rfq, role));
  });

  // --- Supplier Bids Matrix & Material Supply Quote Builder ---
  router.get("/:id/vendor-bids", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const bids = await listRfqVendorBids(req.params.id);
      res.json(maskEntity(bids, role));
    } catch (e: any) {
      sendRouteError(res, req, e, e?.httpStatus, "Failed to load vendor bids", () => ({ error: e.message || "Failed to load vendor bids", code: e.code }));
    }
  });

  router.post("/:id/vendor-bids", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const bid = await createRfqVendorBid(req.params.id, req.body, user, role);
      res.status(201).json(maskEntity(bid, role));
    } catch (e: any) {
      sendRouteError(res, req, e, e?.httpStatus, "Failed to record vendor bid", () => ({ error: e.message || "Failed to record vendor bid", code: e.code }));
    }
  });

  router.post("/:id/vendor-bids/:bidId/select", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "procurement", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const selected = await selectRfqVendorBid(req.params.id, req.params.bidId, user, role);
      res.json(maskEntity(selected, role));
    } catch (e: any) {
      sendRouteError(res, req, e, e?.httpStatus, "Failed to select winning vendor bid", () => ({ error: e.message || "Failed to select winning vendor bid", code: e.code }));
    }
  });

  router.get("/:id/sourcing-availability", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const availability = await getRfqSourcingAvailability(req.params.id);
      res.json(maskEntity(availability, role));
    } catch (e: any) {
      sendRouteError(res, req, e, e?.httpStatus, "Failed to load RFQ sourcing availability", () => ({
        error: e.message || "Failed to load RFQ sourcing availability",
        code: e.code,
      }));
    }
  });

  router.put("/:id/sourcing", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const result = await saveRfqLineSourcing(req.params.id, req.body, user, role);
      res.json(maskEntity(result, role));
    } catch (e: any) {
      sendRouteError(res, req, e, e?.httpStatus, "Failed to save RFQ sourcing decisions", () => ({
        error: e.message || "Failed to save RFQ sourcing decisions",
        code: e.code,
      }));
    }
  });

  router.post("/:id/build-quote-from-bids", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "transactions", "create") && !hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const header = await buildQuoteFromSelectedBids(req.params.id, req.body, user, role);
      res.status(201).json(maskEntity(header, role));
    } catch (e: any) {
      sendRouteError(res, req, e, e?.httpStatus, "Failed to build BoQ quote from selected bids", () => ({
        error: e.message || "Failed to build BoQ quote from selected bids",
        code: e.code,
        ...(e.incompleteReasons ? { incompleteReasons: e.incompleteReasons } : {}),
      }));
    }
  });
  
  // Proposals

  router.post("/:id/analyze", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "rfqs", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const rfqId = req.params.id;
      const rfq = await prisma.rfq.findUnique({ where: { id: rfqId } });
      if (!rfq) return res.status(404).json({ error: "RFQ not found" });

      const title = rfq.title;
      const description = rfq.description || "No description provided.";
      

      const prompt = `You are an expert contracting, engineering and manpower allocation estimator for Gulf Contracting & Manpower (GCM / AMOAGC).
Analyze the following Request for Quotation (RFQ) Enquiry and generate a highly professional structural analysis.

RFQ Title: ${title}
RFQ Scope/Description: ${description}

Generate your response in standard JSON format matching this schema:
{
  "manpowerRequirements": [
    { "role": "string", "count": 10, "justification": "string" }
  ],
  "equipmentAndMaterials": [
    { "item": "string", "quantity": "string", "purpose": "string" }
  ],
  "executionPhases": [
    { "phaseName": "string", "estimatedDurationDays": 30, "keyDeliverables": "string" }
  ],
  "riskAssessment": [
    { "risk": "string", "severity": "HIGH", "mitigation": "string" }
  ],
  "recommendedValueRange": {
    "min": 50000,
    "max": 100000,
    "rationale": "string"
  }
}`;

      if (!await reserveGeminiRequest((req as any).user?.id)) {
        return res.status(429).json({ error: "Daily AI request budget exhausted", code: "AI_DAILY_LIMIT" });
      }
      const response = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              manpowerRequirements: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    role: { type: Type.STRING },
                    count: { type: Type.INTEGER },
                    justification: { type: Type.STRING }
                  },
                  required: ["role", "count", "justification"]
                }
              },
              equipmentAndMaterials: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    item: { type: Type.STRING },
                    quantity: { type: Type.STRING },
                    purpose: { type: Type.STRING }
                  },
                  required: ["item", "quantity", "purpose"]
                }
              },
              executionPhases: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    phaseName: { type: Type.STRING },
                    estimatedDurationDays: { type: Type.INTEGER },
                    keyDeliverables: { type: Type.STRING }
                  },
                  required: ["phaseName", "estimatedDurationDays", "keyDeliverables"]
                }
              },
              riskAssessment: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    risk: { type: Type.STRING },
                    severity: { type: Type.STRING },
                    mitigation: { type: Type.STRING }
                  },
                  required: ["risk", "severity", "mitigation"]
                }
              },
              recommendedValueRange: {
                type: Type.OBJECT,
                properties: {
                  min: { type: Type.NUMBER },
                  max: { type: Type.NUMBER },
                  rationale: { type: Type.STRING }
                },
                required: ["min", "max", "rationale"]
              }
            },
            required: [
              "manpowerRequirements",
              "equipmentAndMaterials",
              "executionPhases",
              "riskAssessment",
              "recommendedValueRange"
            ]
          }
        }
      });

      const text = response.text || "{}";
      // Strip markdown JSON code blocks
      const cleanText = text.replace(/^\`\`\`(json)?\n/i, '').replace(/\n\`\`\`$/i, '').trim();
      let data = {};
      try {
        data = JSON.parse(cleanText);
      } catch (e) {
        console.error("JSON Parse Error:", e, cleanText);
      }
      
      const updatedRfq = await prisma.rfq.update({
        where: { id: rfqId },
        data: { aiAnalysis: JSON.stringify(data) }
      });
      
      res.json(updatedRfq);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      if (e?.status === 429) { res.status(429).json({ error: "AI Quota Exceeded. Please try again later or check your API key." }); } else if (e?.status === 503 || String(e).includes("Timeout") || String(e).includes("fetch failed") || e?.code === "UND_ERR_HEADERS_TIMEOUT") {
        res.status(503).json({ error: "AI model is currently experiencing high demand. Please try again later." });
      } else {
        sendServerError(res, req, e, "Failed to analyze RFQ with AI");
      }
    }
  });

  // --- AI Milestones Generator Endpoint ---


  router.get("/:id/transaction", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    try {
      const transaction = await prisma.transactionHeader.findFirst({
        where: { rfqId: req.params.id },
        include: {
          lineItems: true,
          financialSummary: true
        }
      });
      if (!transaction) return res.json(null);
      res.json(maskEntity(transaction, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch RFQ transaction");
    }
  });

  router.post("/:id/transaction", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { clientId, subject, transactionType, currency } = req.body;
    try {
      const rfq = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!rfq) return res.status(404).json({ error: "RFQ not found" });
      if (clientId && clientId !== rfq.clientId) {
        return res.status(400).json({ error: "Client ID does not match the RFQ's client." });
      }
      const code = await generateCode("Transaction", "transactions");

      const newTransaction = await prisma.transactionHeader.create({
        data: {
          rfqId: rfq.id,
          clientId: rfq.clientId,
          subject: subject || rfq.title,
          transactionType: transactionType || "RFQ",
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
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to create RFQ transaction");
    }
  });

export default router;
