import { sendServerError } from "../lib/http-runtime";
import { reserveGeminiRequest } from "../services/gemini-budget";
import rateLimit from "express-rate-limit";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  const milestoneGenLimit = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { trustProxy: false, xForwardedForHeader: false, forwardedHeader: false },
    keyGenerator: (req) => String((req as any).user?.id || "anonymous"),
  });

  router.post("/generate-milestones", milestoneGenLimit, async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { projectId, projectTitle, projectValue } = req.body || {};
      const parsedVal = Number(projectValue);
      if (
        typeof projectId !== "string" || !projectId.trim() || projectId.length > 100 ||
        typeof projectTitle !== "string" || !projectTitle.trim() || projectTitle.length > 200 ||
        !Number.isFinite(parsedVal) || parsedVal <= 0 || parsedVal > 1e12
      ) {
        return res.status(400).json({
          error: "Valid projectId, projectTitle (<= 200 chars), and positive finite projectValue are required.",
          code: "INVALID_MILESTONE_GENERATION_INPUT",
        });
      }

      const prompt = `You are a professional contracting project planning advisor for Gulf Contracting & Manpower (GCM).
Create a structured project breakdown of 3 to 5 realistic milestone phases with stages for the following project:

Project Title: ${projectTitle}
Contract Value: SAR ${projectValue}

Important: The sum of estimatedValue across all milestones must exactly equal the total contract value (SAR ${projectValue}).
Each milestone can have 1 to 3 sub-stages. The sum of estimatedValue of stages inside a milestone must equal that milestone's estimatedValue.

Generate your response in standard JSON format matching this schema:
{
  "milestones": [
    {
      "name": "string (e.g. Mobilization and Site Surveying)",
      "estimatedValue": 25000,
      "estimatedCost": 18000,
      "stages": [
        {
          "name": "string (e.g. Site Clearance & Heavy Equipment Mobilization)",
          "estimatedValue": 25000
        }
      ]
    }
  ]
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
              milestones: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    estimatedValue: { type: Type.NUMBER },
                    estimatedCost: { type: Type.NUMBER },
                    stages: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          estimatedValue: { type: Type.NUMBER }
                        },
                        required: ["name", "estimatedValue"]
                      }
                    }
                  },
                  required: ["name", "estimatedValue", "estimatedCost", "stages"]
                }
              }
            },
            required: ["milestones"]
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
      res.json(data);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      if (e?.status === 429) { res.status(429).json({ error: "AI Quota Exceeded. Please try again later or check your API key." }); } else if (e?.status === 503 || String(e).includes("Timeout") || String(e).includes("fetch failed") || e?.code === "UND_ERR_HEADERS_TIMEOUT") {
        res.status(503).json({ error: "AI model is currently experiencing high demand. Please try again later." });
      } else {
        sendServerError(res, req, e, "Failed to generate milestones with AI");
      }
    }
  });

  // --- Apply AI Generated Milestones ---

export async function buildSanitizedAdvisorContext(role: string): Promise<string> {
  const canViewCrm = hasPermission(role, "crm", "view");
  const canViewRfqs = hasPermission(role, "rfqs", "view");
  const canViewProposals = hasPermission(role, "proposals", "view");
  const canViewContracts = hasPermission(role, "contracts", "view");
  const canViewProjects = hasPermission(role, "projects", "view");

  const maskFinance = shouldMask(role, "finance_totals");
  const maskPayroll = shouldMask(role, "payroll_salaries");
  const maskProcurement = shouldMask(role, "procurement_costs");

  const [clientsCount,rfqSummary,proposalDetails,contractCount,projectDetails] = await Promise.all([
    canViewCrm ? prisma.client.count() : null,
    canViewRfqs ? prisma.rfq.count() : "Restricted",
    canViewProposals ? prisma.proposal.count() : "Restricted",
    canViewContracts ? prisma.contract.count() : "Restricted",
    canViewProjects ? prisma.project.count() : "Restricted",
  ]);

  return `You are the GCM Enterprise AI Advisor, a highly intelligent virtual management consultant built directly into the ERP of Gulf Contracting & Manpower (AMOAGC).
You are responding to a user with the security role of "${role}".

You have real-time access ONLY to the following role-authorized ERP statistics:
- Registered Clients: ${clientsCount !== null ? clientsCount : "Restricted"}
- Active RFQs/Enquiries: ${rfqSummary}
- Proposals Drafted:
${proposalDetails}
- Contracts: ${contractCount}
- Active Projects:
${projectDetails}

CRITICAL SECURITY DIRECTIVES:
1. Strict Context Sanitization: You MUST respect the user's active role. 
   - Finance Masking State: ${maskFinance ? "RESTRICTED (No finance totals or contract gross values allowed)" : "AUTHORIZED"}
   - Payroll Masking State: ${maskPayroll ? "RESTRICTED (No salary or wage details allowed)" : "AUTHORIZED"}
   - Procurement Cost Masking State: ${maskProcurement ? "RESTRICTED (No material purchase/supply costs allowed)" : "AUTHORIZED"}
2. If any module or financial statistic is marked as "Restricted", do NOT try to guess, estimate, or circumvent the restriction. Inform the user clearly that their current role (${role}) does not have permissions to view those details.
3. No secrets to AI: Never output system-internal information, developer API keys, database connection secrets, port mappings, or underlying backend scripts. Keep all responses strictly professional, enterprise-level, and operational.
4. Keep answers concise, scannable, and formatted in clean markdown.`;
}

  const advisorLimit = rateLimit({windowMs:60000,limit:10,standardHeaders:true,legacyHeaders:false,
    keyGenerator:req=>String((req as any).user?.id || "anonymous")});
  router.post("/advisor", advisorLimit, async (req, res) => {
    try {
      const { message, history } = req.body;
      if (typeof message !== "string" || !message.trim() || message.length > 4000 ||
          (history !== undefined && (!Array.isArray(history) || history.length > 20 ||
          history.some(h => typeof h?.text !== "string" || h.text.length > 4000)))) {
        return res.status(400).json({ error: "Invalid message or excessive history" });
      }

      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "reports", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const systemInstruction = await buildSanitizedAdvisorContext(role);

      const safeHistory = Array.isArray(history) ? history.filter(h=>h.role==="user").slice(-5) : [];
      const formattedContents = [
        ...(safeHistory.map((h: any) => ({
          role: "user",
          parts: [{ text: String(h?.text || "") }]
        }))),
        { role: "user", parts: [{ text: String(message || "") }] }
      ];

      if (!await reserveGeminiRequest((req as any).user?.id)) {
        return res.status(429).json({ error: "Daily AI request budget exhausted", code: "AI_DAILY_LIMIT" });
      }
      const response = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: formattedContents,
        config: {
          systemInstruction
        }
      });

      res.json({ text: response.text || "I was unable to formulate a response. Please check back shortly." });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      if (e?.status === 429) { res.status(429).json({ error: "AI Quota Exceeded. Please try again later or check your API key." }); } else if (e?.status === 503 || String(e).includes("Timeout") || String(e).includes("fetch failed") || e?.code === "UND_ERR_HEADERS_TIMEOUT") {
        res.status(503).json({ error: "AI model is currently experiencing high demand. Please try again later." });
      } else {
        sendServerError(res, req, e, "Failed to generate response from AI Advisor");
      }
    }
  });

export default router;
