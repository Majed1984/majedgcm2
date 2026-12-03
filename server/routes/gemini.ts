import express from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: any) => String(req.user?.id || req.ip || "anon"),
  validate: { xForwardedForHeader: false, trustProxy: false },
  message: { error: "AI request limit exceeded. Please wait a minute before retrying.", code: "AI_RATE_LIMITED" },
});
router.use(aiLimiter);

  router.post("/generate-milestones", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { projectId, projectTitle, projectValue } = req.body;
      if (!projectId || !projectTitle || !projectValue) {
        return res.status(400).json({ error: "ProjectId, projectTitle and projectValue are required" });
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
        res.status(500).json({ error: "Failed to generate milestones with AI" });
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

  const clientsCount = canViewCrm ? await prisma.client.count() : null;
  const rfqs = canViewRfqs
    ? await prisma.rfq.findMany({ select: { title: true, status: true }, orderBy: { createdAt: "desc" }, take: 50 })
    : [];
  const proposals = canViewProposals
    ? await prisma.proposal.findMany({ select: { title: true, value: true, status: true }, orderBy: { createdAt: "desc" }, take: 50 })
    : [];
  const contracts = canViewContracts
    ? await prisma.contract.findMany({ select: { title: true, value: true, status: true }, orderBy: { createdAt: "desc" }, take: 50 })
    : [];
  const projects = canViewProjects
    ? await prisma.project.findMany({ select: { title: true, status: true }, orderBy: { createdAt: "desc" }, take: 50 })
    : [];

  const totalContractValue =
    !canViewContracts || maskFinance
      ? "Restricted"
      : `SAR ${contracts.reduce((sum, c) => sum + c.value, 0).toLocaleString()}`;

  const proposalDetails = !canViewProposals
    ? "Restricted (Role lacks proposals view permission)"
    : proposals
        .map((p) => {
          const valStr = maskFinance ? "Restricted" : `SAR ${p.value.toLocaleString()}`;
          return `- ${p.title} [Value: ${valStr}, Status: ${p.status}]`;
        })
        .join("\n") || "None";

  const contractDetails = !canViewContracts
    ? "Restricted (Role lacks contracts view permission)"
    : contracts
        .map((c) => {
          const valStr = maskFinance ? "Restricted" : `SAR ${c.value.toLocaleString()}`;
          return `- ${c.title} [Value: ${valStr}, Status: ${c.status}]`;
        })
        .join("\n") || "None";

  const projectDetails = !canViewProjects
    ? "Restricted (Role lacks projects view permission)"
    : projects.map((p) => `- ${p.title} [Status: ${p.status}]`).join("\n") || "None";

  const rfqSummary = !canViewRfqs
    ? "Restricted (Role lacks RFQs view permission)"
    : `${rfqs.length} (${rfqs.map((r) => `${r.title} [${r.status}]`).join(", ") || "None"})`;

  return `You are the GCM Enterprise AI Advisor, a highly intelligent virtual management consultant built directly into the ERP of Gulf Contracting & Manpower (AMOAGC).
You are responding to a user with the security role of "${role}".

You have real-time access ONLY to the following role-authorized ERP statistics:
- Registered Clients: ${clientsCount !== null ? clientsCount : "Restricted"}
- Active RFQs/Enquiries: ${rfqSummary}
- Proposals Drafted:
${proposalDetails}
- Contracts Signed: ${canViewContracts ? contracts.length : "Restricted"} with a total gross value of: ${totalContractValue}
${contractDetails}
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

  router.post("/advisor", async (req, res) => {
    try {
      const { message, history } = req.body;
      if (!message) {
        return res.status(400).json({ error: "Message is required" });
      }

      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "reports", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const systemInstruction = await buildSanitizedAdvisorContext(role);

      const safeMessage = String(message || "").slice(0, 4000);
      const safeHistory = Array.isArray(history) ? history.slice(-20) : [];
      const formattedContents = [
        ...(safeHistory.map((h: any) => ({
          role: h?.role === "user" ? "user" : "model",
          parts: [{ text: String(h?.text || "").slice(0, 4000) }]
        }))),
        { role: "user", parts: [{ text: safeMessage }] }
      ];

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
        res.status(500).json({ error: "Failed to generate response from AI Advisor" });
      }
    }
  });

export default router;
