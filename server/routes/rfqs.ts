import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 25;
    const search = (req.query.search as string || "").trim();
    
    const where: any = search ? {
      OR: [
        { title: { contains: search } },
        { code: { contains: search } },
        { client: { name: { contains: search } } }
      ]
    } : {};
    
    const [rfqs, total] = await Promise.all([
      prisma.rfq.findMany({
        where,
        include: { client: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      }),
      prisma.rfq.count({ where })
    ]);
    
    res.json({ items: maskEntity(rfqs, role), total, page, pageSize });
  });
  

  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const client = await prisma.client.findUnique({
        where: { id: req.body.clientId }
      });
      if (client && client.status === "ARCHIVED") {
        return res.status(400).json({ error: "Cannot create an RFQ for an archived client." });
      }

      const code = await generateCode("Rfq", "rfqs");
      const {
        clientId,
        type,
        title,
        description,
        requestedScope,
        priority,
        submissionDeadline,
        followUpFrequencyDays,
        notes
      } = req.body;
      if (!clientId || !title) {
        return res.status(400).json({ error: "clientId and title are required." });
      }
      
      const rfq = await prisma.rfq.create({
        data: {
          code,
          clientId,
          type: type || "INBOUND",
          title,
          description: description ?? null,
          requestedScope: requestedScope ?? null,
          priority: priority || "Medium",
          submissionDeadline: submissionDeadline ? new Date(submissionDeadline) : null,
          followUpFrequencyDays: followUpFrequencyDays ? Number(followUpFrequencyDays) : 7,
          notes: notes ?? null,
          status: "Pending Review"
        }
      });
      
      await logAudit(
        "create",
        "Rfq",
        rfq.id,
        `Created RFQ ${rfq.title} (${code})`,
        role
      );
      
      res.json(maskEntity(rfq, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create RFQ" });
    }
  });




  router.post("/:id/review", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "approve")) {
      return res.status(403).json({ error: "Access denied: RFQ review requires approval authority." });
    }
    try {
      const existing = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "RFQ not found" });

      const { action, reason } = req.body;
      if (action === "Decline" && !reason) {
        return res.status(400).json({ error: "Decline reason is required" });
      }
      const nextStatus = action === "Decline" ? "Declined" : "Accepted";
      if (!checkTransition("Rfq", existing.status, nextStatus)) {
        return res.status(400).json({ error: `Invalid RFQ transition from ${existing.status} to ${nextStatus}` });
      }
      
      const rfq = await prisma.rfq.update({
        where: { id: req.params.id },
        data: {
          status: nextStatus,
          declineReason: action === "Decline" ? reason : null,
          declinedBy: action === "Decline" ? role : null,
          declinedAt: action === "Decline" ? new Date() : null,
        }
      });
      
      await logAudit("update", "Rfq", rfq.id, `RFQ ${action === 'Decline' ? 'Declined' : 'Accepted'}`, role);
      if (action === "Decline") {
        await sendNotification("Admin", "RFQ Declined", `RFQ ${rfq.code} was declined`);
        await sendNotification("MD / Executive Director", "RFQ Declined", `RFQ ${rfq.code} was declined`);
      } else {
        await sendNotification("Team", "RFQ Accepted", `RFQ ${rfq.code} was accepted`);
      }
      res.json(maskEntity(rfq, role));
    } catch(e) {
      res.status(500).json({ error: "Failed to review RFQ" });
    }
  });


  router.post("/:id/assign", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "RFQ not found" });
      if (!checkTransition("Rfq", existing.status, "Assigned")) {
        return res.status(400).json({ error: `Cannot assign RFQ from status ${existing.status}` });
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
          assignedBy: role,
          assignedAt: new Date()
        }
      });
      await logAudit("update", "Rfq", rfq.id, `RFQ Assigned`, role);
      await sendNotification("Team", "RFQ Assigned", `You have been assigned to RFQ ${rfq.code}`);
      res.json(maskEntity(rfq, role));
    } catch(e) {
      res.status(500).json({ error: "Failed to assign RFQ" });
    }
  });


  router.post("/:id/start-sourcing", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "RFQ not found" });
      if (!checkTransition("Rfq", existing.status, "On Sourcing")) {
        return res.status(400).json({ error: `Cannot start sourcing from status ${existing.status}` });
      }

      const rfq = await prisma.rfq.update({
        where: { id: req.params.id },
        data: { status: "On Sourcing" }
      });
      await logAudit("update", "Rfq", rfq.id, `RFQ Sourcing Started`, role);
      await sendNotification("Team", "Sourcing Started", `Sourcing started for RFQ ${rfq.code}`);
      res.json(maskEntity(rfq, role));
    } catch(e) {
      res.status(500).json({ error: "Failed to start sourcing" });
    }
  });


  router.post("/:id/create-proposal", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "proposals", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const rfq = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!rfq) return res.status(404).json({ error: "RFQ not found" });
      if (!checkTransition("Rfq", rfq.status, "Proposal Preparation")) {
        return res.status(400).json({ error: `Cannot create proposal from RFQ status ${rfq.status}` });
      }

      await prisma.rfq.update({
        where: { id: req.params.id },
        data: { status: "Proposal Preparation" }
      });

      const code = await generateCode("Proposal", "proposals");
      const proposal = await prisma.proposal.create({
        data: {
          code,
          rfqId: rfq.id,
          clientId: rfq.clientId,
          title: rfq.title,
          value: 0,
          status: "DRAFT"
        }
      });
      await logAudit("create", "Proposal", proposal.id, `Created proposal from RFQ`, role);
      res.json(maskEntity(proposal, role));
    } catch(e) {
      res.status(500).json({ error: "Failed to create proposal" });
    }
  });

  // --- RFQ Messages ---

  router.get("/:id/messages", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const messages = await prisma.rfqMessage.findMany({
        where: { rfqId: req.params.id },
        orderBy: { createdAt: 'asc' }
      });
      res.json(messages);
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to load messages" });
    }
  });


  router.post("/:id/messages", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      const message = await prisma.rfqMessage.create({
        data: {
          rfqId: req.params.id,
          senderId: role,
          senderRole: role,
          message: req.body.message,
          attachmentId: req.body.attachmentId || null
        }
      });
      await logAudit("create", "RfqMessage", message.id, `Message added to RFQ`, role);
      await sendNotification("Team", "Team message received", `New message on RFQ ${req.params.id}`);
      res.json(message);
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to send message" });
    }
  });

  // --- Proposal Workflow Endpoints ---

  router.put("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const rfq = await prisma.rfq.findUnique({ where: { id: req.params.id } });
      if (!rfq) return res.status(404).json({ error: "Not found" });

      const requestedStatus = req.body.status;
      if (requestedStatus && requestedStatus !== rfq.status) {
        const normalizedNext = String(requestedStatus).toUpperCase();
        if (normalizedNext === "ACCEPTED" || normalizedNext === "APPROVED" || normalizedNext === "DECLINED") {
          if (!hasPermission(role, "rfqs", "approve")) {
            return res.status(403).json({ error: "Access denied: approving or declining an RFQ requires approval authority." });
          }
          // Check: requester cannot approve own request
          const auditLogs = await prisma.auditLog.findMany({
            where: { entity: "Rfq", entityId: rfq.id },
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
      
      const updated = await prisma.rfq.update({
        where: { id: req.params.id },
        data: validation.data
      });
      
      await logAudit(
        "edit",
        "Rfq",
        updated.id,
        `Updated RFQ ${updated.title} status to ${updated.status}`,
        role
      );
      
      res.json(maskEntity(updated, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update RFQ" });
    }
  });


  router.delete("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "delete")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      await prisma.rfq.delete({ where: { id: req.params.id } });
      res.json({ success: true });
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to delete RFQ" });
    }
  });


  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const rfq = await prisma.rfq.findUnique({
      where: { id: req.params.id },
      include: { client: true, proposals: true }
    });
    if (!rfq) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(rfq, role));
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
        res.status(500).json({ error: "Failed to analyze RFQ with AI", details: String(e), stack: e?.stack });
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
      res.status(500).json({ error: "Failed to fetch RFQ transaction" });
    }
  });

  router.post("/:id/transaction", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { clientId, subject, transactionType, currency } = req.body;
    try {
      const year = new Date().getFullYear();
      const count = await prisma.transactionHeader.count();
      const code = `TRN-${year}-${String(count + 1).padStart(4, '0')}`;

      const newTransaction = await prisma.transactionHeader.create({
        data: {
          rfqId: req.params.id,
          clientId,
          subject,
          transactionType: transactionType || "RFQ",
          currency: currency || "SR",
          code,
          status: "Draft",
          createdBy: role
        }
      });
      res.status(201).json(newTransaction);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create RFQ transaction" });
    }
  });

export default router;
