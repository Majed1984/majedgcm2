import { sendRouteError, sendServerError } from "../lib/http-runtime";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { roundHalala, prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, sendNotification, notifyApproverRoles, ai, Type, isSameActor, withSerializableTransaction, isUniqueConstraintViolation, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { APPROVAL_ROUTING_MATRIX } from "../../src/lib/approvalRouting";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateContractHtml } from "../lib/templates/contractPdfTemplate";
import { validateProposalAwardForContract } from "./proposals";
import { sanitizeAuditLogsForRole } from "./audit";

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
      return sendServerError(res, req, e, "Failed to generate contract PDF");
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
      const { title, description, clientId, proposalId, value, type, status, startDate, endDate, rejectReason } = req.body;
      const cleanProposalId = (proposalId && typeof proposalId === "string" && proposalId.trim() !== "") ? proposalId.trim() : null;

      let parsedStartDate: Date | null = null;
      if (startDate !== undefined && startDate !== null && String(startDate).trim() !== "") {
        parsedStartDate = new Date(String(startDate));
        if (Number.isNaN(parsedStartDate.getTime())) {
          return res.status(400).json({ error: "Invalid startDate format." });
        }
      }
      let parsedEndDate: Date | null = null;
      if (endDate !== undefined && endDate !== null && String(endDate).trim() !== "") {
        parsedEndDate = new Date(String(endDate));
        if (Number.isNaN(parsedEndDate.getTime())) {
          return res.status(400).json({ error: "Invalid endDate format." });
        }
      }

      if (status && !["DRAFT", "PENDING_APPROVAL"].includes(status)) {
        return res.status(400).json({
          error: `Invalid initial status '${status}'. New contracts must be initialized in DRAFT or PENDING_APPROVAL status.`
        });
      }

      if (!clientId) {
        return res.status(400).json({ error: "Client is required to create a contract." });
      }

      const amount = Number(value ?? 0);
      if (!["string","number"].includes(typeof (value ?? 0)) || !Number.isFinite(amount) || amount < 0 ||
          !Number.isSafeInteger(Math.round(amount * 100)) || amount !== roundHalala(amount))
        return res.status(400).json({error:"Invalid contract amount."});
      if (parsedStartDate && parsedEndDate && parsedEndDate < parsedStartDate)
        return res.status(400).json({error:"Contract end date precedes start date."});
      const result = await withSerializableTransaction(async (tx) => {
        const clientRecord = await tx.client.findUnique({ where: { id: clientId } });
        if (!clientRecord) {
          const err: any = new Error("Client not found.");
          err.httpStatus = 404;
          throw err;
        }
        if (clientRecord.status === "ARCHIVED") {
          const err: any = new Error("Cannot create a contract for an archived client.");
          err.httpStatus = 400;
          throw err;
        }

        if (!cleanProposalId && !hasPermission(role, "contracts", "approve")) {
          const err: any = new Error("Contracts without a linked awarded proposal require contract approval authority to set the contractual value.");
          err.httpStatus = 403;
          err.code = "CONTRACT_PROPOSAL_OR_APPROVER_REQUIRED";
          throw err;
        }

        if (cleanProposalId) {
          const awardCheck = await validateProposalAwardForContract(cleanProposalId, clientId, tx);
          if (!awardCheck.valid) {
            const err: any = new Error(awardCheck.error || "Invalid proposal award for contract.");
            err.httpStatus = awardCheck.status || 400;
            throw err;
          }
          if (amount !== roundHalala(awardCheck.proposal.value))
            throw Object.assign(new Error("Contract amount must match the awarded proposal."),{httpStatus:400});
          const existingContract = await tx.contract.findUnique({ where: { proposalId: cleanProposalId } });
          if (existingContract) {
            return existingContract;
          }
        }

        const code = req.body.code ? String(req.body.code).trim() : (await generateCode("Contract", "contracts", undefined, tx));

        const contract = await tx.contract.create({
          data: {
            code,
            title: title || "New Contract",
            description: description !== undefined && description !== null && String(description).trim() !== "" ? String(description).trim() : null,
            clientId: clientId,
            proposalId: cleanProposalId,
            value: amount,
            type: type || "Project",
            status: status || "DRAFT",
            startDate: parsedStartDate,
            endDate: parsedEndDate,
            rejectReason: rejectReason !== undefined && rejectReason !== null && String(rejectReason).trim() !== "" ? String(rejectReason).trim() : null
          }
        });

        await logAudit(
          "create",
          "Contract",
          contract.id,
          `Created Contract ${contract.title} (${code})`,
          user || role,
          tx
        );

        return contract;
      });

      res.json(maskEntity(result, role));
    } catch (e: any) {
      if (isUniqueConstraintViolation(e)) {
        const target = Array.isArray(e?.meta?.target) ? e.meta.target.join(", ") : String(e?.meta?.target || "");
        const msg = target.includes("proposalId")
          ? "A contract already exists for this proposal."
          : "Contract code or unique reference already exists.";
        return res.status(409).json({ error: msg, code: "CONFLICT" });
      }
      if (e?.httpStatus) {
        return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code }));
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to create Contract");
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
        if (["APPROVED", "ACTIVE", "REJECTED"].includes(requestedStatus)) {
          if (!hasPermission(role, "contracts", "approve")) {
            return res.status(403).json({
              error: `Access denied: Contract approval authority required to transition contract to ${requestedStatus}.`
            });
          }
        }
        if (requestedStatus === "APPROVED" || requestedStatus === "ACTIVE") {
          // 3f: Check SoD against BOTH creator and last editor (unconditional, including executives)
          const [firstLog, lastEditLog] = await Promise.all([
            prisma.auditLog.findFirst({
              where: { entity: "Contract", entityId: original.id, action: { in: ["create", "CREATE"] } },
              orderBy: { createdAt: "asc" }
            }),
            prisma.auditLog.findFirst({
              where: {
                entity: "Contract",
                entityId: original.id,
                action: { in: ["create", "CREATE", "edit", "EDIT", "update", "UPDATE"] },

              },
              orderBy: { createdAt: "desc" }
            }),
          ]);
          if (firstLog && (firstLog.actorId ? firstLog.actorId === user.id : isSameActor(firstLog.details, user, role))) {
            return res.status(403).json({ error: "Separation of duties: Requester cannot approve their own Contract request.", code: "CONTRACT_SOD_VIOLATION" });
          }
          if (lastEditLog && (lastEditLog.actorId ? lastEditLog.actorId === user.id : isSameActor(lastEditLog.details, user, role))) {
            return res.status(403).json({ error: "Separation of duties: The last editor of a contract cannot approve or activate their own edits.", code: "CONTRACT_LAST_EDITOR_SOD_VIOLATION" });
          }
        }
      }

      const validation = ContractUpdateSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
      }
      const isValidTransition = checkTransition("Contract", original.status, validation.data.status);
      if (validation.data.status !== undefined && !validation.data.status.trim())
        return res.status(400).json({error:"Status cannot be empty."});
      if (validation.data.status && !isValidTransition) {
        return res.status(400).json({ error: "Invalid status transition" });
      }
      
      const allowedContractFields = ["title", "description", "value", "type", "status", "proposalId", "clientId", "startDate", "endDate", "rejectReason"];
      const updateData: any = {};
      for (const key of allowedContractFields) {
        if (key in (validation.data as any) && (validation.data as any)[key] !== undefined) {
          if (key === "value") {
            const parsedVal = parseFloat((validation.data as any)[key]);
            if (isNaN(parsedVal) || parsedVal < 0) {
              return res.status(400).json({ error: "Contract value must be a non-negative number." });
            }
            updateData[key] = parsedVal;
          } else if (key === "proposalId") {
            const pId = (validation.data as any)[key];
            updateData[key] = (pId && typeof pId === "string" && pId.trim() !== "") ? pId.trim() : null;
          } else if (key === "startDate" || key === "endDate") {
            const rawDate = (validation.data as any)[key];
            if (rawDate === null || String(rawDate).trim() === "") {
              updateData[key] = null;
            } else {
              const parsedDate = new Date(String(rawDate));
              if (Number.isNaN(parsedDate.getTime())) {
                return res.status(400).json({ error: `Invalid ${key} format.` });
              }
              updateData[key] = parsedDate;
            }
          } else if (key === "description" || key === "rejectReason") {
            const rawText = (validation.data as any)[key];
            updateData[key] = rawText === null || String(rawText).trim() === "" ? null : String(rawText).trim();
          } else {
            updateData[key] = (validation.data as any)[key];
          }
        }
      }

      // Guard against post-activation commercial tampering and scope-budget inversion
      const isLockedCommercial = ["PENDING_APPROVAL", "APPROVED", "ACTIVE", "COMPLETED", "CLOSED", "CANCELLED"].includes(original.status);
      const changedTerms = ["value","type","clientId","proposalId"].some(k=>updateData[k]!==undefined && updateData[k] !== (original as any)[k]);
      if (changedTerms && !hasPermission(role,"contracts","approve")) return res.status(403).json({error:"Contract approval required to change commercial terms."});
      if (original.proposalId && updateData.proposalId===null) return res.status(409).json({error:"Awarded proposal cannot be detached."});
      if (isLockedCommercial) {
        if (
          (updateData.value !== undefined && updateData.value !== original.value) ||
          (updateData.type !== undefined && updateData.type !== original.type) ||
          (updateData.clientId !== undefined && updateData.clientId !== original.clientId) ||
          (updateData.proposalId !== undefined && updateData.proposalId !== original.proposalId)
        ) {
          return res.status(400).json({
            error: `Commercial terms (value, client, proposal) cannot be directly modified while contract is ${original.status}. Use a formal contract amendment.`,
            code: "CONTRACT_COMMERCIAL_LOCKED"
          });
        }
      }

      const start = updateData.startDate === undefined ? original.startDate : updateData.startDate;
      const end = updateData.endDate === undefined ? original.endDate : updateData.endDate;
      if ((start && end && end < start) || (requestedStatus === "ACTIVE" && original.status !== "ACTIVE" && (!start || !end)))
        return res.status(400).json({error:"Provide a valid contract term before activation."});
      if (updateData.value !== undefined) {
        if (updateData.value < 0 || updateData.value !== roundHalala(updateData.value) ||
            !Number.isSafeInteger(Math.round(updateData.value * 100))) return res.status(400).json({error:"Invalid contract amount."});
        const existingRoutes = await prisma.contractScopeRoute.findMany({
          where: { contractId: original.id }
        });
        const allocatedSum = existingRoutes.reduce((s, r) => s + (parseFloat(r.allocatedValue as any) || 0), 0);
        if (updateData.value + 0.01 < allocatedSum) {
          return res.status(400).json({
            error: `Contract value (SAR ${updateData.value.toLocaleString()}) cannot be lower than already allocated scope routes (SAR ${allocatedSum.toLocaleString()}).`,
            code: "CONTRACT_BELOW_ALLOCATED_SCOPES"
          });
        }
      }

      // Validate proposal award whenever proposalId is linked or updated
      const nextProposalId = updateData.proposalId !== undefined ? updateData.proposalId : original.proposalId;
      const nextClientId = updateData.clientId !== undefined ? updateData.clientId : original.clientId;
      const contract = await withSerializableTransaction(async tx => {
        if (nextProposalId && (["DRAFT","REJECTED","PENDING_APPROVAL","APPROVED"].includes(original.status))) {
          const award = await validateProposalAwardForContract(nextProposalId, nextClientId, tx);
          if (!award.valid) throw Object.assign(new Error(award.error),{httpStatus:award.status || 400});
          if (roundHalala(award.proposal.value) !== (updateData.value ?? original.value))
            throw Object.assign(new Error("Contract amount must match the awarded proposal."),{httpStatus:400});
        }
        const changed = await tx.contract.update({
          where: {id:original.id, updatedAt:original.updatedAt, status:original.status}, data:updateData,
        });
        await logAudit(changed.status==="APPROVED" && original.status!=="APPROVED" ? "APPROVE":"edit","Contract",changed.id,`Updated Contract ${changed.title} status to ${changed.status}`,user || role,tx);
        return changed;
      });

      if (contract.status === "PENDING_APPROVAL" && original.status !== "PENDING_APPROVAL") {
        await notifyApproverRoles(
          APPROVAL_ROUTING_MATRIX.contract.requiredRoles,
          "Contract Approval Required",
          `Contract ${contract.code} (${contract.title}) requires Legal & Executive Approval (MD / Executive Director, Admin, or Sales Manager).`,
          { excludeUserId: user?.id }
        ).catch(() => {});
      }
      
      res.json(maskEntity(contract, role));
    } catch(e: any) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      if (e?.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message}));
      if (e?.code === "P2025" || isUniqueConstraintViolation(e))
        return res.status(409).json({error:"Contract or proposal changed. Refresh and retry."});
      sendServerError(res, req, e, "Failed to update Contract");
    }
  });

  router.get("/:id/approval-history", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const rows = await prisma.auditLog.findMany({
        where: {
          entity: "Contract",
          entityId: req.params.id
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      });
      const { items } = applyPaginationHeaders(res, rows, pagination.limit);
      res.json(sanitizeAuditLogsForRole(items, role));
    } catch(e) {
      sendServerError(res, req, e, "Failed to fetch contract approval history");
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
      sendServerError(res, req, e, "Failed to fetch scope routes");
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
      const result = await prisma.$transaction(async (tx) => {
        const contract = await tx.contract.findUnique({
          where: { id: req.params.id },
          include: { scopeRoutes: true }
        });
        if (!contract) {
          return { errorStatus: 404, errorBody: { error: "Contract not found" } };
        }
        if (!["APPROVED", "ACTIVE"].includes(contract.status)) {
          return {
            errorStatus: 400,
            errorBody: {
              error: `Scope routing requires an APPROVED or ACTIVE contract (current status: ${contract.status}).`,
              code: "CONTRACT_NOT_ACTIVE"
            }
          };
        }

        const currentAllocated = (contract.scopeRoutes || []).reduce(
          (sum, r) => sum + (parseFloat(r.allocatedValue as any) || 0),
          0
        );
        const contractTotal = parseFloat(contract.value as any) || 0;

        if (currentAllocated + val > contractTotal + 0.01) {
          return {
            errorStatus: 400,
            errorBody: {
              error: `Over-allocation Warning: Total allocated budget (SAR ${(currentAllocated + val).toLocaleString()}) cannot exceed total contract value (SAR ${contractTotal.toLocaleString()}). Maximum remaining allocatable budget is SAR ${Math.max(0, contractTotal - currentAllocated).toLocaleString()}.`,
              code: "OVER_ALLOCATION_EXCEEDED"
            }
          };
        }

        const scopeRoute = await tx.contractScopeRoute.create({
          data: {
            contractId: req.params.id,
            category,
            allocatedValue: val,
            department,
            notes,
            createdBy: (req as any).user?.email || (req as any).user?.name || "Unknown"
          }
        });
        return { scopeRoute };
      });

      if ("errorStatus" in result) {
        return res.status(result.errorStatus!).json(result.errorBody);
      }

      await logAudit(
        "contract_scope_route_created",
        "Contract",
        req.params.id,
        `Created scope route ${category} for department ${department} with allocated value SAR ${val}`,
        (req as any).user || role
      );
      res.status(201).json(maskEntity(result.scopeRoute, role));
    } catch (e) {
      sendServerError(res, req, e, "Failed to create scope route");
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
      // Validate custom ratios before transaction
      const customRatios = req.body?.ratios;
      const civilRaw = customRatios?.civil !== undefined ? parseFloat(customRatios.civil) : 40;
      const manpowerRaw = customRatios?.manpower !== undefined ? parseFloat(customRatios.manpower) : 25;
      const fleetRaw = customRatios?.fleet !== undefined ? parseFloat(customRatios.fleet) : 20;
      const materialsRaw = customRatios?.materials !== undefined
        ? parseFloat(customRatios.materials)
        : Math.round((100 - (civilRaw + manpowerRaw + fleetRaw)) * 100) / 100;

      if (
        [civilRaw, manpowerRaw, fleetRaw, materialsRaw].some(r => isNaN(r) || r < 0) ||
        civilRaw + manpowerRaw + fleetRaw + materialsRaw > 100.01 ||
        civilRaw + manpowerRaw + fleetRaw + materialsRaw <= 0
      ) {
        return res.status(400).json({
          error: "Invalid auto-partition ratios. All percentages must be non-negative and total must not exceed 100%."
        });
      }

      const civilPct = civilRaw / 100;
      const manpowerPct = manpowerRaw / 100;
      const fleetPct = fleetRaw / 100;
      const materialsPct = materialsRaw / 100;
      const isFullAllocation = Math.abs(civilRaw + manpowerRaw + fleetRaw + materialsRaw - 100) < 0.01;

      const userIdentifier = (req as any).user?.name || (req as any).user?.email || "System Admin";

      const txResult = await prisma.$transaction(async (tx) => {
        const contract = await tx.contract.findUnique({
          where: { id: req.params.id },
          include: { scopeRoutes: true, client: true }
        });

        if (!contract) {
          return { errorStatus: 404, errorBody: { error: "Contract not found" } };
        }

        if (contract.status !== "ACTIVE") {
          return {
            errorStatus: 400,
            errorBody: {
              error: `Auto-partitioning requires an ACTIVE contract. Current status is ${contract.status}. Please activate the contract before dispatching operational scopes.`
            }
          };
        }

        const currentAllocated = (contract.scopeRoutes || []).reduce(
          (sum, r) => sum + (parseFloat(r.allocatedValue as any) || 0),
          0
        );
        const contractValue = parseFloat(contract.value as any) || 0;
        const unallocatedBalance = Math.round(Math.max(0, contractValue - currentAllocated) * 100) / 100;

        if (unallocatedBalance <= 0.01) {
          return {
            errorStatus: 400,
            errorBody: {
              error: "Contract budget is already fully allocated across operational scopes (SAR 0.00 unallocated balance)."
            }
          };
        }

        // Exact Penny Balancing across allocations
        const civilAmount = Math.round(unallocatedBalance * civilPct * 100) / 100;
        const manpowerAmount = Math.round(unallocatedBalance * manpowerPct * 100) / 100;
        const fleetAmount = Math.round(unallocatedBalance * fleetPct * 100) / 100;
        const materialsAmount = isFullAllocation
          ? Math.round(Math.max(0, unallocatedBalance - (civilAmount + manpowerAmount + fleetAmount)) * 100) / 100
          : Math.round(unallocatedBalance * materialsPct * 100) / 100;

        const partitionSpecs = [
          {
            category: "Civil Works Sourcing",
            department: "Civil Projects & Contracting Team",
            allocatedValue: civilAmount,
            notes: `Yanbu Industrial civil foundations, earthworks & structural execution (${civilRaw}% allocation)`
          },
          {
            category: "Manpower Supply",
            department: "Manpower Operations Division",
            allocatedValue: manpowerAmount,
            notes: `Certified field manpower, certified riggers, safety supervisors & technicians (${manpowerRaw}% allocation)`
          },
          {
            category: "Heavy Fleet Logistics",
            department: "Logistics & Fleet Operations",
            allocatedValue: fleetAmount,
            notes: `Heavy crane mobilization, trailers & specialized earth-moving machinery (${fleetRaw}% allocation)`
          },
          {
            category: "Procurement & Materials",
            department: "Supply Chain & Procurement Division",
            allocatedValue: materialsAmount,
            notes: `Consumables, structural steel, pipeline footings & direct materials intake (${materialsRaw}% allocation)`
          }
        ];

        const createdRoutes = [];
        for (const spec of partitionSpecs) {
          if (spec.allocatedValue > 0) {
            const route = await tx.contractScopeRoute.create({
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

        const partitionedTotal = Math.round(createdRoutes.reduce((s, r) => s + Number(r.allocatedValue || 0), 0) * 100) / 100;
        const remainingUnallocated = Math.round(Math.max(0, unallocatedBalance - partitionedTotal) * 100) / 100;

        const allUpdatedRoutes = await tx.contractScopeRoute.findMany({
          where: { contractId: contract.id },
          orderBy: { createdAt: "desc" }
        });

        return {
          contractId: contract.id,
          partitionedTotal,
          remainingUnallocated,
          createdRoutes,
          allUpdatedRoutes
        };
      });

      if ("errorStatus" in txResult) {
        return res.status(txResult.errorStatus!).json(txResult.errorBody);
      }

      await logAudit(
        "contract_auto_partitioned",
        "Contract",
        txResult.contractId,
        `Auto-partitioned budget of SAR ${txResult.partitionedTotal.toFixed(2)} (${civilRaw}% Civil, ${manpowerRaw}% Manpower, ${fleetRaw}% Fleet, ${materialsRaw}% Materials)`,
        (req as any).user || role
      );

      return res.json({
        success: true,
        message: `Successfully partitioned SAR ${txResult.partitionedTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} using Ratios (${civilRaw}/${manpowerRaw}/${fleetRaw}/${materialsRaw}).`,
        unallocatedBalance: txResult.remainingUnallocated,
        partitionedAmount: txResult.partitionedTotal,
        routesCreated: maskEntity(txResult.createdRoutes, role),
        allRoutes: maskEntity(txResult.allUpdatedRoutes, role)
      });
    } catch (e: any) {
      console.error("Auto-partition error:", e);
      return sendServerError(res, req, e, "Failed to auto-partition contract scopes");
    }
  });

  router.delete(["/:id/scope-routes/:routeId", "/:id/scope-routing/:routeId"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "contracts", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const contract = await prisma.contract.findUnique({
        where: { id: req.params.id },
        select: { id: true, status: true }
      });
      if (!contract) {
        return res.status(404).json({ error: "Contract not found" });
      }
      if (["CLOSED", "COMPLETED", "CANCELLED", "TERMINATED", "REJECTED"].includes(String(contract.status || "").toUpperCase())) {
        return res.status(400).json({
          error: `Cannot delete scope route on a ${contract.status} contract.`,
          code: "CONTRACT_CLOSED"
        });
      }
      const route = await prisma.contractScopeRoute.findFirst({
        where: { id: req.params.routeId, contractId: req.params.id }
      });
      if (!route) {
        return res.status(404).json({ error: "Scope route not found" });
      }
      await prisma.contractScopeRoute.delete({
        where: { id: route.id }
      });
      await logAudit(
        "contract_scope_route_deleted",
        "Contract",
        req.params.id,
        `Revoked scope route ${req.params.routeId}`,
        (req as any).user || role
      );
      res.json({ success: true });
    } catch (e) {
      sendServerError(res, req, e, "Failed to delete scope route");
    }
  });

export default router;
