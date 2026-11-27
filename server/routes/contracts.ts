import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateContractHtml } from "../lib/templates/contractPdfTemplate";

const router = express.Router();

  router.get("/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    if (shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied: restricted financial document" });
    }
    try {
      const contract = await prisma.contract.findUnique({
        where: { id: req.params.id },
        include: { client: true, proposal: true, projects: true }
      });
      if (!contract) return res.status(404).json({ error: "Contract not found" });

      const html = generateContractHtml({ contract });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_CONTRACT_${contract.code}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate contract PDF:", e);
      return res.status(500).json({ error: "Failed to generate contract PDF", details: e.message });
    }
  });

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 25;
    const search = (req.query.search as string || "").trim();
    
    const status = req.query.status as string || "ALL";
    const where: any = {};
    if (search) {
      where.OR = [
        { title: { contains: search } },
        { code: { contains: search } },
        { client: { name: { contains: search } } }
      ];
    }
    if (status && status !== "ALL") {
      where.status = status;
    }
    
    const [items, total] = await Promise.all([
      prisma.contract.findMany({
        where,
        include: { client: true, proposal: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize
      }),
      prisma.contract.count({ where })
    ]);
    
    res.json({ items: maskEntity(items, role), total, page, pageSize });
  });


  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const code = await generateCode("Contract", "contracts");
      const { title, clientId, proposalId, value, type } = req.body;
      if (clientId) {
        const client = await prisma.client.findUnique({ where: { id: clientId } });
        if (client && client.status === "ARCHIVED") {
          return res.status(400).json({ error: "Cannot create a contract for an archived client." });
        }
      }
      
      const contract = await prisma.contract.create({
        data: {
          code,
          title: title || "New Contract",
          clientId: clientId,
          proposalId: (proposalId && typeof proposalId === "string" && proposalId.trim() !== "") ? proposalId : null,
          value: parseFloat(value || 0),
          type: type || "Project",
          status: "DRAFT"
        }
      });
      
      await logAudit(
        "create",
        "Contract",
        contract.id,
        `Created Contract ${contract.title} (${code})`,
        role
      );
      
      res.json(maskEntity(contract, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create Contract" });
    }
  });


  router.put("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const original = await prisma.contract.findUnique({ where: { id: req.params.id } });
      if (!original) return res.status(404).json({ error: "Not found" });

      const requestedStatus = req.body.status;
      if (requestedStatus && requestedStatus !== original.status) {
        if (["APPROVED", "REJECTED", "ACTIVE"].includes(requestedStatus)) {
          if (!hasPermission(role, "contracts", "approve")) {
            return res.status(403).json({ error: "Access denied: contract approval, rejection, or activation requires executive approval authority." });
          }
        }
        if (requestedStatus === "APPROVED" || requestedStatus === "ACTIVE") {
          // Check: requester cannot approve own request
          const auditLogs = await prisma.auditLog.findMany({
            where: { entity: "Contract", entityId: original.id },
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
            return res.status(403).json({ error: "Requester cannot approve their own Contract request." });
          }
        }
      }

      const validation = ContractUpdateSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
      }
      const isHighPrivilege = ["Admin", "System Admin", "MD / Executive Director"].includes(role);
      if (validation.data.status && !checkTransition("Contract", original.status, validation.data.status)) {
        if (!(isHighPrivilege && validation.data.status === "ACTIVE")) {
          return res.status(400).json({ error: "Invalid status transition" });
        }
      }
      
      const { startDate, endDate, description, ...updateData } = validation.data as any;

      const contract = await prisma.contract.update({
        where: { id: req.params.id },
        data: updateData
      });
      
      await logAudit(
        "edit",
        "Contract",
        contract.id,
        `Updated Contract ${contract.title} status to ${contract.status}`,
        role
      );
      
      res.json(maskEntity(contract, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update Contract" });
    }
  });


  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const item = await prisma.contract.findUnique({
      where: { id: req.params.id },
      include: { client: true, proposal: true, projects: true, scopeRoutes: true }
    });
    if (!item) return res.status(404).json({ error: "Not found" });
    const withRoutings = { ...item, scopeRoutings: item.scopeRoutes };
    res.json(maskEntity(withRoutings, role));
  });
  
  // Projects



  router.get(["/:id/scope-routes", "/:id/scope-routing"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const scopeRoutes = await prisma.contractScopeRoute.findMany({
        where: { contractId: req.params.id },
        orderBy: { createdAt: 'desc' }
      });
      res.json(maskEntity(scopeRoutes, role));
    } catch (e) {
      res.status(500).json({ error: "Failed to fetch scope routes" });
    }
  });

  router.post(["/:id/scope-routes", "/:id/scope-routing"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const category = req.body.category || req.body.scopeType;
    const department = req.body.department || req.body.targetModule;
    const { allocatedValue, notes } = req.body;
    if (!category || allocatedValue === undefined || !department) {
      return res.status(400).json({ error: "Missing required fields" });
    }
    const val = parseFloat(allocatedValue);
    if (isNaN(val) || val < 0) {
      return res.status(400).json({ error: "allocatedValue must be a positive number" });
    }
    
    try {
      const contract = await prisma.contract.findUnique({
        where: { id: req.params.id },
        include: { scopeRoutes: true }
      });
      if (!contract) {
        return res.status(404).json({ error: "Contract not found" });
      }
      if (contract.status !== "ACTIVE") {
        return res.status(400).json({
          error: `Scope routing requires an ACTIVE contract (current status: ${contract.status}).`,
          code: "CONTRACT_NOT_ACTIVE"
        });
      }
      const existingAllocated = contract.scopeRoutes.reduce((sum, r) => sum + (Number(r.allocatedValue) || 0), 0);
      if (contract.value > 0 && existingAllocated + val > contract.value + 0.01) {
        return res.status(400).json({
          error: `Allocation exceeds contract value. Remaining budget: ${(contract.value - existingAllocated).toFixed(2)}`,
          code: "SCOPE_ALLOCATION_EXCEEDS_CONTRACT"
        });
      }

      const scopeRoute = await prisma.contractScopeRoute.create({
        data: {
          contractId: req.params.id,
          category,
          allocatedValue: val,
          department,
          notes,
          createdBy: (req as any).user?.email || (req as any).user?.name || "Unknown"
        }
      });
      await logAudit(
        "contract_scope_route_created",
        "Contract",
        req.params.id,
        `Created scope route ${category} for department ${department}`,
        role
      );
      res.status(201).json(maskEntity(scopeRoute, role));
    } catch (e) {
      res.status(500).json({ error: "Failed to create scope route" });
    }
  });

  router.delete(["/:id/scope-routes/:routeId", "/:id/scope-routing/:routeId"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      await prisma.contractScopeRoute.delete({
        where: { id: req.params.routeId, contractId: req.params.id }
      });
      await logAudit(
        "contract_scope_route_deleted",
        "Contract",
        req.params.id,
        `Revoked scope route ${req.params.routeId}`,
        role
      );
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: "Failed to delete scope route" });
    }
  });

export default router;
