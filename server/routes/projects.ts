import express from "express";
import { prisma, generateCode, hasPermission, shouldMask, maskEntity, logAudit, isSameActor, formatAuditUser, withSerializableTransaction, checkTransition, getSystemSettings, roundHalala, escapeHtml } from "../utils";
import { sanitizeAuditLogsForRole } from "./audit";
import { generatePdfFromHtml } from "../lib/pdfGenerator";

function maskProject(obj: any, mask: boolean) {
  if (!mask || !obj) return obj;
  const c = { ...obj };
  if (c.estimatedCost !== undefined) c.estimatedCost = null;
  if (c.actualCost !== undefined) c.actualCost = null;
  if (c.contractValue !== undefined) c.contractValue = null;
  return c;
}

function normalizeProjectStatus(status: any): string {
  const s = String(status || "").trim().toUpperCase();
  if (s === "PLANNING") return "PLANNED";
  return s;
}

function normalizeCostCategory(category: any): string {
  const upper = String(category || "OTHER").trim().toUpperCase();
  if (["MATERIALS", "MATERIAL"].includes(upper)) return "MATERIALS";
  if (["MANPOWER", "LABOR", "LABOUR"].includes(upper)) return "MANPOWER";
  if (["EQUIPMENT", "FLEET"].includes(upper)) return "EQUIPMENT";
  if (["SUBCONTRACTOR", "SUBCONTRACT"].includes(upper)) return "SUBCONTRACTOR";
  if (["TRANSPORTATION", "TRANSPORT", "LOGISTICS"].includes(upper)) return "TRANSPORTATION";
  if (["OVERHEAD", "ADMIN"].includes(upper)) return "OVERHEAD";
  return "OTHER";
}

async function recalculateProjectCostRollups(projectId: string, affectedStageId?: string | null) {
  const [currentProject, allProjCosts, allStageLineItems, allStages] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { estimatedCost: true } }),
    prisma.projectCost.findMany({ where: { projectId } }),
    prisma.stageCostLineItem.findMany({ where: { stage: { milestone: { projectId } } } }),
    prisma.stage.findMany({ where: { milestone: { projectId } } }),
  ]);

  const stageIdsToUpdate = affectedStageId
    ? [affectedStageId]
    : Array.from(new Set([
        ...allProjCosts.map(c => c.stageId).filter(Boolean) as string[],
        ...allStageLineItems.map(li => li.stageId),
      ]));

  const stageActualMap = new Map<string, number>();

  for (const stg of allStages) {
    stageActualMap.set(stg.id, Number(stg.actualCost || 0));
  }

  for (const stgId of stageIdsToUpdate) {
    const stgCosts = allProjCosts.filter(c => c.stageId === stgId);
    const stgLineItems = allStageLineItems.filter(li => li.stageId === stgId);
    const actBuckets: Record<string, number> = {
      MATERIALS: 0, MANPOWER: 0, EQUIPMENT: 0, SUBCONTRACTOR: 0, TRANSPORTATION: 0, OVERHEAD: 0, OTHER: 0,
    };
    const estBuckets: Record<string, number> = {
      MATERIALS: 0, MANPOWER: 0, EQUIPMENT: 0, SUBCONTRACTOR: 0, TRANSPORTATION: 0, OVERHEAD: 0, OTHER: 0,
    };

    for (const c of stgCosts) {
      const cat = normalizeCostCategory(c.category);
      actBuckets[cat] = roundHalala(actBuckets[cat] + Number(c.actualCost || 0));
      estBuckets[cat] = roundHalala(estBuckets[cat] + Number(c.estimatedCost || 0));
    }
    for (const li of stgLineItems) {
      const cat = normalizeCostCategory(li.category);
      const amt = roundHalala((Number(li.quantity) || 0) * (Number(li.unitPrice) || 0));
      if (li.isActual) actBuckets[cat] = roundHalala(actBuckets[cat] + amt);
      else estBuckets[cat] = roundHalala(estBuckets[cat] + amt);
    }

    const totalStageAct = roundHalala(Object.values(actBuckets).reduce((a, b) => a + b, 0));
    stageActualMap.set(stgId, totalStageAct);

    await prisma.stage.update({
      where: { id: stgId },
      data: {
        actMaterials: actBuckets.MATERIALS,
        actManpower: actBuckets.MANPOWER,
        actEquipment: actBuckets.EQUIPMENT,
        actSubcontractor: actBuckets.SUBCONTRACTOR,
        actTransportation: actBuckets.TRANSPORTATION,
        actOverhead: actBuckets.OVERHEAD,
        actOtherCosts: actBuckets.OTHER,
        ...(Object.values(estBuckets).some(v => v > 0) ? {
          estMaterials: estBuckets.MATERIALS,
          estManpower: estBuckets.MANPOWER,
          estEquipment: estBuckets.EQUIPMENT,
          estSubcontractor: estBuckets.SUBCONTRACTOR,
          estTransportation: estBuckets.TRANSPORTATION,
          estOverhead: estBuckets.OVERHEAD,
          estOtherCosts: estBuckets.OTHER,
        } : {}),
        actualCost: totalStageAct,
      },
    }).catch(() => {});
  }

  // Update Milestone actualCost from child stages
  const milestoneIds = Array.from(new Set(allStages.map(s => s.milestoneId)));
  for (const msId of milestoneIds) {
    const msStages = allStages.filter(s => s.milestoneId === msId);
    const msAct = roundHalala(msStages.reduce((s, stg) => s + (stageActualMap.get(stg.id) || 0), 0));
    await prisma.milestone.update({ where: { id: msId }, data: { actualCost: msAct } }).catch(() => {});
  }

  const liEst = allStageLineItems
    .filter(li => !li.isActual)
    .reduce((sum, li) => sum + ((li.quantity || 0) * (li.unitPrice || 0)), 0);
  const liAct = allStageLineItems
    .filter(li => li.isActual)
    .reduce((sum, li) => sum + ((li.quantity || 0) * (li.unitPrice || 0)), 0);
  const totalProjectEstimatedCost = roundHalala(allProjCosts.reduce((sum, c) => sum + (c.estimatedCost || 0), 0) + liEst);
  const totalProjectActualCost = roundHalala(allProjCosts.reduce((sum, c) => sum + (c.actualCost || 0), 0) + liAct);

  // Preserve initial project baseline estimatedCost if no itemized budget rows exist yet
  const shouldUpdateEst = totalProjectEstimatedCost > 0 || !Number(currentProject?.estimatedCost || 0);
  await prisma.project.update({
    where: { id: projectId },
    data: {
      actualCost: totalProjectActualCost,
      ...(shouldUpdateEst ? { estimatedCost: totalProjectEstimatedCost } : {}),
    },
  });

  return { totalProjectEstimatedCost, totalProjectActualCost };
}

const router = express.Router();

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const pageSize = Math.min(500, Math.max(1, parseInt(req.query.pageSize as string) || 25));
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
    const maskedItems = items.map(p => maskEntity(maskProject(p, maskFinancials), role));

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
    const {
      title,
      clientId,
      contractId,
      poReference,
      description,
      startDate,
      targetEndDate,
      projectManager,
      priority,
      site,
      location,
      contractValue,
      estimatedCost
    } = req.body;
    
    if (!title) return res.status(400).json({ error: "Title is required" });

    let resolvedClientId = clientId || null;
    if (contractId) {
      const linkedContract = await prisma.contract.findUnique({ where: { id: contractId } });
      if (!linkedContract) {
        return res.status(404).json({ error: "Referenced contract not found" });
      }
      if (resolvedClientId && linkedContract.clientId && linkedContract.clientId !== resolvedClientId) {
        return res.status(400).json({ error: "Project clientId does not match the linked contract's client." });
      }
      resolvedClientId = resolvedClientId || linkedContract.clientId || null;
    }

    const allowedInitStatuses = ["DRAFT", "PLANNED", "NOT_STARTED", "ACTIVE"];
    const initStatus = normalizeProjectStatus(req.body.status || "PLANNED");
    if (!allowedInitStatuses.includes(initStatus)) {
      return res.status(400).json({ error: `Invalid initial project status '${req.body.status}'.` });
    }

    const parsedContractValue = contractValue !== undefined && contractValue !== "" && contractValue !== null ? parseFloat(contractValue) : 0;
    const parsedEstimatedCost = estimatedCost !== undefined && estimatedCost !== "" && estimatedCost !== null ? parseFloat(estimatedCost) : 0;
    if (isNaN(parsedContractValue) || parsedContractValue < 0 || isNaN(parsedEstimatedCost) || parsedEstimatedCost < 0) {
      return res.status(400).json({ error: "Project contractValue and estimatedCost cannot be negative." });
    }

    const code = req.body.code || await generateCode("PRJ", "Project");
    const project = await prisma.project.create({
      data: {
        code,
        title,
        status: initStatus,
        clientId: resolvedClientId,
        contractId: contractId || null,
        poReference: poReference || null,
        description,
        startDate,
        targetEndDate,
        projectManager,
        priority: priority || "NORMAL",
        site,
        location,
        contractValue: parsedContractValue,
        estimatedCost: parsedEstimatedCost,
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
      prisma.project.count({ where: { status: { in: ["ACTIVE", "IN_PROGRESS"] } } }),
      prisma.project.count({ where: { status: { in: ["NOT_STARTED", "PLANNED", "DRAFT"] } } }),
      prisma.project.count({ where: { status: "ON_HOLD" } }),
      prisma.project.count({ where: { status: "CLOSING" } }),
      prisma.project.count({ where: { status: "COMPLETED" } }),
    ]);
    
    const projects = await prisma.project.findMany({
      select: {
        status: true,
        contractValue: true,
        estimatedCost: true,
        actualCost: true,
        progress: true,
        invoiceRequests: { select: { status: true, amount: true } }
      }
    });

    let overallContractValue = 0;
    let totalEstimatedCost = 0;
    let totalActualCost = 0;
    let totalProgressSum = 0;
    let totalInvoiced = 0;
    let totalApprovedClaims = 0;
    let atRiskProjects = 0;

    projects.forEach(p => {
      const cv = Number(p.contractValue || 0);
      const est = Number(p.estimatedCost || 0);
      const act = Number(p.actualCost || 0);
      overallContractValue += cv;
      totalEstimatedCost += est;
      totalActualCost += act;
      totalProgressSum += (p.progress || 0);
      if (p.status === "ON_HOLD" || (est > 0 && act > est)) {
        atRiskProjects++;
      }
      p.invoiceRequests.forEach(ir => {
        if (ir.status === "INVOICED") {
          totalInvoiced += (ir.amount || 0);
        } else if (ir.status === "APPROVED") {
          totalApprovedClaims += (ir.amount || 0);
        }
      });
    });

    const averageProgress = projects.length > 0 ? roundHalala(totalProgressSum / projects.length) : 0;
    const grossMargin = roundHalala(overallContractValue - totalActualCost);
    const maskFinancials = shouldMask(role, "projects");

    res.json({
      totalProjects: total,
      activeProjects: active,
      projectsNotStarted: notStarted,
      projectsOnHold: onHold,
      projectsClosing: closing,
      completedProjects: completed,
      atRiskProjects,

      overallContractValue: maskFinancials ? null : roundHalala(overallContractValue),
      totalEstimatedCost: maskFinancials ? null : roundHalala(totalEstimatedCost),
      totalActualCost: maskFinancials ? null : roundHalala(totalActualCost),
      grossMargin: maskFinancials ? null : grossMargin,
      totalApprovedClaims: maskFinancials ? null : roundHalala(totalApprovedClaims),
      totalInvoiced: maskFinancials ? null : roundHalala(totalInvoiced),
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
        contract: {
          include: { scopeRoutes: true }
        },
        milestones: {
          include: {
            stages: {
              include: {
                costs: true
              },
              orderBy: { createdAt: 'asc' }
            }
          },
          orderBy: { createdAt: 'asc' }
        },
        scopes: { orderBy: { createdAt: 'asc' } },
        costs: { orderBy: { createdAt: 'desc' } },
        amendments: { orderBy: { createdAt: 'desc' } },
        documents: { orderBy: { createdAt: 'desc' } },
        invoiceRequests: {
          include: {
            invoices: true
          },
          orderBy: { createdAt: 'desc' }
        },
        audits: {
          orderBy: { createdAt: 'desc' }
        },
        equipmentAssignments: {
          include: { equipment: true },
          orderBy: { createdAt: 'desc' }
        },
        siteMaterialRequisitions: {
          include: { items: true },
          orderBy: { createdAt: 'desc' }
        },
        ManpowerRequirement: {
          include: {
            lines: true,
            deployment_groups: {
              include: {
                workers: {
                  where: { status: "ACTIVE" },
                  include: { worker: { select: { id: true, code: true, full_name: true, trade: true, status: true } } }
                }
              }
            }
          },
          orderBy: { created_at: "desc" }
        }
      }
    });

    if (!project) return res.status(404).json({ error: "Project not found" });

    // Enrich invoiceRequests with milestone/stage labels (no schema migration required)
    const milestoneMap = new Map<string, { id: string; code: string; name: string }>();
    const stageMap = new Map<string, { id: string; code: string; name: string }>();
    for (const m of project.milestones || []) {
      milestoneMap.set(m.id, { id: m.id, code: m.code, name: m.name });
      for (const s of m.stages || []) {
        stageMap.set(s.id, { id: s.id, code: s.code, name: s.name });
      }
    }
    const enrichedInvoiceRequests = (project.invoiceRequests || []).map((ir) => ({
      ...ir,
      milestone: ir.milestoneId ? milestoneMap.get(ir.milestoneId) || null : null,
      stage: ir.stageId ? stageMap.get(ir.stageId) || null : null,
    }));

    // Merge real AuditLog rows for this project & its children with ProjectAudit rows
    const childEntityIds = [
      project.id,
      ...(project.milestones || []).map(m => m.id),
      ...(project.milestones || []).flatMap(m => (m.stages || []).map(s => s.id)),
      ...(project.costs || []).map(c => c.id),
      ...(project.invoiceRequests || []).map(r => r.id),
      ...(project.amendments || []).map(a => a.id),
    ];

    const [systemAuditLogs, linkedDocuments, billingLedger] = await Promise.all([
      prisma.auditLog.findMany({
        where: { entityId: { in: childEntityIds } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.document.findMany({
        where: { entityType: "Project", entityId: project.id },
        orderBy: { createdAt: "desc" },
      }),
      project.contractId
        ? prisma.contractBillingLedger.findMany({
            where: { contractId: project.contractId },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve([]),
    ]);

    const sanitizedProjectAudits = sanitizeAuditLogsForRole(
      (project.audits || []).map((a: any) => ({ ...a, entity: "Project", details: a.description })),
      role
    ).map((a: any) => ({
      ...a,
      description: a.details,
    }));
    const sanitizedSystemAudits = sanitizeAuditLogsForRole(systemAuditLogs, role);

    const mergedAudits = [
      ...sanitizedProjectAudits,
      ...sanitizedSystemAudits.map((log: any) => {
        const actorMatch = String(log.details || "").match(/^\[(?:User:\s*)?([^\]]+)\]/);
        return {
          id: log.id,
          code: log.code || `${log.entity.toUpperCase()}-${log.id.slice(0, 6)}`,
          projectId: project.id,
          action: `${log.entity}: ${log.action}`,
          description: log.details,
          performedBy: actorMatch ? actorMatch[1] : "System User",
          createdAt: log.createdAt,
        };
      }),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    // Merge canonical Document rows (with real Document.id for scoped downloads) + legacy ProjectDocument rows
    const docByTitle = new Map<string, any>();
    for (const d of linkedDocuments) {
      docByTitle.set(String(d.name || "").toLowerCase(), d);
    }
    const pdByTitle = new Map<string, any>();
    for (const pd of project.documents || []) {
      pdByTitle.set(String(pd.title || "").toLowerCase(), pd);
    }
    const mergedDocuments: any[] = linkedDocuments.map((d) => {
      const mirrored = pdByTitle.get(String(d.name || "").toLowerCase());
      return {
        id: d.id,
        documentId: d.id,
        code: d.code || `DOC-${d.id.slice(0, 6).toUpperCase()}`,
        projectId: project.id,
        category: mirrored?.category || "Project Document",
        title: d.name,
        name: d.name,
        fileType: d.fileType,
        fileUrl: `/api/documents/${d.id}/download`,
        notes: mirrored?.notes || d.fileType || "",
        createdAt: d.createdAt,
      };
    });
    for (const pd of project.documents || []) {
      const matched = docByTitle.get(String(pd.title || "").toLowerCase());
      if (!matched) {
        mergedDocuments.push({
          ...pd,
          documentId: null,
        });
      }
    }

    const enrichedProject = {
      ...project,
      invoiceRequests: enrichedInvoiceRequests,
      audits: mergedAudits,
      documents: mergedDocuments,
      contractBillingLedger: billingLedger,
    };

    const maskFinancials = shouldMask(role, "projects");
    const maskedProject = maskEntity(maskProject(enrichedProject, maskFinancials), role);
    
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
    const existing = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Project not found" });

    if (req.body.status) {
      const normalizedStatus = normalizeProjectStatus(req.body.status);
      req.body.status = normalizedStatus;
      if (normalizedStatus !== existing.status) {
        if (!checkTransition("Project", existing.status, normalizedStatus)) {
          return res.status(400).json({
            error: `Invalid project status transition from '${existing.status}' to '${normalizedStatus}'.`
          });
        }
      }
    }

    const maskFinancials = shouldMask(role, "projects");
    const allowedFields = [
      "title", "description", "status", "startDate", "targetEndDate", "actualEndDate",
      "projectManager", "priority", "site", "location", "poReference", "notes"
    ];
    const updateData: any = {};
    for (const key of allowedFields) {
      if (key in req.body && req.body[key] !== undefined) {
        updateData[key] = req.body[key];
      }
    }

    // Only non-masked financial roles may update estimatedCost; contractValue changes on ACTIVE projects require an approved amendment
    if (!maskFinancials) {
      if (req.body.estimatedCost !== undefined && req.body.estimatedCost !== null && req.body.estimatedCost !== "" && req.body.estimatedCost !== "Restricted") {
        const parsedEst = parseFloat(req.body.estimatedCost);
        if (isNaN(parsedEst) || parsedEst < 0) {
          return res.status(400).json({ error: "Project estimatedCost cannot be negative." });
        }
        updateData.estimatedCost = parsedEst;
      }
      if (req.body.contractValue !== undefined && req.body.contractValue !== null && req.body.contractValue !== "" && req.body.contractValue !== "Restricted") {
        const parsedCv = parseFloat(req.body.contractValue);
        if (isNaN(parsedCv) || parsedCv < 0) {
          return res.status(400).json({ error: "Project contractValue cannot be negative." });
        }
        if (
          ["ACTIVE", "IN_PROGRESS", "CLOSING", "COMPLETED"].includes(existing.status) &&
          Math.abs(parsedCv - Number(existing.contractValue || 0)) > 0.01
        ) {
          return res.status(400).json({
            error: "Cannot directly modify contractValue on an active project. Submit and approve a Project Amendment instead.",
            code: "PROJECT_VALUE_AMENDMENT_REQUIRED"
          });
        }
        updateData.contractValue = parsedCv;
      }
    }

    const project = await prisma.project.update({
      where: { id: req.params.id },
      data: updateData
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

router.put("/:id/scopes/:scopeId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const existing = await prisma.projectScope.findUnique({ where: { id: req.params.scopeId } });
    if (!existing || existing.projectId !== req.params.id) {
      return res.status(404).json({ error: "Scope item not found on this project" });
    }
    const { title, description, quantity, unit, contractValue, notes } = req.body;
    const updated = await prisma.projectScope.update({
      where: { id: req.params.scopeId },
      data: {
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(quantity !== undefined ? { quantity: parseFloat(quantity) || 1 } : {}),
        ...(unit !== undefined ? { unit } : {}),
        ...(contractValue !== undefined ? { contractValue: parseFloat(contractValue) || 0 } : {}),
        ...(notes !== undefined ? { notes } : {}),
      }
    });
    await logAudit("UPDATE", "ProjectScope", updated.id, `Updated scope item '${updated.title}'`, user || role);
    res.json(maskEntity(updated, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to update scope item" });
  }
});

router.delete("/:id/scopes/:scopeId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const existing = await prisma.projectScope.findUnique({ where: { id: req.params.scopeId } });
    if (!existing || existing.projectId !== req.params.id) {
      return res.status(404).json({ error: "Scope item not found on this project" });
    }
    await prisma.projectScope.delete({ where: { id: req.params.scopeId } });
    await logAudit("DELETE", "ProjectScope", existing.id, `Deleted scope item '${existing.title}'`, user || role);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Failed to delete scope item" });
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
    const newWeight = weight !== undefined && weight !== "" && weight !== null ? parseFloat(weight) : 0;
    const parsedEstVal = estimatedValue !== undefined && estimatedValue !== "" && estimatedValue !== null ? parseFloat(estimatedValue) : 0;
    const parsedEstCost = estimatedCost !== undefined && estimatedCost !== "" && estimatedCost !== null ? parseFloat(estimatedCost) : 0;
    if (isNaN(newWeight) || newWeight < 0 || currentTotalWeight + newWeight > 100) {
      return res.status(400).json({ error: `Validation Blocked: Milestone weight must be non-negative and total (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per project.` });
    }
    if (isNaN(parsedEstVal) || parsedEstVal < 0 || isNaN(parsedEstCost) || parsedEstCost < 0) {
      return res.status(400).json({ error: "Milestone estimatedValue and estimatedCost cannot be negative." });
    }

    const code = await generateCode("MS", "Milestone");
    const ms = await prisma.milestone.create({
      data: {
        projectId: req.params.id,
        code,
        name: name || "New Milestone",
        description,
        weight: newWeight,
        estimatedValue: parsedEstVal,
        estimatedCost: parsedEstCost,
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
      const parsedWeight = parseFloat(req.body.weight);
      if (Number.isNaN(parsedWeight) || parsedWeight < 0 || parsedWeight > 100) {
        return res.status(400).json({ error: "Milestone weight must be between 0 and 100." });
      }
      const otherMs = await prisma.milestone.findMany({
        where: { projectId: req.params.id, NOT: { id: req.params.msId } }
      });
      const totalWeight = otherMs.reduce((sum, m) => sum + (m.weight || 0), 0) + parsedWeight;
      if (totalWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of milestone weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per project.` });
      }
    }

    if (req.body.progress !== undefined) {
      const parsedProgress = parseFloat(req.body.progress);
      if (Number.isNaN(parsedProgress) || parsedProgress < 0 || parsedProgress > 100) {
        return res.status(400).json({ error: "Milestone progress must be between 0 and 100." });
      }
    }

    const canApprove = hasPermission(role, "projects", "approve");
    const allowedMsFields = new Set([
      "name",
      "description",
      "estimatedValue",
      "estimatedCost",
      "weight",
      "billingMethod",
      "plannedStartDate",
      "plannedEndDate",
      "actualStartDate",
      "actualEndDate",
      "progress",
      "status",
    ]);
    const approverOnlyMsFields = new Set(["approvedProgress", "approvalStatus"]);
    const updateData: Record<string, any> = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (allowedMsFields.has(k) || (canApprove && approverOnlyMsFields.has(k))) {
        if (["weight", "progress", "approvedProgress", "estimatedValue", "estimatedCost"].includes(k)) {
          const n = parseFloat(v as any);
          if (Number.isNaN(n) || n < 0) {
            return res.status(400).json({ error: `Milestone ${k} must be a non-negative number.` });
          }
          updateData[k] = n;
        } else {
          updateData[k] = v;
        }
      }
    }
    if (!canApprove && updateData.status === "APPROVED") {
      delete updateData.status;
    }

    const ms = await prisma.milestone.update({
      where: { id: req.params.msId },
      data: updateData
    });

    // Roll up parent project progress whenever milestone progress or weight changes
    const allMilestones = await prisma.milestone.findMany({ where: { projectId: req.params.id } });
    let projProgress = 0;
    allMilestones.forEach(m => {
      projProgress += (m.progress || 0) * (m.weight || 0) / 100;
    });
    await prisma.project.update({
      where: { id: req.params.id },
      data: { progress: Math.min(100, Math.max(0, Math.round(projProgress * 100) / 100)) }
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
    const newWeight = weight !== undefined && weight !== "" && weight !== null ? parseFloat(weight) : 0;
    const parsedEstVal = estimatedValue !== undefined && estimatedValue !== "" && estimatedValue !== null ? parseFloat(estimatedValue) : 0;
    if (isNaN(newWeight) || newWeight < 0 || currentTotalWeight + newWeight > 100) {
      return res.status(400).json({ error: `Validation Blocked: Stage weight must be non-negative and total (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per milestone.` });
    }
    if (isNaN(parsedEstVal) || parsedEstVal < 0) {
      return res.status(400).json({ error: "Stage estimatedValue cannot be negative." });
    }

    const code = await generateCode("STG", "Stage");
    const stg = await prisma.stage.create({
      data: {
        milestoneId: req.params.msId,
        code,
        name: name || "New Stage",
        description,
        weight: newWeight,
        estimatedValue: parsedEstVal,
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
      const parsedWeight = parseFloat(req.body.weight);
      if (Number.isNaN(parsedWeight) || parsedWeight < 0 || parsedWeight > 100) {
        return res.status(400).json({ error: "Stage weight must be between 0 and 100." });
      }
      const otherStages = await prisma.stage.findMany({
        where: { milestoneId: req.params.msId, NOT: { id: req.params.stgId } }
      });
      const totalWeight = otherStages.reduce((sum, s) => sum + (s.weight || 0), 0) + parsedWeight;
      if (totalWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of stage weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per milestone.` });
      }
    }

    if (req.body.progress !== undefined) {
      const parsedProgress = parseFloat(req.body.progress);
      if (Number.isNaN(parsedProgress) || parsedProgress < 0 || parsedProgress > 100) {
        return res.status(400).json({ error: "Stage progress must be between 0 and 100." });
      }
    }

    const canApprove = hasPermission(role, "projects", "approve");
    const allowedStageFields = new Set([
      "name",
      "description",
      "estimatedValue",
      "progress",
      "weight",
      "status",
      "approvalRequirement",
      "plannedStartDate",
      "plannedEndDate",
      "actualStartDate",
      "actualEndDate",
      "estMaterials",
      "estManpower",
      "estEquipment",
      "estSubcontractor",
      "estTransportation",
      "estOverhead",
      "estOtherCosts",
    ]);
    const approverOnlyStageFields = new Set(["approvedProgress", "billingEligibility"]);
    const numericStageFields = new Set([
      "estimatedValue",
      "progress",
      "weight",
      "approvedProgress",
      "estMaterials",
      "estManpower",
      "estEquipment",
      "estSubcontractor",
      "estTransportation",
      "estOverhead",
      "estOtherCosts",
    ]);

    const updateData: Record<string, any> = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (allowedStageFields.has(k) || (canApprove && approverOnlyStageFields.has(k))) {
        if (numericStageFields.has(k)) {
          const n = parseFloat(v as any);
          if (Number.isNaN(n) || n < 0) {
            return res.status(400).json({ error: `Stage ${k} must be a non-negative number.` });
          }
          updateData[k] = n;
        } else {
          updateData[k] = v;
        }
      }
    }
    if (!canApprove && updateData.status === "APPROVED") {
      delete updateData.status;
    }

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
    const qty = quantity !== undefined && quantity !== "" && quantity !== null ? parseFloat(quantity) : 1;
    const uCost = unitCost !== undefined && unitCost !== "" && unitCost !== null ? parseFloat(unitCost) : 0;
    if (isNaN(qty) || qty < 0 || isNaN(uCost) || uCost < 0) {
      return res.status(400).json({ error: "Cost quantity and unitCost cannot be negative." });
    }
    const estCost = qty * uCost;

    const isActual = Boolean(req.body.isActual) || (parseFloat(req.body.actualCost) > 0 && parseFloat(req.body.estimatedCost) === 0);
    const finalEstimatedCost = req.body.estimatedCost !== undefined ? parseFloat(req.body.estimatedCost) : (isActual ? 0 : estCost);
    const finalActualCost = req.body.actualCost !== undefined ? parseFloat(req.body.actualCost) : (isActual ? estCost : 0);
    if (isNaN(finalEstimatedCost) || finalEstimatedCost < 0 || isNaN(finalActualCost) || finalActualCost < 0) {
      return res.status(400).json({ error: "ProjectCost estimatedCost and actualCost cannot be negative." });
    }
    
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
        actualCost: finalActualCost,
        supplier: req.body.supplier || null,
        reference: req.body.reference || null,
        sourceModule: req.body.sourceModule || "MANUAL",
        sourceKey: req.body.sourceKey || null,
        notes: req.body.notes || null
      }
    });

    await recalculateProjectCostRollups(req.params.id, stageId || null);

    await logAudit("create", "ProjectCost", cost.id, `Added cost ${cost.code} to project ${req.params.id}`, user || role);
    res.status(201).json(maskEntity(cost, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to add cost" });
  }
});

router.delete("/:id/costs/:costId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const existing = await prisma.projectCost.findUnique({ where: { id: req.params.costId } });
    if (!existing || existing.projectId !== req.params.id) {
      return res.status(404).json({ error: "Cost entry not found on this project" });
    }
    if (existing.sourceModule && existing.sourceModule !== "MANUAL") {
      return res.status(400).json({ error: `Cannot delete system-posted cost from module '${existing.sourceModule}'. Reverse it in the originating module.` });
    }
    await prisma.projectCost.delete({ where: { id: req.params.costId } });
    await recalculateProjectCostRollups(req.params.id, existing.stageId || null);
    await logAudit("DELETE", "ProjectCost", existing.id, `Deleted manual cost ${existing.code}`, user || role);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Failed to delete cost entry" });
  }
});

// Billing / Invoice Ready
router.post("/:id/billing", async (req, res) => {
  const user = (req as any).user;
  const role = (user?.role as string) || "Viewer";

  if (!hasPermission(role, "projects", "edit") && !hasPermission(role, "finance", "create")) {
    return res.status(403).json({ error: "Access denied. Insufficient permissions to create billing request." });
  }

  try {
    const {
      amount,
      description,
      milestoneId,
      stageId,
      progressPercent,
      requestType,
      quantity,
      cumulativeWorkVal,
      previousWorkVal,
      currentWorkVal,
      retentionRate,
      retentionDeducted,
      advanceDeducted,
      netPayable
    } = req.body;
    const parsedAmount = roundHalala(parseFloat(amount));
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: "Amount must be a valid positive number" });
    }

    const parsedProgress = progressPercent !== undefined ? parseFloat(progressPercent) : 0;
    if (isNaN(parsedProgress) || parsedProgress < 0 || parsedProgress > 100) {
      return res.status(400).json({ error: "Progress percent must be between 0 and 100" });
    }

    const reqRecord = await withSerializableTransaction(async (tx: any) => {
      const project = await tx.project.findUnique({
        where: { id: req.params.id },
        include: { milestones: true }
      });
      if (!project) {
        const err: any = new Error("Project not found");
        err.httpStatus = 404;
        throw err;
      }

      // Serialize concurrent billing claims on this project
      await tx.project.update({
        where: { id: req.params.id },
        data: { updatedAt: new Date() }
      });

      if (milestoneId) {
        const ms = await tx.milestone.findFirst({ where: { id: milestoneId, projectId: req.params.id } });
        if (!ms) {
          const err: any = new Error("Milestone does not belong to the specified project");
          err.httpStatus = 400;
          throw err;
        }
      }

      if (stageId) {
        const stage = await tx.stage.findFirst({
          where: { id: stageId, milestone: { projectId: req.params.id } }
        });
        if (!stage) {
          const err: any = new Error("Stage does not belong to the specified project");
          err.httpStatus = 400;
          throw err;
        }
      }

      const activeRequests = await tx.invoiceRequest.findMany({
        where: {
          projectId: req.params.id,
          status: { notIn: ["REJECTED", "CANCELLED"] }
        },
        select: { amount: true }
      });
      const existingTotal = roundHalala(
        activeRequests.reduce((sum: number, r: any) => sum + Number(r.amount || 0), 0)
      );
      const contractCeiling = roundHalala(Number(project.contractValue || 0));
      if (contractCeiling > 0 && roundHalala(existingTotal + parsedAmount) > contractCeiling + 0.01) {
        const err: any = new Error(
          `Billing request (SAR ${parsedAmount.toLocaleString()}) would push total billed/pending (SAR ${roundHalala(existingTotal + parsedAmount).toLocaleString()}) above active Contract Value (SAR ${contractCeiling.toLocaleString()}).`
        );
        err.httpStatus = 400;
        err.code = "IPC_EXCEEDS_CONTRACT_VALUE";
        throw err;
      }

      const code = req.body.code || (await generateCode("BREQ", "BillingRequest", undefined, tx));

      const created = await tx.invoiceRequest.create({
        data: {
          code,
          projectId: req.params.id,
          amount: parsedAmount,
          description: description || "Project Billing Request",
          milestoneId: milestoneId || null,
          stageId: stageId || null,
          progressPercent: parsedProgress,
          requestType: requestType || "PROGRESS",
          ...(quantity !== undefined ? { quantity: parseFloat(quantity) } : {}),
          ...(cumulativeWorkVal !== undefined ? { cumulativeWorkVal: parseFloat(cumulativeWorkVal) } : {}),
          ...(previousWorkVal !== undefined ? { previousWorkVal: parseFloat(previousWorkVal) } : {}),
          ...(currentWorkVal !== undefined ? { currentWorkVal: parseFloat(currentWorkVal) } : {}),
          ...(retentionRate !== undefined ? { retentionRate: parseFloat(retentionRate) } : {}),
          ...(retentionDeducted !== undefined ? { retentionDeducted: parseFloat(retentionDeducted) } : {}),
          ...(advanceDeducted !== undefined ? { advanceDeducted: parseFloat(advanceDeducted) } : {}),
          ...(netPayable !== undefined ? { netPayable: parseFloat(netPayable) } : {}),
          status: "PENDING"
        }
      });

      await logAudit("create", "InvoiceRequest", created.id, `Billing request ${code} created for ${parsedAmount}`, user || role, tx);
      await logAudit("CREATE", "Project", req.params.id, `Billing request ${code} created for ${parsedAmount}`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(reqRecord, role));
  } catch (error: any) {
    if (error?.httpStatus) {
      return res.status(error.httpStatus).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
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
      select: {
        id: true,
        client: { select: { id: true } },
        contract: { select: { id: true, client: { select: { id: true } } } }
      }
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
      return res.json(maskEntity({ reqRecord, ir: existingIr, invoiceReadyRecord: existingIr, idempotent: true }, role));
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

    const settings = await getSystemSettings();
    const configuredVatRate = Number(settings.vatRate ?? 0.15);
    const baseAmount = roundHalala(Number(reqRecord.amount) || 0);
    const vatAmount = roundHalala(baseAmount * configuredVatRate);
    const totalAmount = roundHalala(baseAmount + vatAmount);
    const resolvedClientId = project.client?.id || project.contract?.client?.id || null;
    const resolvedContractId = project.contract?.id || null;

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

      const existingReady = await tx.invoiceReadyRecord.findFirst({
        where: { OR: [{ source_key: reqRecord.id }, { source_key: reqRecord.code }] }
      });

      let newIr = existingReady;
      if (existingReady) {
        if (existingReady.status === "CANCELLED" || existingReady.status === "REJECTED") {
          newIr = await tx.invoiceReadyRecord.update({
            where: { id: existingReady.id },
            data: { status: "READY" }
          });
        }
      } else {
        let irCode = "";
        for (let attempt = 0; attempt < 5; attempt++) {
          const candidate = await generateCode("IR", "InvoiceReady", undefined, tx);
          const exists = await tx.invoiceReadyRecord.findUnique({ where: { code: candidate }, select: { id: true } });
          if (!exists) {
            irCode = candidate;
            break;
          }
        }
        if (!irCode) {
          irCode = `IR-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        }

        newIr = await tx.invoiceReadyRecord.create({
          data: {
            code: irCode,
            project_id: req.params.id,
            projectId: req.params.id,
            milestoneId: reqRecord.milestoneId || null,
            stageId: reqRecord.stageId || null,
            client_id: resolvedClientId,
            clientId: resolvedClientId,
            contract_id: resolvedContractId,
            contractId: resolvedContractId,
            billing_amount: baseAmount,
            total_billable_amount: baseAmount,
            amount: baseAmount,
            status: "READY",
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
      }

      if (reqRecord.milestoneId) {
        await tx.milestone.updateMany({
          where: { id: reqRecord.milestoneId },
          data: { invoiceStatus: "INVOICE_READY" }
        });
      }
      if (reqRecord.stageId) {
        await tx.stage.updateMany({
          where: { id: reqRecord.stageId },
          data: { invoiceRequestStatus: "APPROVED" }
        });
      }

      await logAudit("UPDATE", "Project", req.params.id, `Billing request ${reqRecord.code} approved. Invoice Ready ${newIr.code} generated.`, user || role, tx);
      await logAudit("approve", "InvoiceRequest", reqRecord.id, `Billing request approved by ${role}`, user || role, tx);

      return { updatedRecord: updated, ir: newIr, idempotent: false };
    });

    res.json(maskEntity({ reqRecord: updatedRecord, ir, invoiceReadyRecord: ir, ...(idempotent ? { idempotent: true } : {}) }, role));
  } catch (error) {
    console.error("Failed to approve billing:", error);
    res.status(500).json({ error: "Failed to approve billing" });
  }
});

// FIDIC Red Book Cumulative Interim Payment Certificate (IPC) Engine
router.post("/:id/ipc", async (req, res) => {
  const user = (req as any).user;
  const role = (user?.role as string) || "Viewer";
  if (!hasPermission(role, "projects", "edit") && !hasPermission(role, "finance", "create")) {
    return res.status(403).json({ error: "Access denied. Insufficient permissions to submit an IPC progress claim." });
  }
  try {
    const {
      cumulativeWorkVal,
      retentionRate = 10,
      advanceDeducted = 0,
      milestoneId,
      stageId,
      progressPercent,
      description
    } = req.body;

    const cumVal = roundHalala(parseFloat(cumulativeWorkVal));
    if (isNaN(cumVal) || cumVal <= 0) {
      return res.status(400).json({ error: "cumulativeWorkVal must be a valid positive number." });
    }
    const retRate = Math.min(100, Math.max(0, parseFloat(String(retentionRate)) || 0));
    const advDed = Math.max(0, roundHalala(parseFloat(String(advanceDeducted)) || 0));

    const reqRecord = await withSerializableTransaction(async (tx: any) => {
      const project = await tx.project.findUnique({
        where: { id: req.params.id },
        include: {
          invoiceRequests: {
            where: { status: { notIn: ["REJECTED", "CANCELLED"] } },
            orderBy: { createdAt: "desc" }
          }
        }
      });
      if (!project) {
        const err: any = new Error("Project not found");
        err.httpStatus = 404;
        throw err;
      }

      // Serialize concurrent IPC claims on this project
      await tx.project.update({
        where: { id: req.params.id },
        data: { updatedAt: new Date() }
      });

      const activeRequests = await tx.invoiceRequest.findMany({
        where: {
          projectId: req.params.id,
          status: { notIn: ["REJECTED", "CANCELLED"] }
        },
        orderBy: { createdAt: "desc" }
      });

      // Calculate authoritative previous cumulative certified/claimed work (non-rejected/non-cancelled IPCs)
      const priorIpcs = activeRequests.filter(
        (r: any) => Number(r.cumulativeWorkVal || 0) > 0
      );
      const previousWorkVal = priorIpcs.length > 0
        ? roundHalala(Math.max(...priorIpcs.map((r: any) => Number(r.cumulativeWorkVal || 0))))
        : 0;

      if (cumVal <= previousWorkVal) {
        const err: any = new Error(
          `Cumulative work value (SAR ${cumVal.toLocaleString()}) must exceed previous cumulative value (SAR ${previousWorkVal.toLocaleString()}).`
        );
        err.httpStatus = 400;
        err.code = "IPC_CUMULATIVE_BELOW_PREVIOUS";
        throw err;
      }

      const contractCeiling = roundHalala(Number(project.contractValue || 0));
      if (contractCeiling > 0 && cumVal > contractCeiling + 0.01) {
        const err: any = new Error(
          `Cumulative work value (SAR ${cumVal.toLocaleString()}) exceeds active Contract Value (SAR ${contractCeiling.toLocaleString()}). Submit and approve a Variation Order first.`
        );
        err.httpStatus = 400;
        err.code = "IPC_EXCEEDS_CONTRACT_VALUE";
        throw err;
      }

      if (milestoneId) {
        const ms = await tx.milestone.findFirst({ where: { id: milestoneId, projectId: req.params.id } });
        if (!ms) {
          const err: any = new Error("Milestone does not belong to this project.");
          err.httpStatus = 400;
          throw err;
        }
      }
      if (stageId) {
        const stg = await tx.stage.findFirst({ where: { id: stageId, milestone: { projectId: req.params.id } } });
        if (!stg) {
          const err: any = new Error("Stage does not belong to this project.");
          err.httpStatus = 400;
          throw err;
        }
      }

      const currentWorkVal = roundHalala(cumVal - previousWorkVal);
      const retentionDeducted = roundHalala((currentWorkVal * retRate) / 100);
      const netPayable = roundHalala(Math.max(0, currentWorkVal - retentionDeducted - advDed));
      if (netPayable <= 0) {
        const err: any = new Error("Net payable IPC amount must be greater than zero after retention and advance recovery deductions.");
        err.httpStatus = 400;
        throw err;
      }

      const existingTotal = roundHalala(
        activeRequests.reduce((sum: number, r: any) => sum + Number(r.amount || 0), 0)
      );
      if (contractCeiling > 0 && roundHalala(existingTotal + netPayable) > contractCeiling + 0.01) {
        const err: any = new Error(
          `IPC net payable (SAR ${netPayable.toLocaleString()}) would push total billed/pending (SAR ${roundHalala(existingTotal + netPayable).toLocaleString()}) above active Contract Value (SAR ${contractCeiling.toLocaleString()}).`
        );
        err.httpStatus = 400;
        err.code = "IPC_EXCEEDS_CONTRACT_VALUE";
        throw err;
      }

      const computedProgress = progressPercent !== undefined && progressPercent !== ""
        ? Math.min(100, Math.max(0, parseFloat(String(progressPercent)) || 0))
        : (contractCeiling > 0 ? Math.min(100, roundHalala((cumVal / contractCeiling) * 100)) : Number(project.progress || 0));

      const code = await generateCode("IPC", "BillingRequest", undefined, tx);
      const created = await tx.invoiceRequest.create({
        data: {
          code,
          projectId: req.params.id,
          amount: netPayable,
          description: description || `IPC #${priorIpcs.length + 1} — Cumulative Progress Valuation`,
          milestoneId: milestoneId || null,
          stageId: stageId || null,
          progressPercent: computedProgress,
          requestType: "PROGRESS_BILLING",
          cumulativeWorkVal: cumVal,
          previousWorkVal,
          currentWorkVal,
          retentionRate: retRate,
          retentionDeducted,
          advanceDeducted: advDed,
          netPayable,
          status: "PENDING",
        }
      });

      await logAudit("create", "InvoiceRequest", created.id, `Submitted FIDIC IPC ${code}: Cumulative SAR ${cumVal}, Current SAR ${currentWorkVal}, Retention -SAR ${retentionDeducted}, Net Payable SAR ${netPayable}`, user || role, tx);
      await logAudit("CREATE", "Project", req.params.id, `Submitted FIDIC IPC ${code} (Net Payable SAR ${netPayable})`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(reqRecord, role));
  } catch (error: any) {
    if (error?.httpStatus) {
      return res.status(error.httpStatus).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
    console.error("Failed to create IPC:", error);
    res.status(500).json({ error: "Failed to submit IPC progress claim" });
  }
});

router.post("/:id/billing/:reqId/reject", async (req, res) => {
  const user = (req as any).user;
  const role = (user?.role as string) || "Viewer";
  if (!hasPermission(role, "finance", "approve") && !hasPermission(role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied. Approval authority required to reject a billing claim." });
  }
  try {
    const reqRecord = await prisma.invoiceRequest.findUnique({ where: { id: req.params.reqId } });
    if (!reqRecord || reqRecord.projectId !== req.params.id) {
      return res.status(404).json({ error: "Billing request not found on this project" });
    }
    if (reqRecord.status !== "PENDING") {
      return res.status(400).json({ error: `Cannot reject billing request in status '${reqRecord.status}'. Only PENDING requests may be rejected.` });
    }
    const reason = String(req.body?.reason || "Rejected by commercial review").trim();
    const updated = await withSerializableTransaction(async (tx) => {
      const rec = await tx.invoiceRequest.update({
        where: { id: reqRecord.id },
        data: {
          status: "REJECTED",
          description: reason && !String(reqRecord.description || "").includes(reason)
            ? `${reqRecord.description || "Billing Request"} [Rejected: ${reason}]`
            : reqRecord.description
        }
      });
      await tx.invoiceReadyRecord.updateMany({
        where: { source_key: reqRecord.id, status: { in: ["PENDING", "READY"] } },
        data: { status: "CANCELLED" }
      });
      await logAudit("reject", "InvoiceRequest", reqRecord.id, `Rejected billing request ${reqRecord.code}: ${reason}`, user || role, tx);
      await logAudit("UPDATE", "Project", req.params.id, `Billing request ${reqRecord.code} rejected: ${reason}`, user || role, tx);
      return rec;
    });
    res.json(maskEntity(updated, role));
  } catch (error) {
    console.error("Failed to reject billing request:", error);
    res.status(500).json({ error: "Failed to reject billing request" });
  }
});

// Printable Bilingual FIDIC Interim Payment Certificate (IPC) PDF
router.get("/:id/ipc/:reqId/print-pdf", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const [project, claim, settings] = await Promise.all([
      prisma.project.findUnique({
        where: { id: req.params.id },
        include: { client: true, contract: true }
      }),
      prisma.invoiceRequest.findUnique({ where: { id: req.params.reqId } }),
      getSystemSettings(),
    ]);
    if (!project || !claim || claim.projectId !== project.id) {
      return res.status(404).json({ error: "Project or IPC claim not found" });
    }

    const maskFin = shouldMask(role, "projects") || shouldMask(role, "finance_totals");
    const vatRate = Number(settings.vatRate ?? 0.15);
    const fmt = (n: number) => maskFin ? "Restricted" : `SAR ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const isIpc = Number(claim.cumulativeWorkVal || 0) > 0;
    const netExVat = roundHalala(Number(claim.netPayable || claim.amount || 0));
    const vatAmt = roundHalala(netExVat * vatRate);
    const grandTotal = roundHalala(netExVat + vatAmt);

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 28px; font-size: 12px; }
  .header { display: flex; justify-content: space-between; border-bottom: 3px solid #4f46e5; padding-bottom: 14px; margin-bottom: 18px; }
  .company h1 { margin: 0; font-size: 18px; color: #1e1b4b; }
  .company p { margin: 3px 0 0; color: #475569; font-size: 11px; }
  .doc-title { text-align: right; }
  .doc-title h2 { margin: 0; font-size: 16px; color: #4f46e5; }
  .doc-title .ar { font-size: 13px; color: #334155; margin-top: 2px; }
  .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #eef2ff; color: #4338ca; font-weight: 700; font-size: 10px; margin-top: 6px; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin-bottom: 20px; }
  .meta-row { margin-bottom: 5px; }
  .meta-label { color: #64748b; font-size: 10px; text-transform: uppercase; font-weight: 700; }
  .meta-val { font-weight: 700; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
  th { background: #1e1b4b; color: #fff; text-align: left; padding: 9px 12px; font-size: 11px; text-transform: uppercase; }
  td { padding: 9px 12px; border-bottom: 1px solid #e2e8f0; }
  .num { text-align: right; font-family: ui-monospace, monospace; font-weight: 700; }
  .subtotal-row { background: #f8fafc; font-weight: 700; }
  .total-row { background: #eef2ff; color: #1e1b4b; font-weight: 800; font-size: 13px; }
  .sigs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; margin-top: 32px; }
  .sig-box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; min-height: 92px; }
  .sig-title { font-weight: 700; font-size: 11px; color: #1e293b; border-bottom: 1px dashed #cbd5e1; padding-bottom: 6px; margin-bottom: 36px; }
  .sig-meta { font-size: 10px; color: #64748b; }
</style>
</head>
<body>
  <div class="header">
    <div class="company">
      <h1>${escapeHtml(settings.companyName || "Gulf Contracting & Manpower Co.")}</h1>
      <p>${escapeHtml(settings.companyNameAr || "شركة الخليج للمقاولات والقوى العاملة")}</p>
      <p>VAT: ${escapeHtml(settings.vatNumber || "300000000000003")} • CR: ${escapeHtml(settings.crNumber || "4700000000")}</p>
    </div>
    <div class="doc-title">
      <h2>INTERIM PAYMENT CERTIFICATE (IPC)</h2>
      <div class="ar">مستخلص أعمال جاري — شهادة دفع مرحلية</div>
      <span class="badge">${escapeHtml(claim.code)} • ${escapeHtml(claim.status)}</span>
    </div>
  </div>

  <div class="meta-grid">
    <div>
      <div class="meta-row"><div class="meta-label">Client / العميل</div><div class="meta-val">${escapeHtml(project.client?.name || "Direct Client")}</div></div>
      <div class="meta-row"><div class="meta-label">Project / المشروع</div><div class="meta-val">${escapeHtml(project.code)} — ${escapeHtml(project.title)}</div></div>
      <div class="meta-row"><div class="meta-label">Site & Location / الموقع</div><div class="meta-val">${escapeHtml(project.site || project.location || "Industrial Site")}</div></div>
    </div>
    <div>
      <div class="meta-row"><div class="meta-label">Contract Reference / رقم العقد</div><div class="meta-val">${escapeHtml(project.contract?.code || "Direct SOW")} ${project.poReference ? `• PO: ${escapeHtml(project.poReference)}` : ""}</div></div>
      <div class="meta-row"><div class="meta-label">Contract Value / قيمة العقد</div><div class="meta-val">${fmt(Number(project.contractValue || 0))}</div></div>
      <div class="meta-row"><div class="meta-label">Certificate Date / تاريخ المستخلص</div><div class="meta-val">${new Date(claim.createdAt).toISOString().slice(0, 10)} • Progress: ${Number(claim.progressPercent || project.progress || 0).toFixed(1)}%</div></div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 65%;">Valuation Line Item / بند المستخلص</th>
        <th style="width: 35%; text-align: right;">Amount (SAR) / المبلغ</th>
      </tr>
    </thead>
    <tbody>
      ${isIpc ? `
        <tr><td>1. Gross Cumulative Value of Work Executed / إجمالي قيمة الأعمال المنفذة التراكمية</td><td class="num">${fmt(Number(claim.cumulativeWorkVal || 0))}</td></tr>
        <tr><td>2. Less: Previous Certified Cumulative Value / يخصم: قيمة المستخلصات السابقة المعتمدة</td><td class="num">- ${fmt(Number(claim.previousWorkVal || 0))}</td></tr>
        <tr class="subtotal-row"><td>3. Current Period Work Executed / قيمة أعمال الفترة الحالية</td><td class="num">${fmt(Number(claim.currentWorkVal || 0))}</td></tr>
        <tr><td>4. Less: Statutory Retention (${Number(claim.retentionRate || 0)}%) / يخصم: ضمان الأعمال</td><td class="num">- ${fmt(Number(claim.retentionDeducted || 0))}</td></tr>
        <tr><td>5. Less: Advance Payment Recovery / يخصم: استرداد الدفعة المقدمة</td><td class="num">- ${fmt(Number(claim.advanceDeducted || 0))}</td></tr>
      ` : `
        <tr><td>1. Certified Project Milestone / Billing Claim: ${escapeHtml(claim.description || "Progress Billing")}</td><td class="num">${fmt(netExVat)}</td></tr>
      `}
      <tr class="subtotal-row"><td>Net Certified Value (Ex-VAT) / الصافي قبل ضريبة القيمة المضافة</td><td class="num">${fmt(netExVat)}</td></tr>
      <tr><td>Value Added Tax (VAT ${(vatRate * 100).toFixed(0)}%) / ضريبة القيمة المضافة</td><td class="num">${fmt(vatAmt)}</td></tr>
      <tr class="total-row"><td>TOTAL PAYABLE THIS CERTIFICATE (INC. VAT) / صافي المبلغ المستحق للدفع</td><td class="num">${fmt(grandTotal)}</td></tr>
    </tbody>
  </table>

  <p style="font-size: 11px; color: #475569;"><strong>Notes / Description:</strong> ${escapeHtml(claim.description || "Interim valuation submitted in accordance with contract terms and physical site verification.")}</p>

  <div class="sigs">
    <div class="sig-box">
      <div class="sig-title">Contractor Project Manager<br/>مدير المشروع (المقاول)</div>
      <div class="sig-meta">Name: ${escapeHtml(project.projectManager || "__________________")}<br/>Date / Stamp: ______________</div>
    </div>
    <div class="sig-box">
      <div class="sig-title">Client Site Engineer / Consultant<br/>مهندس الموقع / الاستشاري</div>
      <div class="sig-meta">Name: ____________________<br/>Date / Stamp: ______________</div>
    </div>
    <div class="sig-box">
      <div class="sig-title">Commercial & Finance Approval<br/>الاعتماد التجاري والمالي</div>
      <div class="sig-meta">Name: ____________________<br/>Date / Stamp: ______________</div>
    </div>
  </div>
</body>
</html>`;

    const pdfBuffer = await generatePdfFromHtml(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${project.code}_${claim.code}_IPC.pdf"`);
    res.send(pdfBuffer);
  } catch (error) {
    console.error("Failed to generate IPC PDF:", error);
    res.status(500).json({ error: "Failed to generate IPC PDF" });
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
        const delta = Number(updatedAmd.valueChange);
        await tx.project.update({
          where: { id: req.params.id },
          data: { contractValue: { increment: delta } }
        });
        if (project.contractId) {
          await tx.contract.update({
            where: { id: project.contractId },
            data: { value: { increment: delta } }
          }).catch(() => {});
        }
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

router.post("/:id/amendments/:amdId/reject", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Approval authority required to reject a project amendment." });
  }
  try {
    const existingAmd = await prisma.projectAmendment.findUnique({ where: { id: req.params.amdId } });
    if (!existingAmd || existingAmd.projectId !== req.params.id) {
      return res.status(404).json({ error: "Amendment not found on this project" });
    }
    if (existingAmd.status !== "PENDING") {
      return res.status(400).json({ error: `Cannot reject amendment in status '${existingAmd.status}'. Only PENDING amendments may be rejected.` });
    }
    const reason = String(req.body?.reason || "Rejected during commercial review").trim();
    const updated = await prisma.projectAmendment.update({
      where: { id: existingAmd.id },
      data: {
        status: "REJECTED",
        reason,
        approvedBy: formatAuditUser(user || role),
      }
    });
    await logAudit("reject", "ProjectAmendment", existingAmd.id, `Amendment ${existingAmd.code} rejected: ${reason}`, user || role);
    await logAudit("UPDATE", "Project", req.params.id, `Amendment ${existingAmd.code} rejected: ${reason}`, user || role);
    res.json(maskEntity(updated, role));
  } catch (error) {
    res.status(500).json({ error: "Failed to reject amendment" });
  }
});

// Earned Value Management (EVM) & Project Profitability Analytics
router.get("/:id/analytics", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "reports", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: {
        milestones: { include: { stages: true } },
        costs: true,
        amendments: true,
        invoiceRequests: true,
      }
    });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const maskFin = shouldMask(role, "projects");
    const contractValue = roundHalala(Number(project.contractValue || 0));
    const bac = roundHalala(Number(project.estimatedCost || 0));
    const ac = roundHalala(Number(project.actualCost || 0));

    const approvedVoDelta = roundHalala(
      (project.amendments || [])
        .filter((a) => a.status === "APPROVED")
        .reduce((s, a) => s + Number(a.valueChange || 0), 0)
    );
    const originalContractValue = roundHalala(contractValue - approvedVoDelta);

    // Physical progress vs Certified (Approved) progress
    const physicalProgress = Math.min(100, Math.max(0, Number(project.progress || 0)));
    const allMs = project.milestones || [];
    const totalMsWeight = allMs.reduce((s, m) => s + Number(m.weight || 0), 0);
    const approvedProgress = allMs.length > 0
      ? roundHalala(
          totalMsWeight > 0
            ? allMs.reduce((s, m) => s + (Number(m.approvedProgress || 0) * (Number(m.weight || 0) / 100)), 0)
            : allMs.reduce((s, m) => s + Number(m.approvedProgress || 0), 0) / allMs.length
        )
      : 0;

    // Planned Value (PV) schedule elapsed ratio
    let plannedProgress = physicalProgress;
    if (project.startDate && project.targetEndDate) {
      const startMs = new Date(project.startDate).getTime();
      const endMs = new Date(project.targetEndDate).getTime();
      const nowMs = Date.now();
      if (!isNaN(startMs) && !isNaN(endMs) && endMs > startMs) {
        plannedProgress = roundHalala(Math.min(100, Math.max(0, ((nowMs - startMs) / (endMs - startMs)) * 100)));
      }
    }

    const evProgress = approvedProgress > 0 ? approvedProgress : physicalProgress;
    const ev = roundHalala(bac * (evProgress / 100));
    const pv = roundHalala(bac * (plannedProgress / 100));
    const cpi = ac > 0 ? Number((ev / ac).toFixed(2)) : (ev > 0 ? 1.0 : 1.0);
    const spi = pv > 0 ? Number((ev / pv).toFixed(2)) : 1.0;
    const eac = cpi > 0 && ac > 0 ? roundHalala(bac / cpi) : bac;
    const vac = roundHalala(bac - eac);
    const projectedMargin = roundHalala(contractValue - Math.max(ac, eac));
    const projectedMarginPct = contractValue > 0 ? roundHalala((projectedMargin / contractValue) * 100) : 0;

    const totalInvoiced = roundHalala(
      (project.invoiceRequests || [])
        .filter((r) => r.status === "INVOICED")
        .reduce((s, r) => s + Number(r.amount || 0), 0)
    );
    const totalApprovedUninvoiced = roundHalala(
      (project.invoiceRequests || [])
        .filter((r) => r.status === "APPROVED")
        .reduce((s, r) => s + Number(r.amount || 0), 0)
    );
    const totalRetentionHeld = roundHalala(
      (project.invoiceRequests || [])
        .filter((r) => ["APPROVED", "INVOICED"].includes(r.status))
        .reduce((s, r) => s + Number(r.retentionDeducted || 0), 0)
    );
    const earnedContractRevenue = roundHalala(contractValue * (evProgress / 100));
    const unbilledEarnedValue = roundHalala(Math.max(0, earnedContractRevenue - (totalInvoiced + totalApprovedUninvoiced)));

    const byCategoryMap: Record<string, { category: string; estimated: number; actual: number; variance: number }> = {};
    const bySourceMap: Record<string, { sourceModule: string; entries: number; actual: number }> = {};
    for (const c of project.costs || []) {
      const cat = normalizeCostCategory(c.category);
      if (!byCategoryMap[cat]) byCategoryMap[cat] = { category: cat, estimated: 0, actual: 0, variance: 0 };
      byCategoryMap[cat].estimated = roundHalala(byCategoryMap[cat].estimated + Number(c.estimatedCost || 0));
      byCategoryMap[cat].actual = roundHalala(byCategoryMap[cat].actual + Number(c.actualCost || 0));

      const src = String(c.sourceModule || "MANUAL").toUpperCase();
      if (!bySourceMap[src]) bySourceMap[src] = { sourceModule: src, entries: 0, actual: 0 };
      bySourceMap[src].entries += 1;
      bySourceMap[src].actual = roundHalala(bySourceMap[src].actual + Number(c.actualCost || 0));
    }

    const byCategory = Object.values(byCategoryMap).map((row) => ({
      category: row.category,
      estimated: maskFin ? "Restricted" : row.estimated,
      actual: maskFin ? "Restricted" : row.actual,
      variance: maskFin ? "Restricted" : roundHalala(row.estimated - row.actual),
    }));
    const bySource = Object.values(bySourceMap).map((row) => ({
      sourceModule: row.sourceModule,
      entries: row.entries,
      actual: maskFin ? "Restricted" : row.actual,
    }));

    res.json({
      progress: {
        physicalProgress,
        approvedProgress,
        plannedProgress,
        spi,
        cpi: maskFin ? "Restricted" : cpi,
      },
      evm: {
        originalContractValue: maskFin ? "Restricted" : originalContractValue,
        approvedVoDelta: maskFin ? "Restricted" : approvedVoDelta,
        contractValue: maskFin ? "Restricted" : contractValue,
        bac: maskFin ? "Restricted" : bac,
        pv: maskFin ? "Restricted" : pv,
        ev: maskFin ? "Restricted" : ev,
        ac: maskFin ? "Restricted" : ac,
        eac: maskFin ? "Restricted" : eac,
        vac: maskFin ? "Restricted" : vac,
        projectedMargin: maskFin ? "Restricted" : projectedMargin,
        projectedMarginPct: maskFin ? "Restricted" : projectedMarginPct,
        totalInvoiced: maskFin ? "Restricted" : totalInvoiced,
        totalApprovedUninvoiced: maskFin ? "Restricted" : totalApprovedUninvoiced,
        totalRetentionHeld: maskFin ? "Restricted" : totalRetentionHeld,
        unbilledEarnedValue: maskFin ? "Restricted" : unbilledEarnedValue,
      },
      byCategory,
      bySource,
    });
  } catch (error) {
    console.error("Failed to compute project analytics:", error);
    res.status(500).json({ error: "Failed to compute project analytics" });
  }
});

export default router;
