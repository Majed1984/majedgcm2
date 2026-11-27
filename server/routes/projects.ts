import express from "express";
import { prisma, generateCode, hasPermission, shouldMask, maskEntity, logAudit, isSameActor, formatAuditUser, withSerializableTransaction } from "../utils";

function maskProject(obj: any, mask: boolean) {
  if (!mask || !obj) return obj;
  const c = { ...obj };
  if (c.estimatedCost !== undefined) c.estimatedCost = null;
  if (c.actualCost !== undefined) c.actualCost = null;
  if (c.contractValue !== undefined) c.contractValue = null;
  return c;
}

const router = express.Router();

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 25;
    const search = (req.query.search as string || "").trim();
    const status = (req.query.status as string || "ALL").trim();

    const conditions = [];
    if (search) {
      conditions.push({
        OR: [
          { title: { contains: search } },
          { code: { contains: search } },
          { client: { name: { contains: search } } }
        ]
      });
    }

    if (status && status !== "ALL") {
      conditions.push({ status });
    }

    const where = conditions.length > 0 ? { AND: conditions } : {};

    const [items, total] = await Promise.all([
      prisma.project.findMany({
        where,
        include: {
          client: true,
          contract: true,
          milestones: {
            include: {
              stages: true
            }
          }
        },
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' }
      }),
      prisma.project.count({ where })
    ]);

    const maskFinancials = shouldMask(role, "projects");
    const maskedItems = items.map(p => maskProject(p, maskFinancials));

    res.json({ items: maskedItems, total, page, pageSize });
  } catch (error) {
    console.error("Error fetching projects:", error);
    res.status(500).json({ error: "Failed to fetch projects" });
  }
});

router.post("/", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  
  if (!hasPermission(role, "projects", "create")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const { title, clientId, contractId, description, startDate, targetEndDate, projectManager, priority, site, location, contractValue, estimatedCost } = req.body;
    
    if (!title) return res.status(400).json({ error: "Title is required" });

    const code = req.body.code || await generateCode("PRJ", "Project");
    const project = await prisma.project.create({
      data: {
        code,
        title,
        status: req.body.status || "PLANNED",
        clientId: clientId || null,
        contractId: contractId || null,
        description,
        startDate,
        targetEndDate,
        projectManager,
        priority: priority || "NORMAL",
        site,
        location,
        contractValue: parseFloat(contractValue) || 0,
        estimatedCost: parseFloat(estimatedCost) || 0,
      }
    });

    await logAudit("CREATE", "Project", project.id, "Project created", user || role);

    res.status(201).json(maskEntity(project, role));
  } catch (error) {
    console.error("Error creating project:", error);
    res.status(500).json({ error: "Failed to create project" });
  }
});

// Dashboard
router.get("/dashboard/stats", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  
  try {
    const [total, active, notStarted, onHold, closing, completed] = await Promise.all([
      prisma.project.count(),
      prisma.project.count({ where: { status: "ACTIVE" } }),
      prisma.project.count({ where: { status: "NOT_STARTED" } }),
      prisma.project.count({ where: { status: "ON_HOLD" } }),
      prisma.project.count({ where: { status: "CLOSING" } }),
      prisma.project.count({ where: { status: "COMPLETED" } }),
    ]);
    
    const projects = await prisma.project.findMany({
      select: { contractValue: true, estimatedCost: true, progress: true, invoiceRequests: true }
    });
    
    let overallContractValue = 0;
    let totalEstimatedCost = 0;
    let totalProgressSum = 0;
    let totalInvoiced = 0;
    
    projects.forEach(p => {
      overallContractValue += (p.contractValue || 0);
      totalEstimatedCost += (p.estimatedCost || 0);
      totalProgressSum += (p.progress || 0);
      p.invoiceRequests.forEach(ir => {
        if (ir.status === "APPROVED" || ir.status === "INVOICED") {
          totalInvoiced += (ir.amount || 0);
        }
      });
    });
    
    const averageProgress = projects.length > 0 ? (totalProgressSum / projects.length) : 0;
    
    const maskFinancials = shouldMask(role, "projects");
    
    res.json({
      totalProjects: total,
      activeProjects: active,
      projectsNotStarted: notStarted,
      projectsOnHold: onHold,
      projectsClosing: closing,
      completedProjects: completed,
      
      overallContractValue: maskFinancials ? null : overallContractValue,
      totalEstimatedCost: maskFinancials ? null : totalEstimatedCost,
      totalInvoiced: maskFinancials ? null : totalInvoiced,
      averageProgress
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch dashboard stats" });
  }
});


router.get("/:id", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        contract: true,
        milestones: {
          include: {
            stages: {
              include: {
                costs: true
              }
            }
          },
          orderBy: { createdAt: 'asc' }
        },
        scopes: true,
        costs: true,
        amendments: true,
        documents: true,
        invoiceRequests: {
          include: {
            invoices: true
          }
        },
        audits: {
          orderBy: { createdAt: 'desc' }
        }
      }
    });

    if (!project) return res.status(404).json({ error: "Project not found" });

    const maskFinancials = shouldMask(role, "projects");
    const maskedProject = maskEntity(maskProject(project, maskFinancials), role);
    
    res.json(maskedProject);
  } catch (error) {
    console.error("Error fetching project:", error);
    res.status(500).json({ error: "Failed to fetch project" });
  }
});

router.put("/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const project = await prisma.project.update({
      where: { id: req.params.id },
      data: req.body
    });

    await logAudit("UPDATE", "Project", project.id, "Project details updated", user || role);
    res.json(maskEntity(project, role));
  } catch (error) {
    console.error("Error updating project:", error);
    res.status(500).json({ error: "Failed to update project" });
  }
});

// Scope
router.post("/:id/scopes", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { title, description, quantity, unit, contractValue, notes } = req.body;
    const scope = await prisma.projectScope.create({
      data: {
        projectId: req.params.id,
        title,
        description,
        quantity: parseFloat(quantity) || 1,
        unit,
        contractValue: parseFloat(contractValue) || 0,
        notes
      }
    });
    res.status(201).json(maskEntity(scope, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to create scope" });
  }
});

// Milestones
router.post("/:id/milestones", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { name, description, weight, estimatedValue, estimatedCost, plannedStartDate, plannedEndDate } = req.body;
    const otherMs = await prisma.milestone.findMany({ where: { projectId: req.params.id } });
    const currentTotalWeight = otherMs.reduce((sum, m) => sum + (m.weight || 0), 0);
    const newWeight = parseFloat(weight) || 0;
    if (currentTotalWeight + newWeight > 100) {
      return res.status(400).json({ error: `Validation Blocked: The sum of milestone weights (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per project.` });
    }

    const code = await generateCode("MS", "Milestone");
    const ms = await prisma.milestone.create({
      data: {
        projectId: req.params.id,
        code,
        name: name || "New Milestone",
        description,
        weight: newWeight,
        estimatedValue: parseFloat(estimatedValue) || 0,
        estimatedCost: parseFloat(estimatedCost) || 0,
        plannedStartDate,
        plannedEndDate
      }
    });
    await logAudit("create", "Milestone", ms.id, `Created Milestone ${ms.name} on project ${req.params.id}`, user || role);
    res.status(201).json(maskEntity(ms, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to create milestone" });
  }
});

router.put("/:id/milestones/:msId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const existingMs = await prisma.milestone.findUnique({ where: { id: req.params.msId } });
    if (!existingMs) return res.status(404).json({ error: "Milestone not found" });
    if (existingMs.projectId !== req.params.id) {
      return res.status(400).json({ error: "Cross-project violation: Milestone does not belong to the specified project" });
    }

    if (req.body.weight !== undefined) {
      const otherMs = await prisma.milestone.findMany({
        where: { projectId: req.params.id, NOT: { id: req.params.msId } }
      });
      const totalWeight = otherMs.reduce((sum, m) => sum + (m.weight || 0), 0) + (parseFloat(req.body.weight) || 0);
      if (totalWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of milestone weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per project.` });
      }
    }

    const updateData = { ...req.body };
    delete updateData.projectId;
    delete updateData.id;

    const ms = await prisma.milestone.update({
      where: { id: req.params.msId },
      data: updateData
    });
    await logAudit("edit", "Milestone", ms.id, `Updated Milestone ${ms.name} on project ${req.params.id}`, user || role);
    res.json(maskEntity(ms, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to update milestone" });
  }
});

// Stages
router.post("/:id/milestones/:msId/stages", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const existingMs = await prisma.milestone.findUnique({ where: { id: req.params.msId } });
    if (!existingMs) return res.status(404).json({ error: "Milestone not found" });
    if (existingMs.projectId !== req.params.id) {
      return res.status(400).json({ error: "Cross-project violation: Milestone does not belong to the specified project" });
    }

    const { name, description, weight, estimatedValue, plannedStartDate, plannedEndDate } = req.body;
    const otherStages = await prisma.stage.findMany({ where: { milestoneId: req.params.msId } });
    const currentTotalWeight = otherStages.reduce((sum, s) => sum + (s.weight || 0), 0);
    const newWeight = parseFloat(weight) || 0;
    if (currentTotalWeight + newWeight > 100) {
      return res.status(400).json({ error: `Validation Blocked: The sum of stage weights (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per milestone.` });
    }

    const code = await generateCode("STG", "Stage");
    const stg = await prisma.stage.create({
      data: {
        milestoneId: req.params.msId,
        code,
        name: name || "New Stage",
        description,
        weight: newWeight,
        estimatedValue: parseFloat(estimatedValue) || 0,
        plannedStartDate,
        plannedEndDate
      }
    });
    await logAudit("create", "Stage", stg.id, `Created Stage ${stg.name} on milestone ${req.params.msId}`, user || role);
    res.status(201).json(maskEntity(stg, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to create stage" });
  }
});

router.put("/:id/milestones/:msId/stages/:stgId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const existingStg = await prisma.stage.findUnique({
      where: { id: req.params.stgId },
      include: { milestone: true }
    });
    if (!existingStg) return res.status(404).json({ error: "Stage not found" });
    if (existingStg.milestoneId !== req.params.msId || existingStg.milestone?.projectId !== req.params.id) {
      return res.status(400).json({
        error: "Cross-project violation: Stage does not belong to the specified milestone and project"
      });
    }

    if (req.body.weight !== undefined) {
      const otherStages = await prisma.stage.findMany({
        where: { milestoneId: req.params.msId, NOT: { id: req.params.stgId } }
      });
      const totalWeight = otherStages.reduce((sum, s) => sum + (s.weight || 0), 0) + (parseFloat(req.body.weight) || 0);
      if (totalWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of stage weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per milestone.` });
      }
    }

    const updateData = { ...req.body };
    delete updateData.milestoneId;
    delete updateData.id;

    const stg = await prisma.stage.update({
      where: { id: req.params.stgId },
      data: updateData
    });
    
    // Auto-update milestone progress based on stages weight
    const allStages = await prisma.stage.findMany({ where: { milestoneId: req.params.msId } });
    let totalProgress = 0;
    allStages.forEach(s => {
      totalProgress += (s.progress || 0) * (s.weight || 0) / 100;
    });
    
    await prisma.milestone.update({
      where: { id: req.params.msId },
      data: { progress: totalProgress }
    });
    
    // Auto-update project progress based on milestones weight
    const allMilestones = await prisma.milestone.findMany({ where: { projectId: req.params.id } });
    let projProgress = 0;
    allMilestones.forEach(m => {
      projProgress += (m.progress || 0) * (m.weight || 0) / 100;
    });
    
    await prisma.project.update({
      where: { id: req.params.id },
      data: { progress: projProgress }
    });
    
    await logAudit("edit", "Stage", stg.id, `Updated Stage ${stg.name} on project ${req.params.id}`, user || role);
    res.json(maskEntity(stg, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to update stage" });
  }
});

// Costs
router.post("/:id/costs", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { category, description, quantity, unit, unitCost, stageId } = req.body;
    if (stageId) {
      const stage = await prisma.stage.findFirst({
        where: { id: stageId, milestone: { projectId: req.params.id } }
      });
      if (!stage) {
        return res.status(400).json({ error: "Cross-project violation: Stage does not belong to the specified project" });
      }
    }

    const code = await generateCode("PCOST", "ProjectCost");
    const qty = parseFloat(quantity) || 1;
    const uCost = parseFloat(unitCost) || 0;
    const estCost = qty * uCost;

    const isActual = Boolean(req.body.isActual) || (parseFloat(req.body.actualCost) > 0 && parseFloat(req.body.estimatedCost) === 0);
    const finalEstimatedCost = req.body.estimatedCost !== undefined ? parseFloat(req.body.estimatedCost) : (isActual ? 0 : estCost);
    const finalActualCost = req.body.actualCost !== undefined ? parseFloat(req.body.actualCost) : (isActual ? estCost : 0);
    
    const cost = await prisma.projectCost.create({
      data: {
        projectId: req.params.id,
        code,
        stageId: stageId || null,
        category: category || "Other",
        description: description || "Cost item",
        quantity: qty,
        unit,
        unitCost: uCost,
        estimatedCost: finalEstimatedCost,
        actualCost: finalActualCost
      }
    });
    
    // Update stage estimated / actual cost if associated
    if (stageId) {
      const stageCosts = await prisma.projectCost.findMany({ where: { stageId } });
      const totalEst = stageCosts.reduce((sum, c) => sum + (c.estimatedCost || 0), 0);
      const totalAct = stageCosts.reduce((sum, c) => sum + (c.actualCost || 0), 0);
      
      await prisma.stage.update({
        where: { id: stageId },
        data: { estimatedValue: totalEst, actualCost: totalAct }
      });
    }

    // Recalculate parent project's estimatedCost and actualCost totals from all projectCost records
    const allProjCosts = await prisma.projectCost.findMany({
      where: { projectId: req.params.id }
    });
    const totalProjectEstimatedCost = allProjCosts.reduce((sum, c) => sum + (c.estimatedCost || 0), 0);
    const totalProjectActualCost = allProjCosts.reduce((sum, c) => sum + (c.actualCost || 0), 0);

    await prisma.project.update({
      where: { id: req.params.id },
      data: {
        estimatedCost: totalProjectEstimatedCost,
        actualCost: totalProjectActualCost
      }
    });
    
    await logAudit("create", "ProjectCost", cost.id, `Added cost ${cost.code} to project ${req.params.id}`, user || role);
    res.status(201).json(maskEntity(cost, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to add cost" });
  }
});

// Billing / Invoice Ready
router.post("/:id/billing", async (req, res) => {
  const user = (req as any).user;
  const role = (user?.role as string) || "Viewer";

  if (!hasPermission(role, "projects", "edit") && !hasPermission(role, "finance", "create") && !hasPermission(role, "invoices", "create")) {
    return res.status(403).json({ error: "Access denied. Insufficient permissions to create billing request." });
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: { milestones: true }
    });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { amount, description, milestoneId, stageId, progressPercent } = req.body;
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: "Amount must be a valid positive number" });
    }

    const parsedProgress = progressPercent !== undefined ? parseFloat(progressPercent) : 0;
    if (isNaN(parsedProgress) || parsedProgress < 0 || parsedProgress > 100) {
      return res.status(400).json({ error: "Progress percent must be between 0 and 100" });
    }

    if (milestoneId) {
      const ms = await prisma.milestone.findFirst({ where: { id: milestoneId, projectId: req.params.id } });
      if (!ms) return res.status(400).json({ error: "Milestone does not belong to the specified project" });
    }

    if (stageId) {
      const stage = await prisma.stage.findFirst({
        where: { id: stageId, milestone: { projectId: req.params.id } }
      });
      if (!stage) return res.status(400).json({ error: "Stage does not belong to the specified project" });
    }

    const code = req.body.code || (await generateCode("BREQ", "BillingRequest"));
    
    const reqRecord = await prisma.invoiceRequest.create({
      data: {
        code,
        projectId: req.params.id,
        amount: parsedAmount,
        description: description || "Project Billing Request",
        milestoneId: milestoneId || null,
        stageId: stageId || null,
        progressPercent: parsedProgress,
        status: "PENDING"
      }
    });
    
    await logAudit("create", "InvoiceRequest", reqRecord.id, `Billing request ${code} created for ${parsedAmount}`, user || role);
    await logAudit("CREATE", "Project", req.params.id, `Billing request ${code} created for ${parsedAmount}`, user || role);
    res.status(201).json(maskEntity(reqRecord, role));
  } catch (error) {
    console.error("Failed to request billing:", error);
    res.status(500).json({ error: "Failed to request billing" });
  }
});

router.post("/:id/billing/:reqId/approve", async (req, res) => {
  const user = (req as any).user;
  const role = (user?.role as string) || "Viewer";

  if (!hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Insufficient permissions to approve billing request." });
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      select: { id: true, clientId: true, contractId: true, contract: { select: { clientId: true } } }
    });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const reqRecord = await prisma.invoiceRequest.findUnique({
      where: { id: req.params.reqId }
    });
    if (!reqRecord) return res.status(404).json({ error: "Invoice request not found" });

    // CRITICAL R04: exact request/project association
    if (reqRecord.projectId !== req.params.id) {
      return res.status(400).json({
        error: "Cross-project violation: Invoice request does not belong to the specified project"
      });
    }

    // Idempotent retry: if already approved, return existing records
    if (reqRecord.status === "APPROVED") {
      const existingIr = await prisma.invoiceReadyRecord.findFirst({
        where: { source_key: reqRecord.id }
      });
      return res.json({ reqRecord, ir: existingIr, invoiceReadyRecord: existingIr, idempotent: true });
    }

    if (reqRecord.status !== "PENDING") {
      return res.status(400).json({
        error: `Cannot approve request with status '${reqRecord.status}'. Only PENDING requests may be approved.`
      });
    }

    // Unconditional Separation of Duties: requester cannot approve own billing request (even if executive)
    const firstAudit = await prisma.auditLog.findFirst({
      where: {
        OR: [
          { entity: "InvoiceRequest", entityId: reqRecord.id, action: { in: ["create", "CREATE"] } },
          { entity: "Project", entityId: req.params.id, details: { contains: reqRecord.code } }
        ]
      },
      orderBy: { createdAt: "asc" }
    });

    if (firstAudit && isSameActor(firstAudit.details, user, role)) {
      return res.status(403).json({
        error: "Separation of duties: Requester cannot approve their own billing request."
      });
    }

    const baseAmount = Math.round(((Number(reqRecord.amount) || 0) + Number.EPSILON) * 100) / 100;
    const vatAmount = Math.round(((baseAmount * 0.15) + Number.EPSILON) * 100) / 100;
    const totalAmount = Math.round(((baseAmount + vatAmount) + Number.EPSILON) * 100) / 100;
    const resolvedClientId = project.clientId || project.contract?.clientId || null;

    const irCode = await generateCode("IR", "InvoiceReady");

    // Atomic transaction with conditional status claim
    const { updatedRecord, ir, idempotent } = await withSerializableTransaction(async (tx) => {
      const claim = await tx.invoiceRequest.updateMany({
        where: { id: req.params.reqId, projectId: req.params.id, status: "PENDING" },
        data: { status: "APPROVED" }
      });
      if (claim.count === 0) {
        const current = await tx.invoiceRequest.findUnique({ where: { id: req.params.reqId } });
        const existing = await tx.invoiceReadyRecord.findFirst({ where: { source_key: reqRecord.id } });
        return { updatedRecord: current, ir: existing, idempotent: true };
      }

      const updated = await tx.invoiceRequest.findUnique({ where: { id: req.params.reqId } });

      const newIr = await tx.invoiceReadyRecord.create({
        data: {
          code: irCode,
          project_id: req.params.id,
          projectId: req.params.id,
          client_id: resolvedClientId,
          clientId: resolvedClientId,
          contract_id: project.contractId || null,
          contractId: project.contractId || null,
          billing_amount: baseAmount,
          total_billable_amount: baseAmount,
          amount: baseAmount,
          status: "PENDING",
          source_module: "PROJECT",
          sourceModule: "PROJECT",
          source_type: "BILLING_REQUEST",
          sourceType: "BILLING_REQUEST",
          source_key: reqRecord.id,
          description: reqRecord.description || "Project Billing",
          total_billing: baseAmount,
          vatAmount,
          totalAmount
        }
      });

      await logAudit("UPDATE", "Project", req.params.id, `Billing request ${reqRecord.code} approved. Invoice Ready ${irCode} generated.`, user || role, tx);
      await logAudit("approve", "InvoiceRequest", reqRecord.id, `Billing request approved by ${role}`, user || role, tx);

      return { updatedRecord: updated, ir: newIr, idempotent: false };
    });

    res.json({ reqRecord: updatedRecord, ir, invoiceReadyRecord: ir, ...(idempotent ? { idempotent: true } : {}) });
  } catch (error) {
    console.error("Failed to approve billing:", error);
    res.status(500).json({ error: "Failed to approve billing" });
  }
});

// Amendments
router.post("/:id/amendments", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { type, description, valueChange, reason, effectiveDate } = req.body;
    const parsedChange = parseFloat(valueChange);
    if (valueChange !== undefined && isNaN(parsedChange)) {
      return res.status(400).json({ error: "valueChange must be a valid number" });
    }

    const code = await generateCode("PAMD", "ProjectAmendment");
    
    const amd = await prisma.projectAmendment.create({
      data: {
        projectId: req.params.id,
        code,
        type: type || "VARIATION_ORDER",
        description: description || "Project Amendment",
        valueChange: parsedChange || 0,
        reason,
        effectiveDate,
        status: "PENDING"
      }
    });
    
    await logAudit("create", "ProjectAmendment", amd.id, `Amendment ${code} requested for ${amd.valueChange}`, user || role);
    await logAudit("CREATE", "Project", req.params.id, `Amendment ${code} requested for ${amd.valueChange}`, user || role);
    res.status(201).json(maskEntity(amd, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to create amendment" });
  }
});

router.post("/:id/amendments/:amdId/approve", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Insufficient permissions to approve project amendments." });
  }

  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const existingAmd = await prisma.projectAmendment.findUnique({ where: { id: req.params.amdId } });
    if (!existingAmd) return res.status(404).json({ error: "Amendment not found" });

    if (existingAmd.projectId !== req.params.id) {
      return res.status(400).json({
        error: "Cross-project violation: Amendment does not belong to the specified project"
      });
    }

    // Idempotent retry if already approved
    if (existingAmd.status === "APPROVED") {
      return res.json({ ...maskEntity(existingAmd, role), idempotent: true });
    }

    if (existingAmd.status !== "PENDING") {
      return res.status(400).json({
        error: `Cannot approve amendment in status '${existingAmd.status}'. Only PENDING amendments may be approved.`
      });
    }

    // Unconditional Separation of Duties: creator cannot approve own amendment
    const firstAudit = await prisma.auditLog.findFirst({
      where: {
        OR: [
          { entity: "ProjectAmendment", entityId: existingAmd.id, action: { in: ["create", "CREATE"] } },
          { entity: "Project", entityId: req.params.id, details: { contains: existingAmd.code } }
        ]
      },
      orderBy: { createdAt: "asc" }
    });
    if (firstAudit && isSameActor(firstAudit.details, user, role)) {
      return res.status(403).json({
        error: "Separation of duties: Requester cannot approve their own Project Amendment."
      });
    }

    const approverLabel = formatAuditUser(user || role);

    const { amd, idempotent } = await withSerializableTransaction(async (tx) => {
      const claim = await tx.projectAmendment.updateMany({
        where: { id: req.params.amdId, projectId: req.params.id, status: "PENDING" },
        data: { status: "APPROVED", approvedBy: approverLabel }
      });

      if (claim.count === 0) {
        const current = await tx.projectAmendment.findUnique({ where: { id: req.params.amdId } });
        return { amd: current, idempotent: true };
      }

      const updatedAmd = await tx.projectAmendment.findUnique({ where: { id: req.params.amdId } });

      if (updatedAmd && Number(updatedAmd.valueChange) !== 0) {
        await tx.project.update({
          where: { id: req.params.id },
          data: { contractValue: { increment: Number(updatedAmd.valueChange) } }
        });
      }

      await logAudit(
        "approve",
        "ProjectAmendment",
         existingAmd.id,
        `Amendment ${existingAmd.code} approved. Value change: ${existingAmd.valueChange}`,
        user || role,
        tx
      );
      await logAudit(
        "UPDATE",
        "Project",
        req.params.id,
        `Amendment ${existingAmd.code} approved. Project value updated.`,
        user || role,
        tx
      );

      return { amd: updatedAmd, idempotent: false };
    });

    res.json({ ...maskEntity(amd, role), ...(idempotent ? { idempotent: true } : {}) });
  } catch (error) {
    res.status(500).json({ error: "Failed to approve amendment" });
  }
});

export default router;
