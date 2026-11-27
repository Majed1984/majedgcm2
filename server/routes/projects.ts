import express from "express";
import { prisma, generateCode, hasPermission, shouldMask, maskEntity, logAudit, checkTransition } from "../utils";

function maskProject(obj: any, mask: boolean) {
  if (!mask || !obj) return obj;
  const c = { ...obj };
  if (c.estimatedCost !== undefined) c.estimatedCost = null;
  if (c.actualCost !== undefined) c.actualCost = null;
  if (c.contractValue !== undefined) c.contractValue = null;
  return c;
}

async function recordProjectAudit(projectId: string, action: string, details: string, performedBy: string) {
  await logAudit(action, "Project", projectId, details, performedBy);
  try {
    const code = await generateCode("PAUD", "ProjectAudit");
    await prisma.projectAudit.create({
      data: {
        code,
        projectId,
        action,
        description: details,
        performedBy
      }
    });
  } catch (e) {
    console.error("Failed to create projectAudit record:", e);
  }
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
          contract: true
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
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  
  if (!hasPermission(role, "projects", "create")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const { title, clientId, contractId, description, startDate, targetEndDate, projectManager, priority, site, location, contractValue, estimatedCost } = req.body;
    
    if (!title) return res.status(400).json({ error: "Title is required" });

    const code = await generateCode("PRJ", "Project");
    const project = await prisma.project.create({
      data: {
        code,
        title,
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

    await recordProjectAudit(project.id, "Created", "Project created", performedBy);

    res.status(201).json(project);
  } catch (error) {
    console.error("Error creating project:", error);
    res.status(500).json({ error: "Failed to create project" });
  }
});
// Dashboard
router.get(["/dashboard", "/dashboard/stats"], async (req, res) => {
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

    const vaultDocs = await prisma.document.findMany({
      where: { entityType: "Project", entityId: req.params.id },
      orderBy: { createdAt: 'desc' }
    }).catch(() => []);

    const existingDocCodes = new Set((project.documents || []).map(d => d.code));
    const mergedDocs = [
      ...(project.documents || []),
      ...vaultDocs.filter(d => !existingDocCodes.has(d.code)).map(d => ({
        ...d,
        title: d.name,
        category: "Project Document",
        fileUrl: `/api/documents/${d.id}/download`
      }))
    ];

    const auditsWithDetails = (project.audits || []).map(a => ({
      ...a,
      details: a.description
    }));

    const maskFinancials = shouldMask(role, "projects");
    const maskedProject = maskProject({
      ...project,
      documents: mergedDocs,
      audits: auditsWithDetails
    }, maskFinancials);
    
    res.json(maskedProject);
  } catch (error) {
    console.error("Error fetching project:", error);
    res.status(500).json({ error: "Failed to fetch project" });
  }
});

router.put("/:id", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const existing = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Project not found" });

    const allowedFields = [
      "title", "status", "contractId", "clientId", "poReference",
      "projectManager", "site", "location", "description", "priority",
      "startDate", "targetEndDate", "progress", "estimatedCost",
      "actualCost", "contractValue"
    ];
    const updateData: Record<string, any> = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) {
        if (["progress", "estimatedCost", "actualCost", "contractValue"].includes(key)) {
          updateData[key] = parseFloat(req.body[key]) || 0;
        } else {
          updateData[key] = req.body[key];
        }
      }
    }

    if (updateData.status && !checkTransition("Project", existing.status, updateData.status)) {
      return res.status(400).json({ error: `Invalid project status transition from ${existing.status} to ${updateData.status}` });
    }

    const project = await prisma.project.update({
      where: { id: req.params.id },
      data: updateData
    });

    await recordProjectAudit(project.id, "Updated", "Project details updated", performedBy);
    res.json(maskEntity(project, role));
  } catch (error) {
    console.error("Error updating project:", error);
    res.status(500).json({ error: "Failed to update project" });
  }
});

router.post("/:id/approve", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Project approval requires approval authority." });
  }
  try {
    const existing = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Project not found" });
    const nextStatus = req.body.status || "ACTIVE";
    if (!checkTransition("Project", existing.status, nextStatus)) {
      return res.status(400).json({ error: `Invalid project status transition from ${existing.status} to ${nextStatus}` });
    }
    const project = await prisma.project.update({
      where: { id: req.params.id },
      data: { status: nextStatus }
    });
    await recordProjectAudit(project.id, "Approved", `Project approved and status set to ${project.status}`, performedBy);
    res.json(maskEntity(project, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to approve project" });
  }
});

// Scope
router.get(["/:id/scopes", "/:id/scope"], async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const scopes = await prisma.projectScope.findMany({
      where: { projectId: req.params.id },
      orderBy: { createdAt: 'asc' }
    });
    res.json(scopes);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch scopes" });
  }
});

router.post(["/:id/scopes", "/:id/scope"], async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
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
    await recordProjectAudit(req.params.id, "Scope Added", `Added scope item: ${title}`, performedBy);
    res.status(201).json(scope);
  } catch (error) {
    res.status(500).json({ error: "Failed to create scope" });
  }
});

// Milestones
router.post("/:id/milestones", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const { name, description, weight, estimatedValue, estimatedCost, plannedStartDate, plannedEndDate } = req.body;
    const code = await generateCode("MS", "Milestone");
    const ms = await prisma.milestone.create({
      data: {
        projectId: req.params.id,
        code,
        name,
        description,
        weight: parseFloat(weight) || 0,
        estimatedValue: parseFloat(estimatedValue) || 0,
        estimatedCost: parseFloat(estimatedCost) || 0,
        plannedStartDate,
        plannedEndDate
      }
    });
    await recordProjectAudit(req.params.id, "Milestone Created", `Created milestone ${name} (${code})`, performedBy);
    res.status(201).json(ms);
  } catch (error) {
    res.status(500).json({ error: "Failed to create milestone" });
  }
});

router.put("/:id/milestones/:msId", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const ms = await prisma.milestone.update({
      where: { id: req.params.msId },
      data: req.body
    });
    await recordProjectAudit(req.params.id, "Milestone Updated", `Updated milestone ${ms.name}`, performedBy);
    res.json(ms);
  } catch (error) {
    res.status(500).json({ error: "Failed to update milestone" });
  }
});

// Stages
router.post("/:id/milestones/:msId/stages", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const { name, description, weight, estimatedValue, plannedStartDate, plannedEndDate } = req.body;
    const code = await generateCode("STG", "Stage");
    const stg = await prisma.stage.create({
      data: {
        milestoneId: req.params.msId,
        code,
        name,
        description,
        weight: parseFloat(weight) || 0,
        estimatedValue: parseFloat(estimatedValue) || 0,
        plannedStartDate,
        plannedEndDate
      }
    });
    await recordProjectAudit(req.params.id, "Stage Created", `Created stage ${name} (${code})`, performedBy);
    res.status(201).json(stg);
  } catch (error) {
    res.status(500).json({ error: "Failed to create stage" });
  }
});

router.put("/:id/milestones/:msId/stages/:stgId", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const stg = await prisma.stage.update({
      where: { id: req.params.stgId },
      data: req.body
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
    
    await recordProjectAudit(req.params.id, "Stage Updated", `Updated stage ${stg.name} progress to ${stg.progress}%`, performedBy);
    res.json(stg);
  } catch (error) {
    res.status(500).json({ error: "Failed to update stage" });
  }
});

// Costs
router.get("/:id/costs", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const costs = await prisma.projectCost.findMany({
      where: { projectId: req.params.id },
      orderBy: { createdAt: 'desc' }
    });
    res.json(maskEntity(costs, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch costs" });
  }
});

router.post("/:id/costs", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const code = await generateCode("PCOST", "ProjectCost");
    const { category, description, quantity, unit, unitCost, stageId } = req.body;
    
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

    await recordProjectAudit(req.params.id, "Cost Logged", `Recorded cost item ${code}: ${description || "Cost item"}`, performedBy);
    res.status(201).json(cost);
  } catch (error) {
    res.status(500).json({ error: "Failed to add cost" });
  }
});

// Billing / Invoice Ready
router.get("/:id/billing", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const billing = await prisma.invoiceRequest.findMany({
      where: { projectId: req.params.id },
      orderBy: { createdAt: 'desc' }
    });
    res.json(maskEntity(billing, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch billing requests" });
  }
});

router.post("/:id/billing", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const { amount, description, milestoneId, stageId, progressPercent, requestType, type } = req.body;
    const code = await generateCode("BREQ", "BillingRequest");
    
    const reqRecord = await prisma.invoiceRequest.create({
      data: {
        code,
        projectId: req.params.id,
        amount: parseFloat(amount) || 0,
        description,
        milestoneId: milestoneId || null,
        stageId: stageId || null,
        requestType: requestType || type || "MANUAL",
        progressPercent: parseFloat(progressPercent) || 0,
        status: "PENDING"
      }
    });
    
    await recordProjectAudit(req.params.id, "Billing Requested", `Billing request ${code} created for ${amount}`, performedBy);
    res.status(201).json(reqRecord);
  } catch (error) {
    res.status(500).json({ error: "Failed to request billing" });
  }
});

router.post("/:id/billing/:reqId/approve", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied: Billing approval requires approval authority." });
  }
  try {
    const existingReq = await prisma.invoiceRequest.findUnique({ where: { id: req.params.reqId } });
    if (!existingReq || existingReq.projectId !== req.params.id) {
      return res.status(404).json({ error: "Billing request not found for this project" });
    }
    if (existingReq.status !== "PENDING") {
      return res.status(409).json({ error: `Billing request is already ${existingReq.status} and cannot be approved again.` });
    }

    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: { contract: true }
    });
    const resolvedClientId = project?.clientId || project?.contract?.clientId || null;

    const billingReq = await prisma.invoiceRequest.update({
      where: { id: req.params.reqId },
      data: { status: "APPROVED" }
    });
    const reqType = (billingReq as any).type || billingReq.requestType || "BILLING_REQUEST";
    
    // Generate Invoice Ready
    const irCode = await generateCode("IR", "InvoiceReady");
    const ir = await prisma.invoiceReadyRecord.create({
      data: {
        code: irCode,
        clientId: resolvedClientId,
        client_id: resolvedClientId,
        contractId: project?.contractId || null,
        contract_id: project?.contractId || null,
        projectId: req.params.id,
        project_id: req.params.id,
        milestoneId: billingReq.milestoneId,
        stageId: billingReq.stageId,
        amount: billingReq.amount,
        vatAmount: Number((billingReq.amount * 0.15).toFixed(2)),
        totalAmount: Number((billingReq.amount * 1.15).toFixed(2)),
        billing_amount: billingReq.amount,
        total_billing: billingReq.amount,
        sourceModule: "projects",
        source_module: "PROJECTS",
        sourceType: reqType.toLowerCase(),
        source_type: reqType,
        source_key: billingReq.id,
        description: billingReq.description || "Project Billing",
        status: "PENDING",
        createdBy: performedBy
      }
    });
    
    await recordProjectAudit(req.params.id, "Billing Approved", `Billing request ${billingReq.code} approved. Invoice Ready ${irCode} generated.`, performedBy);
    res.json({ reqRecord: billingReq, ir });
  } catch (error) {
    res.status(500).json({ error: "Failed to approve billing" });
  }
});

// Amendments
router.get("/:id/amendments", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const amendments = await prisma.projectAmendment.findMany({
      where: { projectId: req.params.id },
      orderBy: { createdAt: 'desc' }
    });
    res.json(maskEntity(amendments, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch amendments" });
  }
});

router.post("/:id/amendments", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const { type, description, valueChange, reason, effectiveDate } = req.body;
    const code = await generateCode("PAMD", "ProjectAmendment");
    
    const amd = await prisma.projectAmendment.create({
      data: {
        projectId: req.params.id,
        code,
        type,
        description,
        valueChange: parseFloat(valueChange) || 0,
        reason,
        effectiveDate,
        status: "PENDING"
      }
    });
    
    await recordProjectAudit(req.params.id, "Amendment Requested", `Amendment ${code} requested for ${valueChange}`, performedBy);
    res.status(201).json(amd);
  } catch (error) {
    res.status(500).json({ error: "Failed to create amendment" });
  }
});

router.post("/:id/amendments/:amdId/approve", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Amendment approval requires approval authority." });
  }
  try {
    const existingAmd = await prisma.projectAmendment.findUnique({ where: { id: req.params.amdId } });
    if (!existingAmd || existingAmd.projectId !== req.params.id) {
      return res.status(404).json({ error: "Amendment not found for this project" });
    }
    if (existingAmd.status !== "PENDING") {
      return res.status(409).json({ error: `Amendment is already ${existingAmd.status} and cannot be approved again.` });
    }

    const amd = await prisma.$transaction(async (tx) => {
      const updated = await tx.projectAmendment.update({
        where: { id: req.params.amdId },
        data: { status: "APPROVED", approvedBy: performedBy }
      });
      if (updated.valueChange !== 0) {
        await tx.project.update({
          where: { id: req.params.id },
          data: { contractValue: { increment: updated.valueChange } }
        });
      }
      return updated;
    });
    
    await recordProjectAudit(req.params.id, "Amendment Approved", `Amendment ${amd.code} approved. Project value updated.`, performedBy);
    res.json(amd);
  } catch (error) {
    res.status(500).json({ error: "Failed to approve amendment" });
  }
});

// Documents
router.get("/:id/documents", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const docs = await prisma.projectDocument.findMany({
      where: { projectId: req.params.id },
      orderBy: { createdAt: 'desc' }
    });
    res.json(docs);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch project documents" });
  }
});

router.post("/:id/documents", async (req, res) => {
  const role = (req as any).user?.role as string;
  const performedBy = (req as any).user?.name || (req as any).user?.email || "System";
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const { category, title, name, fileUrl, notes } = req.body;
    const code = await generateCode("PDOC", "ProjectDocument");
    const doc = await prisma.projectDocument.create({
      data: {
        code,
        projectId: req.params.id,
        category: category || "Technical Specification",
        title: title || name || "Project Document",
        fileUrl: fileUrl || `/api/documents/${code}/download`,
        notes: notes || null
      }
    });
    await recordProjectAudit(req.params.id, "Document Uploaded", `Uploaded document ${doc.title} (${code})`, performedBy);
    res.status(201).json(doc);
  } catch (error) {
    res.status(500).json({ error: "Failed to upload project document" });
  }
});



export default router;
