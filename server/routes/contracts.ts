import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, sendNotification, ai, Type, isSameActor } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateContractHtml } from "../lib/templates/contractPdfTemplate";
import { validateProposalAwardForContract } from "./proposals";

const router = express.Router();

  router.get("/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view") || shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied. Financial clearance required to export contract PDF." });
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
    
    const isExplicitlyPaginated = req.query.page !== undefined;
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = req.query.pageSize ? parseInt(req.query.pageSize as string) : (isExplicitlyPaginated ? 25 : 1000);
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
        include: { client: true, proposal: true, projects: true, scopeRoutes: true },
        orderBy: { createdAt: 'desc' },
        skip: isExplicitlyPaginated ? (page - 1) * pageSize : 0,
        take: pageSize
      }),
      prisma.contract.count({ where })
    ]);
    
    const masked = maskEntity(items, role);
    if (isExplicitlyPaginated || req.query.format === "paginated") {
      return res.json({ items: masked, total, page, pageSize });
    }
    return res.json(masked);
  });


  router.post("/", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "contracts", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { title, clientId, proposalId, value, type, status } = req.body;
      const cleanProposalId = (proposalId && typeof proposalId === "string" && proposalId.trim() !== "") ? proposalId.trim() : null;

      if (status && !["DRAFT", "PENDING_APPROVAL"].includes(status)) {
        return res.status(400).json({
          error: `Invalid initial status '${status}'. New contracts must be initialized in DRAFT or PENDING_APPROVAL status.`
        });
      }

      if (cleanProposalId) {
        const awardCheck = await validateProposalAwardForContract(cleanProposalId, clientId);
        if (!awardCheck.valid) {
          return res.status(awardCheck.status || 400).json({ error: awardCheck.error });
        }
        const existingContract = await prisma.contract.findUnique({ where: { proposalId: cleanProposalId } });
        if (existingContract) {
          return res.json(maskEntity(existingContract, role));
        }
      }

      const code = req.body.code || (await generateCode("Contract", "contracts"));
      
      const contract = await prisma.contract.create({
        data: {
          code,
          title: title || "New Contract",
          clientId: clientId,
          proposalId: cleanProposalId,
          value: parseFloat(value || 0),
          type: type || "Project",
          status: status || "DRAFT"
        }
      });
      
      await logAudit(
        "create",
        "Contract",
        contract.id,
        `Created Contract ${contract.title} (${code})`,
        user || role
      );
      
      res.json(maskEntity(contract, role));
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create Contract" });
    }
  });


  router.put("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "contracts", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const original = await prisma.contract.findUnique({ where: { id: req.params.id } });
      if (!original) return res.status(404).json({ error: "Not found" });

      const requestedStatus = req.body.status;
      if (requestedStatus && requestedStatus !== original.status) {
        if (requestedStatus === "APPROVED" || requestedStatus === "ACTIVE") {
          // Check: requester cannot approve own request (unconditional, including executives)
          const firstLog = await prisma.auditLog.findFirst({
            where: { entity: "Contract", entityId: original.id, action: { in: ["create", "CREATE"] } },
            orderBy: { createdAt: "asc" }
          });
          if (firstLog && isSameActor(firstLog.details, user, role)) {
            return res.status(403).json({ error: "Separation of duties: Requester cannot approve their own Contract request." });
          }
        }
      }

      const validation = ContractUpdateSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
      }
      const isManagerOrAdmin = role === "Sales Manager" || role === "MD / Executive Director" || role === "Admin" || role === "System Admin";
      const isValidTransition = checkTransition("Contract", original.status, validation.data.status) || (isManagerOrAdmin && original.status === "DRAFT" && validation.data.status === "ACTIVE");
      if (validation.data.status && !isValidTransition) {
        return res.status(400).json({ error: "Invalid status transition" });
      }
      
      const allowedContractFields = ["title", "value", "type", "status", "proposalId", "clientId"];
      const updateData: any = {};
      for (const key of allowedContractFields) {
        if (key in (validation.data as any) && (validation.data as any)[key] !== undefined) {
          if (key === "value") {
            updateData[key] = parseFloat((validation.data as any)[key]) || 0;
          } else if (key === "proposalId") {
            const pId = (validation.data as any)[key];
            updateData[key] = (pId && typeof pId === "string" && pId.trim() !== "") ? pId.trim() : null;
          } else {
            updateData[key] = (validation.data as any)[key];
          }
        }
      }

      // Validate proposal award whenever proposalId is linked or updated
      const nextProposalId = updateData.proposalId !== undefined ? updateData.proposalId : original.proposalId;
      const nextClientId = updateData.clientId !== undefined ? updateData.clientId : original.clientId;
      if (nextProposalId && (updateData.proposalId !== undefined || updateData.clientId !== undefined)) {
        const awardCheck = await validateProposalAwardForContract(nextProposalId, nextClientId);
        if (!awardCheck.valid) {
          return res.status(awardCheck.status || 400).json({ error: awardCheck.error });
        }
        const otherContract = await prisma.contract.findFirst({
          where: { proposalId: nextProposalId, NOT: { id: req.params.id } }
        });
        if (otherContract) {
          return res.status(409).json({ error: "Proposal is already linked to another contract." });
        }
      }

      const contract = await prisma.contract.update({
        where: { id: req.params.id },
        data: updateData
      });
      
      await logAudit(
        "edit",
        "Contract",
        contract.id,
        `Updated Contract ${contract.title} status to ${contract.status}`,
        user || role
      );
      
      res.json(maskEntity(contract, role));
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update Contract" });
    }
  });

  router.get("/:id/approval-history", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const logs = await prisma.auditLog.findMany({
        where: {
          entity: "Contract",
          entityId: req.params.id
        },
        orderBy: { createdAt: "desc" }
      });
      res.json(logs);
    } catch(e) {
      res.status(500).json({ error: "Failed to fetch contract approval history" });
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
    const masked = maskEntity(item, role);
    if (masked && masked.scopeRoutes) {
      masked.scopeRoutings = masked.scopeRoutes;
    }
    res.json(masked);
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
    const { category, allocatedValue, department, notes } = req.body;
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

      const currentAllocated = (contract.scopeRoutes || []).reduce(
        (sum, r) => sum + (parseFloat(r.allocatedValue as any) || 0),
        0
      );
      const contractTotal = parseFloat(contract.value as any) || 0;

      if (currentAllocated + val > contractTotal + 0.01) {
        return res.status(400).json({
          error: `Over-allocation Warning: Total allocated budget (SAR ${(currentAllocated + val).toLocaleString()}) cannot exceed total contract value (SAR ${contractTotal.toLocaleString()}). Maximum remaining allocatable budget is SAR ${Math.max(0, contractTotal - currentAllocated).toLocaleString()}.`,
          code: "OVER_ALLOCATION_EXCEEDED"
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
        `Created scope route ${category} for department ${department} with allocated value SAR ${val}`,
        role
      );
      res.status(201).json(scopeRoute);
    } catch (e) {
      res.status(500).json({ error: "Failed to create scope route" });
    }
  });

  /**
   * Yanbu Industrial Auto-Partitioning Engine (40% Civil / 25% Manpower / 20% Fleet / 15% Materials or custom ratios)
   */
  router.post(["/:id/scope-routing/auto-partition", "/:id/scope-routes/auto-partition"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "edit")) {
      return res.status(403).json({ error: "Access denied. Contracts edit permission required." });
    }

    try {
      const contract = await prisma.contract.findUnique({
        where: { id: req.params.id },
        include: { scopeRoutes: true, client: true }
      });

      if (!contract) {
        return res.status(404).json({ error: "Contract not found" });
      }

      if (contract.status !== "ACTIVE") {
        return res.status(400).json({
          error: `Auto-partitioning requires an ACTIVE contract. Current status is ${contract.status}. Please activate the contract before dispatching operational scopes.`
        });
      }

      const currentAllocated = (contract.scopeRoutes || []).reduce(
        (sum, r) => sum + (parseFloat(r.allocatedValue as any) || 0),
        0
      );
      const contractValue = parseFloat(contract.value as any) || 0;
      const unallocatedBalance = Math.round(Math.max(0, contractValue - currentAllocated) * 100) / 100;

      if (unallocatedBalance <= 0.01) {
        return res.status(400).json({
          error: "Contract budget is already fully allocated across operational scopes (SAR 0.00 unallocated balance)."
        });
      }

      // Check for custom ratios or standard Yanbu Industrial Split: 40% Civil, 25% Manpower, 20% Fleet, 15% Materials
      const customRatios = req.body?.ratios;
      const civilPct = customRatios?.civil !== undefined ? parseFloat(customRatios.civil) / 100 : 0.40;
      const manpowerPct = customRatios?.manpower !== undefined ? parseFloat(customRatios.manpower) / 100 : 0.25;
      const fleetPct = customRatios?.fleet !== undefined ? parseFloat(customRatios.fleet) / 100 : 0.20;

      // Exact Penny Balancing across allocations
      const civilAmount = Math.round(unallocatedBalance * civilPct * 100) / 100;
      const manpowerAmount = Math.round(unallocatedBalance * manpowerPct * 100) / 100;
      const fleetAmount = Math.round(unallocatedBalance * fleetPct * 100) / 100;
      const materialsAmount = Math.round((unallocatedBalance - (civilAmount + manpowerAmount + fleetAmount)) * 100) / 100;

      const userIdentifier = (req as any).user?.name || (req as any).user?.email || "System Admin";

      const partitionSpecs = [
        {
          category: "Civil Works Sourcing",
          department: "Civil Projects & Contracting Team",
          allocatedValue: civilAmount,
          notes: "Yanbu Industrial civil foundations, earthworks & structural execution (40% allocation)"
        },
        {
          category: "Manpower Supply",
          department: "Manpower Operations Division",
          allocatedValue: manpowerAmount,
          notes: "Certified field manpower, certified riggers, safety supervisors & technicians (25% allocation)"
        },
        {
          category: "Heavy Fleet Logistics",
          department: "Logistics & Fleet Operations",
          allocatedValue: fleetAmount,
          notes: "Heavy crane mobilization, trailers & specialized earth-moving machinery (20% allocation)"
        },
        {
          category: "Procurement & Materials",
          department: "Supply Chain & Procurement Division",
          allocatedValue: materialsAmount,
          notes: "Consumables, structural steel, pipeline footings & direct materials intake (15% allocation)"
        }
      ];

      const createdRoutes = [];
      for (const spec of partitionSpecs) {
        if (spec.allocatedValue > 0) {
          const route = await prisma.contractScopeRoute.create({
            data: {
              contractId: contract.id,
              category: spec.category,
              department: spec.department,
              allocatedValue: spec.allocatedValue,
              notes: spec.notes,
              createdBy: userIdentifier
            }
          });
          createdRoutes.push(route);
        }
      }

      await logAudit(
        "contract_auto_partitioned",
        "Contract",
        contract.id,
        `Auto-partitioned remaining budget of SAR ${unallocatedBalance.toFixed(2)} using Yanbu Industrial Standard Split (40% Civil, 25% Manpower, 20% Fleet, 15% Materials)`,
        role
      );

      const allUpdatedRoutes = await prisma.contractScopeRoute.findMany({
        where: { contractId: contract.id },
        orderBy: { createdAt: "desc" }
      });

      return res.json({
        success: true,
        message: `Successfully partitioned SAR ${unallocatedBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} using Yanbu Industrial Standard Ratios (40/25/20/15).`,
        unallocatedBalance: 0,
        partitionedAmount: unallocatedBalance,
        routesCreated: createdRoutes,
        allRoutes: maskEntity(allUpdatedRoutes, role)
      });
    } catch (e: any) {
      console.error("Auto-partition error:", e);
      return res.status(500).json({ error: "Failed to auto-partition contract scopes", details: e.message });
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
