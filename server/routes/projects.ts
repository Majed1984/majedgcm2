import { sendRouteError, sendServerError } from "../lib/http-runtime";
import { releaseRejectedClaim } from '../services/project-claims';
import { portfolioDates, deadlineFilter, executing, planning, terminal, portfolioSelect } from "../services/project-portfolio";
import {projectIpcHandler} from './project-claim-handlers';
import {hasRetentionSettlement} from '../services/project-financial-close';
import {projectOperation} from '../services/project-operation';
import { projectControlsRouter } from './project-controls';
import { projectPlanningRouter } from './project-planning';
import { sanitizeAuditLogsForRole } from './audit';
import { assertProjectClaimApproval, createProjectClaim } from '../services/project-claims';
import { resolveProjectRetentionRate } from '../services/contract-retention';
import { mutateProjectScope, updateProjectDetails, createWork, updateWork, projectError, lockProject, recalculateCosts, finiteNumber, validDate, normalizeCostCategory, assertWithinContractValue, projectFault } from '../services/project-controls';
import { projectMembershipsRouter } from "./project-memberships";
import { enrichMaterialBudgets } from "../services/material-budget";
import { projectPersonnelRouter } from "./project-personnel";
import { projectSubcontractActionsRouter } from './project-subcontract-actions';
import { projectRequisitionsRouter } from "./project-requisitions";
import express from "express";
import { prisma, generateCode, hasPermission, shouldMask, maskEntity, logAudit, isSameActor, formatAuditUser, withSerializableTransaction, checkTransition, getSystemSettings, roundHalala, escapeHtml, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { accountingDate, accountingYear } from "../lib/accounting-date";
import { computeProjectCostControlLedger } from "../modules/projects/project-cost-control.service";
import {
  listProjectBoq,
  createBoqItem,
  updateBoqItem,
  deleteBoqItem,
  recordBoqMeasurement,
  generateIpcFromBoq,
  approveVariationOrder3D,
  renderVariationOrderPdfHtml,
} from "../modules/projects/project-boq-wbs.service";
import {
  listProjectSubcontracts,
  createSubcontract,
  createSubcontractBackcharge,
  createSubcontractIpc,
  approveSubcontractIpc,
  runProjectWipRecognition,
} from "../modules/projects/project-subcontract-wip.service";
import {
  getProjectFieldOpsOverview,
  createDailySiteReport,
  createProjectRfi,
  answerProjectRfi,
  createProjectSnag,
  updateProjectSnagStatus,
  issuePacCertificate,
  issueFacCertificate,
  renderHandoverCertificatePdfHtml,
} from "../modules/projects/project-field-ops.service";

const stageCostBuckets = ["Materials", "Manpower", "Equipment", "Subcontractor", "Transportation", "Overhead", "OtherCosts"].flatMap(b => ["est" + b, "act" + b]);
function maskProject(obj: any, mask: boolean) {
  if (!mask || !obj) return obj;
  const c = { ...obj };
  if (c.estimatedCost !== undefined) c.estimatedCost = null;
  if (c.actualCost !== undefined) c.actualCost = null;
  if (c.contractValue !== undefined) c.contractValue = null;
  if (c.contract && typeof c.contract === "object" && c.contract.value !== undefined) c.contract = { ...c.contract, value: null };
  if (Array.isArray(c.milestones)) {
    c.milestones = c.milestones.map((m: any) => {
      const ms = { ...m };
      for (const f of ["estimatedValue", "estimatedCost", "actualCost"]) if (ms[f] !== undefined) ms[f] = null;
      if (Array.isArray(ms.stages)) ms.stages = ms.stages.map((st: any) => {
        const stage = { ...st };
        for (const f of ["estimatedValue", "actualCost", ...stageCostBuckets]) if (stage[f] !== undefined) stage[f] = null;
        return stage;
      });
      return ms;
    });
  }
  return c;
}

function normalizeProjectStatus(status: any): string {
  const s = String(status || "").trim().toUpperCase();
  if (s === "PLANNING") return "PLANNED";
  return s;
}

async function recalculateProjectCostRollups(projectId: string, _stageId: string | null, db: any) { await recalculateCosts(db, projectId); }

const router = express.Router();
router.use(projectControlsRouter);
router.use('/:id',async(req,res,next)=>{
 if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
 if(req.path==='/'||req.path===''||req.path==='/ipc'||req.path.startsWith('/access')||req.path.startsWith('/controls')||/^\/requisitions\/[^/]+\/close$/.test(req.path))return next();
 try{const p=await prisma.project.findUnique({where:{id:req.params.id}});if(!p)return res.status(404).json({error:'Project not found'});
 if((p.status==='COMPLETED'||(p.status==='ARCHIVED' && await hasRetentionSettlement(prisma,p.id))) && ((req.path==='/billing' && req.method==='POST' && req.body?.requestType==='RETENTION_RELEASE') || /^\/billing\/[^/]+\/(approve|reject)$/.test(req.path)))return next();
 if(p.status==='COMPLETED' && (req.path.startsWith('/dlp/') || req.path.startsWith('/snags/') || req.path==='/wip-runs' || req.path==='/closeout-checklist' || req.path.startsWith('/claims-queue')))return next();
 if(['COMPLETED','CANCELLED','CLOSED','ARCHIVED'].includes(p.status) && req.path==='/planning/recalculate' && req.method==='POST' && req.body?.publishDraft!==true)return next();
 if(['COMPLETED','CANCELLED','CLOSED','ARCHIVED'].includes(p.status))return res.status(409).json({error:'Project is closed for operational changes.'});next();}catch(error){projectError(res,error);}
});
router.use(projectPlanningRouter);
router.use(projectMembershipsRouter);
router.use(projectRequisitionsRouter);
router.use(projectPersonnelRouter);
router.use(projectSubcontractActionsRouter);

// Eligible Project Managers directory (for ProjectForm User FK selector)
router.get("/managers", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where = {
      isActive: true,
      role: { in: ["Project Manager", "MD / Executive Director", "Admin", "System Admin", "Supervisor", "Team Lead"] },
    };
    const [rawUsers, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: { id: true, name: true, role: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.user.count({ where }),
    ]);
    const { items: users } = applyPaginationHeaders(res, rawUsers, pagination.limit, total);
    res.json(users);
  } catch {
    res.status(500).json({ error: "Failed to load project managers" });
  }
});

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const requestedSize = req.query.pageSize === undefined ? 25 : Number(req.query.pageSize);
    if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(requestedSize) || requestedSize < 1) return res.status(400).json({error:"Valid positive page and pageSize are required."});
    const pageSize = Math.min(100,requestedSize);
    const search = (req.query.search as string || "").trim().slice(0,200);
    const textMatch:any={contains:search,...(/^postgres(?:ql)?:/.test(process.env.DATABASE_URL||" ")?{mode:"insensitive"}:{})};
    const status = (req.query.status as string || "ALL").trim();

    const conditions = [];
    if (search) {
      conditions.push({
        OR: [
          {title:textMatch},{code:textMatch},{client:{name:textMatch}},{contract:{code:textMatch}},{projectManager:textMatch},{site:textMatch},{location:textMatch},{poReference:textMatch}
        ]
      });
    }

    if (status && status !== "ALL") {
      const groups: Record<string,string[]> = { ACTIVE:executing, PLANNED:planning, FINISHED:["COMPLETED","CLOSED","ARCHIVED","CANCELLED"] };
      conditions.push({ status: Object.hasOwn(groups,status) ? { in: groups[status] } : status });
    }
    const dates = portfolioDates();
    if (req.query.deadline) {
      const filter = deadlineFilter(String(req.query.deadline), dates);
      if (!filter) return res.status(400).json({ error:"Unknown deadline filter." });
      conditions.push(filter);
    }
    const compact = req.query.view === "portfolio";
    const sort = String(req.query.sort || "recent");
    const orderBy:any[] = sort === "target" ? [{targetEndDate:{sort:"asc",nulls:"last"}}]
      : sort === "progress" ? [{progress:"asc"}] : sort === "name" ? [{title:"asc"}] : [{createdAt:"desc"}];
    orderBy.push({id:"desc"});

    const where = conditions.length > 0 ? { AND: conditions } : {};

    const [items, total] = await Promise.all([
      compact ? prisma.project.findMany({where,select:portfolioSelect,skip:(page-1)*pageSize,take:pageSize,orderBy})
      : prisma.project.findMany({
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
        orderBy
      }),
      prisma.project.count({ where })
    ]);

    if (!compact && !shouldMask(role, "procurement_costs")) await enrichMaterialBudgets(prisma, items);
    const maskFinancials = shouldMask(role, "projects");
    const maskedItems = items.map(p => maskProject(p, maskFinancials));

    res.json({ items: maskedItems, total, page, pageSize, ...(compact ? dates : {}) });
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Error fetching projects:", error);
    sendServerError(res, req, error, "Failed to fetch projects");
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
      projectManagerId,
      billingModel,
      priority,
      site,
      location,
      contractValue,
      estimatedCost
    } = req.body;
    
    if (typeof title !== "string" || !title.trim()) return res.status(400).json({ error: "Title is required" });

    const normBillingModel = billingModel
      ? String(billingModel).trim().toUpperCase()
      : "TIME_AND_MATERIAL";
    if (!["LUMP_SUM_IPC", "UNIT_RATE_BOQ", "TIME_AND_MATERIAL", "COST_PLUS"].includes(normBillingModel)) {
      return res.status(400).json({ error: `Invalid billingModel '${billingModel}'.` });
    }

    const resolvedPmId: string | null = projectManagerId ? String(projectManagerId) : null;
    const displayName = projectManager ? String(projectManager).trim() : null;
    if (role === "Project Manager" && resolvedPmId && resolvedPmId !== user.id)
      return res.status(403).json({error:"Only project access administrators can assign another account at creation."});

    const parsedStart=startDate?validDate(startDate,'startDate'):null,parsedEnd=targetEndDate?validDate(targetEndDate,'targetEndDate'):null;
    if(parsedStart&&parsedEnd&&parsedStart>parsedEnd)throw Object.assign(new Error('Project end must not precede start.'),{httpStatus:400});
    const parsedValue=finiteNumber(contractValue??0,'contractValue'),parsedBudget=finiteNumber(estimatedCost??0,'estimatedCost');
    if (parsedValue < 0 || parsedBudget < 0) {
      return res.status(400).json({ error: "Project contractValue and estimatedCost must be non-negative." });
    }

    let resolvedClientId = clientId || null;
    if (contractId) {
      const linkedContract = await prisma.contract.findUnique({ where: { id: contractId } });
      if (!linkedContract) {
        return res.status(404).json({ error: "Referenced contract not found" });
      }
      const normContractStatus = String(linkedContract.status || "").trim().toUpperCase();
      if (!["ACTIVE", "APPROVED", "COMPLETED"].includes(normContractStatus)) {
        return res.status(400).json({ error: `Cannot create project against contract in '${linkedContract.status}' status. Contract must be APPROVED or ACTIVE.` });
      }
      if (resolvedClientId && linkedContract.clientId && linkedContract.clientId !== resolvedClientId) {
        return res.status(400).json({ error: "Project clientId does not match the linked contract's client." });
      }
      if (Number(linkedContract.value || 0) > 0 && parsedValue > Number(linkedContract.value)) {
        return res.status(400).json({ error: `Project contract value (${parsedValue}) exceeds linked contract value (${linkedContract.value}).` });
      }
      resolvedClientId = resolvedClientId || linkedContract.clientId || null;
    }

    const allowedInitStatuses = ["DRAFT", "PLANNED", "NOT_STARTED"];
    const initStatus = normalizeProjectStatus(req.body.status || "PLANNED");
    if (!allowedInitStatuses.includes(initStatus)) {
      return res.status(400).json({ error: `Invalid initial project status '${req.body.status}'.` });
    }

    const code = req.body.code || await generateCode("PRJ", "Project");
    const project = await withSerializableTransaction(async tx=>{
      if (contractId && parsedValue > 0) await assertWithinContractValue(tx, contractId, parsedValue);
      const manager = resolvedPmId ? await tx.user.findUnique({
        where:{id:resolvedPmId}, select:{id:true,name:true,role:true,isActive:true}
      }) : null;
      if (resolvedPmId && (!manager?.isActive || !["Project Manager","MD / Executive Director","Admin","System Admin","Supervisor","Team Lead"].includes(manager.role)))
        throw Object.assign(new Error("Select an active project manager account."),{httpStatus:400});
      const created = await tx.project.create({
      data: {
        code,
        title,
        status: initStatus,
        clientId: resolvedClientId,
        contractId: contractId || null,
        poReference: poReference || null,
        description,
        startDate:parsedStart,
        targetEndDate:parsedEnd,
        projectManager: manager?.name ?? displayName,
        projectManagerId: resolvedPmId,
        billingModel: normBillingModel,
        priority: priority || "NORMAL",
        site,
        location,
        contractValue: parsedValue,
        estimatedCost: parsedBudget,
      }
    });

    // Scoped creators receive their own membership from the project-access middleware.
    if (manager && ["Project Manager","Supervisor"].includes(manager.role) &&
        ["Admin","System Admin","MD / Executive Director"].includes(role)) {
      await tx.projectMembership.create({data:{projectId:created.id,userId:manager.id,assignedBy:user.id}});
      await logAudit("GRANT_PROJECT_ACCESS","Project",created.id,
        "Assigned project at creation to user "+manager.id,user,tx);
    }
    await logAudit("CREATE", "Project", created.id, "Project created", user || role,tx);return created;});

    res.status(201).json(maskEntity(project, role));
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Error creating project:", error);
    sendServerError(res, req, error, "Failed to create project");
  }
});

// Dashboard
router.get("/dashboard/stats", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  
  try {
    const dates = portfolioDates();
    const maskFinancials = shouldMask(role, "projects");

    const [
      statusGroups,
      agg,
      overdue,
      due,
      undated,
      invoiceGroups,
      budgetCheckRows,
    ] = await Promise.all([
      prisma.project.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      prisma.project.aggregate({
        _sum: {
          contractValue: true,
          estimatedCost: true,
          actualCost: true,
          progress: true,
        },
        _count: { _all: true },
      }),
      prisma.project.count({
        where: { status: { notIn: terminal }, targetEndDate: { lt: dates.today } },
      }),
      prisma.project.count({
        where: { status: { notIn: terminal }, targetEndDate: { gte: dates.today, lte: dates.through } },
      }),
      prisma.project.count({
        where: { status: { notIn: terminal }, targetEndDate: null },
      }),
      maskFinancials
        ? Promise.resolve([] as Array<{ status: string; _sum: { amount: number | null } }>)
        : prisma.invoiceRequest.groupBy({
            by: ["status"],
            where: { status: { in: ["INVOICED", "APPROVED"] } },
            _sum: { amount: true },
          }),
      maskFinancials
        ? Promise.resolve([] as Array<{ estimatedCost: number | null; actualCost: number | null }>)
        : prisma.project.findMany({
            where: { status: { not: "ON_HOLD" }, estimatedCost: { gt: 0 } },
            select: { estimatedCost: true, actualCost: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 5000,
          }),
    ]);

    const statusCounts = new Map<string, number>();
    for (const g of statusGroups) {
      statusCounts.set(g.status, g._count._all);
    }
    const count = (...statuses: string[]) => statuses.reduce((sum, st) => sum + (statusCounts.get(st) || 0), 0);
    const total = agg._count._all;
    const active = count(...executing);
    const notStarted = count(...planning);
    const onHold = count("ON_HOLD");
    const closing = count("CLOSING");
    const completed = count("COMPLETED");

    const overallContractValue = Number(agg._sum.contractValue || 0);
    const totalEstimatedCost = Number(agg._sum.estimatedCost || 0);
    const totalActualCost = Number(agg._sum.actualCost || 0);
    const totalProgressSum = Number(agg._sum.progress || 0);

    let totalInvoiced = 0;
    let totalApprovedClaims = 0;
    for (const ig of invoiceGroups) {
      if (ig.status === "INVOICED") totalInvoiced += Number(ig._sum.amount || 0);
      else if (ig.status === "APPROVED") totalApprovedClaims += Number(ig._sum.amount || 0);
    }

    const overBudgetCount = budgetCheckRows.filter(
      (p) => Number(p.estimatedCost || 0) > 0 && Number(p.actualCost || 0) > Number(p.estimatedCost || 0)
    ).length;
    const atRiskProjects = onHold + overBudgetCount;

    const averageProgress = total > 0 ? roundHalala(totalProgressSum / total) : 0;
    const grossMargin = roundHalala(overallContractValue - totalActualCost);
    const grossMarginPct = overallContractValue > 0 ? roundHalala((grossMargin / overallContractValue) * 100) : 0;
    const budgetUtilizationPct = totalEstimatedCost > 0 ? roundHalala((totalActualCost / totalEstimatedCost) * 100) : 0;
    res.json({
      totalProjects: total,
      deadlines:{overdue,due,undated,...dates},
      finishedProjects:count("COMPLETED","CLOSED","ARCHIVED","CANCELLED"),
      activeProjects: active,
      projectsNotStarted: notStarted,
      projectsOnHold: onHold,
      projectsClosing: closing,
      completedProjects: completed,
      atRiskProjects,
      lifecycleBreakdown: {
        initiationAndPlanning: notStarted,
        activeExecution: active,
        onHold,
        handoverAndClosing: closing,
        completedOrClosed: completed,
      },

      overallContractValue: maskFinancials ? null : roundHalala(overallContractValue),
      totalEstimatedCost: maskFinancials ? null : roundHalala(totalEstimatedCost),
      totalActualCost: maskFinancials ? null : roundHalala(totalActualCost),
      grossMargin: maskFinancials ? null : grossMargin,
      grossMarginPct: maskFinancials ? null : grossMarginPct,
      budgetUtilizationPct: maskFinancials ? null : budgetUtilizationPct,
      totalApprovedClaims: maskFinancials ? null : roundHalala(totalApprovedClaims),
      totalInvoiced: maskFinancials ? null : roundHalala(totalInvoiced),
      averageProgress
    });
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    sendServerError(res, req, error, "Failed to fetch dashboard stats");
  }
});


router.get("/:id", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const workspace=String(req.query.workspace||'');
    if(workspace&&!['overview','wbs','scope','milestones','controls','costs','billing','approval','documents','report','timeline','personnel','requisitions'].includes(workspace))return res.status(400).json({error:'Unknown project workspace.'});
    const page=Number(req.query.page||1),pageSize=50;
    if(!Number.isInteger(page)||page<1||page>100000)return res.status(400).json({error:'Invalid workspace page.'});
    const historyPage: any=workspace?{skip:(page-1)*pageSize,take:pageSize}:{};
    const planNeeded=!workspace||['wbs','scope','milestones','controls','costs','billing','approval','timeline','personnel','requisitions'].includes(workspace);
    const financialView=!workspace||['costs','billing','approval'].includes(workspace);

    const project: any = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: {
        _count: {select:{milestones:true,scopes:true,costs:true,amendments:true,documents:true,invoiceRequests:true,audits:true,
          ...(workspace==="overview" ? {
            equipmentAssignments:{where:{status:"ACTIVE"}},
            siteMaterialRequisitions:true,
            ManpowerRequirement:{where:{status:{notIn:["CLOSED","CANCELLED","REJECTED"]}}}
          } : {})
        }},
        client: true,
        contract: {
          include: { scopeRoutes: true }
        },
        milestones: planNeeded ? {
          include: {
            stages: {
              include: {
                costs: !workspace
              },
              orderBy: { createdAt: 'asc' }
            }
          },
          orderBy: { createdAt: 'asc' }
        } : false,
        scopes: !workspace||['wbs','scope','milestones','controls'].includes(workspace) ? {orderBy:{createdAt:'asc'}} : false,
        boqItems: !workspace||['wbs','scope','milestones','billing','costs','personnel'].includes(workspace) ? {include:{stage:{select:{id:true,code:true,name:true}}},orderBy:[{section:'asc'},{itemNo:'asc'},{createdAt:'asc'}]} : false,
        costs: !workspace||['costs','requisitions'].includes(workspace) ? {orderBy:[{createdAt:'desc'},{id:'desc'}],...historyPage} : workspace==='timeline'?{select:{id:true}}:false,
        amendments: financialView ? {orderBy:[{createdAt:'desc'},{id:'desc'}],...historyPage,...(workspace==='approval'?{where:{status:'PENDING'}}:{})}:workspace==='timeline'?{select:{id:true}}:false,
        documents: !workspace||['documents','report'].includes(workspace)?{orderBy:[{createdAt:'desc'},{id:'desc'}],...historyPage}:false,
        invoiceRequests: !workspace||['billing','approval'].includes(workspace)? {
          ...historyPage,...(workspace==='approval'?{where:{status:'PENDING'}}:{}),
          include: {
            invoices: true
          },
          orderBy: [{ createdAt: 'desc' },{id:'desc'}]
        }:workspace==='timeline'?{select:{id:true}}:false,
        audits: !workspace||workspace==='timeline'? {
          ...historyPage,
          orderBy: { createdAt: 'desc' }
        }:false,
        equipmentAssignments: !workspace||workspace==='overview' ? {
          ...(workspace?{where:{status:"ACTIVE"},take:5}:{}),
          include: { equipment: true },
          orderBy: { createdAt: 'desc' }
        }:false,
        siteMaterialRequisitions: !workspace||workspace==='overview' ? {
          ...(workspace?{take:10}:{}),
          include: { items: true },
          orderBy: { createdAt: 'desc' }
        }:false,
        ManpowerRequirement: !workspace||workspace==='overview' ? {
          ...(workspace?{where:{status:{notIn:["CLOSED","CANCELLED","REJECTED"]}},take:5}:{}),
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
        }:false
      } as any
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
      !workspace||workspace==='timeline'?prisma.auditLog.findMany({
        where: { entityId: { in: childEntityIds } },
        orderBy: { createdAt: "desc" },
        take: 100,...(workspace?{skip:(page-1)*100}:{}),
      }):Promise.resolve([]),
      !workspace||['documents','report'].includes(workspace)?prisma.document.findMany({
        where: { entityType: "Project", entityId: project.id },
        orderBy: { createdAt: "desc" },...historyPage
      }):Promise.resolve([]),
      project.contractId&&(!workspace||workspace==='billing')
        ? prisma.contractBillingLedger.findMany({
            where: { contractId: project.contractId },
            orderBy: { createdAt: "desc" },...historyPage
          })
        : Promise.resolve([]),
    ]);

    const mergedAudits = [
      ...(project.audits || []),
      ...sanitizeAuditLogsForRole(systemAuditLogs, role).map((log) => {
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

    if (!shouldMask(role, "procurement_costs")) await enrichMaterialBudgets(prisma, [project]);
    const [pendingBillingCount,pendingVariationCount,pendingStageCount] = await Promise.all([
      prisma.invoiceRequest.count({where:{projectId:project.id,status:"PENDING"}}),
      prisma.projectAmendment.count({where:{projectId:project.id,status:"PENDING"}}),
      prisma.stage.count({where:{milestone:{projectId:project.id},progress:{gt:prisma.stage.fields.approvedProgress}}})
    ]);
    const [claimGroups,claimMaximum,pendingIpcs]=await Promise.all([
      prisma.invoiceRequest.groupBy({by:['status'],where:{projectId:project.id},_sum:{amount:true}}),
      prisma.invoiceRequest.aggregate({where:{projectId:project.id,status:{in:['APPROVED','INVOICED']}},_max:{cumulativeWorkVal:true}}),
      prisma.invoiceRequest.count({where:{projectId:project.id,requestType:'PROGRESS_BILLING',status:'PENDING'}})
    ]);
    const claimSummary=shouldMask(role,'projects')?null:{total:claimGroups.filter(r=>r.status!=="REJECTED").reduce((n,r)=>n+Number(r._sum.amount||0),0),approved:claimGroups.filter(r=>['APPROVED','INVOICED'].includes(r.status)).reduce((n,r)=>n+Number(r._sum.amount||0),0),pending:claimGroups.filter(r=>r.status==='PENDING').reduce((n,r)=>n+Number(r._sum.amount||0),0),certifiedCumulative:Number(claimMaximum._max.cumulativeWorkVal||0)};

    let historyTotal=workspace==='costs'?Math.max(project._count.costs,project._count.amendments):workspace==='billing'?project._count.invoiceRequests:workspace==='approval'?Math.max(pendingBillingCount,pendingVariationCount):0;
    if(['documents','report'].includes(workspace))historyTotal=Math.max(project._count.documents,await prisma.document.count({where:{entityType:'Project',entityId:project.id}}));
    if(workspace==='timeline')historyTotal=Math.max(project._count.audits,Math.ceil((await prisma.auditLog.count({where:{entityId:{in:childEntityIds}}}))/2));
    const defaultRetentionRate = shouldMask(role, "projects") ? null : await resolveProjectRetentionRate(prisma, project.id);
    const enrichedProject = {
      ...project,
      _pagination: {page,pageSize,total:historyTotal},
      pendingBillingCount,pendingVariationCount,pendingStageCount,claimSummary,hasPendingIpc:pendingIpcs>0,
      defaultRetentionRate,
      invoiceRequests: enrichedInvoiceRequests,
      audits: mergedAudits,
      documents: mergedDocuments,
      contractBillingLedger: billingLedger,
    };

    const maskFinancials = shouldMask(role, "projects");
    const maskedProject = maskEntity(maskProject(enrichedProject, maskFinancials), role);
    
    res.json(maskedProject);
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Error fetching project:", error);
    sendServerError(res, req, error, "Failed to fetch project");
  }
});

router.put('/:id',async(req,res)=>{
 const actor=(req as any).user;
 if(!hasPermission(actor?.role,'projects','edit')&&!(req.body.status==='ARCHIVED'&&hasPermission(actor?.role,'finance','approve')))return res.status(403).json({error:'Access denied'});
 try{res.json(maskEntity(await updateProjectDetails(req.params.id,req.body,actor),actor.role));}catch(error){projectError(res,error);}
});

// Scope edits are atomic with state checks and audit; approved scope is revised through controls.
router.post('/:id/scopes',async(req,res)=>{
 const actor=(req as any).user;if(!hasPermission(actor?.role,'projects','edit'))return res.status(403).json({error:'Access denied'});
 try{res.status(201).json(maskEntity(await mutateProjectScope(req.params.id,undefined,req.body,actor),actor.role));}catch(error){projectError(res,error);}
});
router.put('/:id/scopes/:scopeId',async(req,res)=>{
 const actor=(req as any).user;if(!hasPermission(actor?.role,'projects','edit'))return res.status(403).json({error:'Access denied'});
 try{res.json(maskEntity(await mutateProjectScope(req.params.id,req.params.scopeId,req.body,actor),actor.role));}catch(error){projectError(res,error);}
});
router.delete('/:id/scopes/:scopeId',async(req,res)=>{
 const actor=(req as any).user;if(!hasPermission(actor?.role,'projects','edit'))return res.status(403).json({error:'Access denied'});
 try{res.json(await mutateProjectScope(req.params.id,req.params.scopeId,{},actor,true));}catch(error){projectError(res,error);}
});

router.post('/:id/milestones',async(req,res)=>{
  const actor=(req as any).user;
  if(!hasPermission(actor?.role,'projects','edit'))return res.status(403).json({error:'Access denied'});
  try{res.status(201).json(maskEntity(await createWork('milestone',req.params.id,req.body,actor),actor.role));}catch(error){projectError(res,error);}
});

router.put("/:id/milestones/:msId", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role,'projects','edit')) return res.status(403).json({error:'Access denied'});
  try { res.json(maskEntity(await updateWork('milestone',req.params.msId,req.body,actor,req.params.id),actor.role)); } catch(error) { projectError(res,error); }
});

// Stages
router.post('/:id/milestones/:msId/stages',async(req,res)=>{
  const actor=(req as any).user;
  if(!hasPermission(actor?.role,'projects','edit'))return res.status(403).json({error:'Access denied'});
  try{res.status(201).json(maskEntity(await createWork('stage',req.params.msId,req.body,actor,req.params.id),actor.role));}catch(error){projectError(res,error);}
});

router.put("/:id/milestones/:msId/stages/:stgId", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role,'projects','edit')) return res.status(403).json({error:'Access denied'});
  try { res.json(maskEntity(await updateWork('stage',req.params.stgId,req.body,actor,req.params.id,req.params.msId),actor.role)); } catch(error) { projectError(res,error); }
});

// Costs
router.post("/:id/costs", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit") || shouldMask(role, "projects")) {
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

    if ((req.body.sourceModule && req.body.sourceModule !== "MANUAL") || req.body.sourceKey) {
      return res.status(400).json({ error: "System cost provenance can only be set by the originating module." });
    }
    const numeric = (value: unknown, fallback: number) => value === undefined ? fallback : (typeof value === "number" || typeof value === "string") && String(value).trim() !== "" ? Number(value) : NaN;
    const qty = numeric(quantity, 1), uCost = numeric(unitCost, 0);
    const isActual = req.body.isActual === true || (numeric(req.body.actualCost, 0) > 0 && numeric(req.body.estimatedCost, -1) === 0);
    const finalEstimatedCost = numeric(req.body.estimatedCost, isActual ? 0 : qty * uCost);
    const finalActualCost = numeric(req.body.actualCost, isActual ? qty * uCost : 0);
    if (!Number.isFinite(qty) || qty <= 0 || ![uCost, finalEstimatedCost, finalActualCost].every(value => Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100)))) {
      return res.status(400).json({ error: "Costs require positive quantity and finite, non-negative currency values within the supported range." });
    }
    const cost = await withSerializableTransaction(async tx => {
      await lockProject(tx,req.params.id);
      const created = await projectOperation(tx,'projectCost','create',{
        data: {
          projectId: req.params.id,
          code: await generateCode("PCOST", "ProjectCost", undefined, tx),
          stageId: stageId || null,
          category: normalizeCostCategory(category), description: description || "Cost item",
          quantity: qty, unit, unitCost: roundHalala(uCost),
          estimatedCost: roundHalala(finalEstimatedCost), actualCost: roundHalala(finalActualCost),
          supplier: req.body.supplier || null, reference: req.body.reference || null,
          sourceModule: "MANUAL", sourceKey: null, notes: req.body.notes || null
        }
      });
      await recalculateProjectCostRollups(req.params.id, stageId || null, tx);
      await logAudit("create", "ProjectCost", created.id, `Added cost ${created.code} to project ${req.params.id}`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(cost, role));
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    sendServerError(res, req, error, "Failed to add cost");
  }
});

router.delete("/:id/costs/:costId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit") || shouldMask(role, "projects")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    await withSerializableTransaction(async tx => {
      await lockProject(tx,req.params.id);
      const existing = await tx.projectCost.findUnique({ where: { id: req.params.costId } });
      if (!existing || existing.projectId !== req.params.id) throw Object.assign(new Error("Cost entry not found on this project"), { httpStatus: 404 });
      if (existing.sourceModule && existing.sourceModule !== "MANUAL") throw Object.assign(new Error(`Cannot delete system-posted cost from module '${existing.sourceModule}'. Reverse it in the originating module.`), { httpStatus: 400 });
      await projectOperation(tx,'projectCost','delete',{ where: { id: req.params.costId } });
      await recalculateProjectCostRollups(req.params.id, existing.stageId || null, tx);
      await logAudit("DELETE", "ProjectCost", existing.id, `Deleted manual cost ${existing.code}`, user || role, tx);
    });
    res.json({ success: true });
  } catch (error: any) {
    sendRouteError(res, req, error, error?.httpStatus, "Failed to delete cost entry", () => ({ error: error.httpStatus ? error.message : "Failed to delete cost entry" }));
  }
});

// Billing / Invoice Ready
router.post('/:id/billing',async(req,res)=>{
  const actor=(req as any).user;
  if((!hasPermission(actor?.role,'projects','edit')&&!hasPermission(actor?.role,'finance','create'))||shouldMask(actor?.role,'projects'))return res.status(403).json({error:'Access denied'});
  try{res.status(201).json(maskEntity(await createProjectClaim(req.params.id,req.body,actor,false,req.get('Idempotency-Key')),actor.role));}catch(error){projectError(res,error);}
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
    // The authoritative check is requestedById in assertProjectClaimApproval; audit text is a fallback for legacy rows.
    const firstAudit = reqRecord.requestedById ? null : await prisma.auditLog.findFirst({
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
    const resolvedClientId = project.client?.id || project.contract?.client?.id || null;
    const resolvedContractId = project.contract?.id || null;

    // Atomic transaction with conditional status claim
    const { updatedRecord, ir, idempotent } = await withSerializableTransaction(async (tx) => {
      await assertProjectClaimApproval(tx,req.params.reqId,user);
      const fresh = await tx.invoiceRequest.findUnique({ where: { id: req.params.reqId } });
      if (!fresh) throw projectFault("Invoice request not found", 404);
      const baseAmount = roundHalala(Number(fresh.amount) || 0);
      const vatAmount = roundHalala(baseAmount * configuredVatRate);
      const totalAmount = roundHalala(baseAmount + vatAmount);
      const hasRetentionOverride = Boolean(
        fresh.retentionOverriddenById ||
          (fresh.retentionDefaultRate !== null &&
            fresh.retentionDefaultRate !== undefined &&
            Math.abs(Number(fresh.retentionRate) - Number(fresh.retentionDefaultRate)) > 1e-6)
      );
      const claim = await tx.invoiceRequest.updateMany({
        where: { id: req.params.reqId, projectId: req.params.id, status: "PENDING" },
        data: {
          status: "APPROVED",
          approvedById: user.id,
          ...(hasRetentionOverride ? { retentionOverrideApprovedById: user.id } : {}),
        }
      });
      if (claim.count === 0) {
        const current = await tx.invoiceRequest.findUnique({ where: { id: req.params.reqId } });
        if (current?.status !== "APPROVED") throw projectFault(`Billing request is no longer pending (status ${current?.status}).`, 409);
        const existing = await tx.invoiceReadyRecord.findFirst({ where: { source_key: fresh.id } });
        return { updatedRecord: current, ir: existing, idempotent: true };
      }

      const updated = await tx.invoiceRequest.findUnique({ where: { id: req.params.reqId } });

      const existingReady = await tx.invoiceReadyRecord.findFirst({
        where: { OR: [{ source_key: fresh.id }, { source_key: fresh.code }] }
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
          irCode = `IR-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        }

        newIr = await tx.invoiceReadyRecord.create({
          data: {
            code: irCode,
            project_id: req.params.id,
            projectId: req.params.id,
            milestoneId: fresh.milestoneId || null,
            stageId: fresh.stageId || null,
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
            source_key: fresh.id,
            description: fresh.description || "Project Billing",
            total_billing: baseAmount,
            vatAmount,
            totalAmount
          }
        });
      }

      if (fresh.milestoneId) {
        await tx.milestone.updateMany({
          where: { id: fresh.milestoneId },
          data: { invoiceStatus: "INVOICE_READY" }
        });
      }
      if (fresh.stageId) {
        await tx.stage.updateMany({
          where: { id: fresh.stageId },
          data: { invoiceRequestStatus: "APPROVED" }
        });
      }
      await tx.claimQuantityReservation.updateMany({
        where: { invoiceRequestId: fresh.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED"] } },
        data: { status: "CERTIFIED" },
      });

      const overrideAuditSuffix = hasRetentionOverride
        ? ` (Approved retention override: default ${fresh.retentionDefaultRate ?? 10}% -> ${fresh.retentionRate}%${fresh.retentionOverrideReason ? `, reason: ${fresh.retentionOverrideReason}` : ""})`
        : "";
      await logAudit("UPDATE", "Project", req.params.id, `Billing request ${fresh.code} approved. Invoice Ready ${newIr.code} generated.${overrideAuditSuffix}`, user || role, tx);
      await logAudit("approve", "InvoiceRequest", fresh.id, `Billing request approved by ${role}${overrideAuditSuffix}`, user || role, tx);

      return { updatedRecord: updated, ir: newIr, idempotent: false };
    });

    res.json(maskEntity({ reqRecord: updatedRecord, ir, invoiceReadyRecord: ir, ...(idempotent ? { idempotent: true } : {}) }, role));
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Failed to approve billing:", error);
    sendServerError(res, req, error, "Failed to approve billing");
  }
});

// FIDIC Red Book Cumulative Interim Payment Certificate (IPC) Engine
router.post('/:id/ipc',projectIpcHandler());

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
      if(reqRecord.projectId) {
        const lockedProj = await lockProject(tx, reqRecord.projectId, false);
        if (lockedProj.status === "ARCHIVED" && reqRecord.requestType !== "RETENTION_RELEASE") {
          throw Object.assign(new Error("Archived projects only allow retention release claim decisions."), { httpStatus: 409 });
        }
      }
      const currentState=await tx.invoiceRequest.findUnique({where:{id:reqRecord.id}});
      if(currentState.status!=='PENDING')throw Object.assign(new Error('Claim was reviewed concurrently.'),{httpStatus:409});
      const rec = await tx.invoiceRequest.update({
        where: { id: reqRecord.id },
        data: {
          status: "REJECTED",
          description: reason && !String(reqRecord.description || "").includes(reason)
            ? `${reqRecord.description || "Billing Request"} [Rejected: ${reason}]`
            : reqRecord.description
        }
      });
      await releaseRejectedClaim(tx,reqRecord,user);
      await logAudit("reject", "InvoiceRequest", reqRecord.id, `Rejected billing request ${reqRecord.code}: ${reason}`, user || role, tx);
      await logAudit("UPDATE", "Project", req.params.id, `Billing request ${reqRecord.code} rejected: ${reason}`, user || role, tx);
      return rec;
    });
    res.json(maskEntity(updated, role));
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Failed to reject billing request:", error);
    sendServerError(res, req, error, "Failed to reject billing request");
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
      <div class="meta-row"><div class="meta-label">Certificate Date / تاريخ المستخلص</div><div class="meta-val">${accountingDate(claim.createdAt)} • Progress: ${Number(claim.progressPercent || project.progress || 0).toFixed(1)}%</div></div>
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
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Failed to generate IPC PDF:", error);
    sendServerError(res, req, error, "Failed to generate IPC PDF");
  }
});

// Amendments (Wave P4: 3-Dimensional Variation Orders — Commercial Value + Budget Revision + EOT Schedule)
router.post("/:id/amendments", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "edit") || shouldMask(role, "projects")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) return res.status(404).json({ error: "Project not found" });

    const { type, description, valueChange, budgetChange, timeExtensionDays, targetStageId, budgetCategory, reason, effectiveDate } = req.body;
    const parsedChange = valueChange === undefined || valueChange === "" ? 0 : Number(valueChange);
    const parsedBudgetChange = budgetChange === undefined || budgetChange === "" ? 0 : Number(budgetChange);
    const parsedEotDays = timeExtensionDays === undefined || timeExtensionDays === "" ? 0 : parseInt(String(timeExtensionDays), 10);
    if (!Number.isFinite(parsedChange) || !Number.isSafeInteger(Math.round(parsedChange * 100))) {
      return res.status(400).json({ error: "valueChange must be a valid number" });
    }
    if (!Number.isFinite(parsedBudgetChange) || !Number.isSafeInteger(Math.round(parsedBudgetChange * 100))) {
      return res.status(400).json({ error: "budgetChange must be a valid number" });
    }
    if (!Number.isFinite(parsedEotDays) || Math.abs(parsedEotDays) > 3650) {
      return res.status(400).json({ error: "timeExtensionDays must be a valid integer between -3650 and 3650" });
    }

    let resolvedStageId: string | null = null;
    if (targetStageId) {
      const stg = await prisma.stage.findFirst({ where: { id: String(targetStageId), milestone: { projectId: req.params.id } } });
      if (!stg) return res.status(400).json({ error: "targetStageId does not belong to this project." });
      resolvedStageId = stg.id;
    }

    const code = await generateCode("PAMD", "ProjectAmendment");

    const amd = await prisma.projectAmendment.create({
      data: {
        projectId: req.params.id,
        code,
        type: type || "VARIATION_ORDER",
        description: description || "Project Amendment",
        valueChange: roundHalala(parsedChange),
        budgetChange: roundHalala(parsedBudgetChange),
        timeExtensionDays: parsedEotDays,
        targetStageId: resolvedStageId,
        budgetCategory: budgetCategory ? normalizeCostCategory(budgetCategory) : null,
        reason,
        effectiveDate: effectiveDate ? validDate(effectiveDate, "effectiveDate") : null,
        status: "PENDING",
      },
    });

    await logAudit("CREATE", "ProjectAmendment", amd.id, `Amendment ${code} requested (Contract Δ ${amd.valueChange}, Budget Δ ${amd.budgetChange}, EOT ${amd.timeExtensionDays}d)`, user || role);
    await logAudit("CREATE", "Project", req.params.id, `Amendment ${code} requested for ${amd.valueChange}`, user || role);
    res.status(201).json(maskEntity(amd, role));
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    sendServerError(res, req, error, "Failed to create amendment");
  }
});

router.post("/:id/amendments/:amdId/approve", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "projects", "approve") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Insufficient permissions to approve project amendments." });
  }

  try {
    const existingAmd = await prisma.projectAmendment.findUnique({ where: { id: req.params.amdId } });
    if (!existingAmd) return res.status(404).json({ error: "Amendment not found" });
    if (existingAmd.projectId !== req.params.id) {
      return res.status(400).json({ error: "Cross-project violation: Amendment does not belong to the specified project" });
    }
    if (existingAmd.status === "APPROVED") {
      return res.json({ ...maskEntity(existingAmd, role), idempotent: true });
    }

    const approved = await approveVariationOrder3D(req.params.id, req.params.amdId, user || role);
    res.json(maskEntity({
      ...approved.amendment,
      appliedImpacts: shouldMask(role, "projects") ? "Restricted" : approved.appliedImpacts,
    }, role));
  } catch (error: any) {
    if (error?.httpStatus || error?.statusCode) return projectError(res, error);
    sendServerError(res, req, error, "Failed to approve amendment");
  }
});

router.get("/:id/amendments/:amdId/print-pdf", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const [project, amendment] = await Promise.all([
      prisma.project.findUnique({
        where: { id: req.params.id },
        include: { client: true, contract: { include: { client: true } } },
      }),
      prisma.projectAmendment.findUnique({ where: { id: req.params.amdId } }),
    ]);
    if (!project || !amendment || amendment.projectId !== project.id) {
      return res.status(404).json({ error: "Variation Order not found on this project." });
    }
    const html = renderVariationOrderPdfHtml(project, amendment, shouldMask(role, "projects"));
    const pdfBuffer = await generatePdfFromHtml(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${amendment.code}.pdf"`);
    res.send(pdfBuffer);
  } catch (error: any) {
    sendServerError(res, req, error, "Failed to generate Variation Order PDF");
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
    const updated=await withSerializableTransaction(async tx=>{
      await lockProject(tx,req.params.id);
      const changed=await tx.projectAmendment.updateMany({where:{id:existingAmd.id,status:'PENDING'},data:{status:'REJECTED',reason,approvedBy:formatAuditUser(user||role)}});
      if(changed.count!==1)throw Object.assign(new Error('Amendment was reviewed concurrently.'),{httpStatus:409});
      await logAudit('REJECT','ProjectAmendment',existingAmd.id,`Rejected ${existingAmd.code}: ${reason}`,user||role,tx);
      await logAudit('UPDATE','Project',req.params.id,`Rejected ${existingAmd.code}: ${reason}`,user||role,tx);
      return tx.projectAmendment.findUnique({where:{id:existingAmd.id}});
    });
    res.json(maskEntity(updated, role));
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    sendServerError(res, req, error, "Failed to reject amendment");
  }
});

// ============================================================================
// Wave P4: Bill of Quantities (BOQ) & Quantity Measurement Valuation Routes
// ============================================================================

router.get("/:id/boq", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const data = await listProjectBoq(prisma, req.params.id);
    const maskFin = shouldMask(role, "projects");
    if (maskFin) {
      return res.json({
        items: data.items.map((it: any) => ({
          ...it,
          unitRate: "Restricted",
          contractAmount: "Restricted",
          estimatedUnitCost: "Restricted",
          measuredValue: "Restricted",
          certifiedValue: "Restricted",
          estimatedCostTotal: "Restricted",
        })),
        summary: {
          ...data.summary,
          totalContractAmount: "Restricted",
          totalMeasuredValue: "Restricted",
          totalCertifiedValue: "Restricted",
          totalEstimatedCost: "Restricted",
        },
      });
    }
    res.json(data);
  } catch (error: any) {
    if (error?.httpStatus) return projectError(res, error);
    sendServerError(res, req, error, "Failed to load project BOQ");
  }
});

router.post("/:id/boq", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    const created = await createBoqItem(prisma, req.params.id, req.body, actor);
    res.status(201).json(maskEntity(created, actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.put("/:id/boq/:itemId", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    const updated = await updateBoqItem(req.params.id, req.params.itemId, req.body, actor);
    res.json(maskEntity(updated, actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.delete("/:id/boq/:itemId", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.json(await deleteBoqItem(req.params.id, req.params.itemId, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/boq/:itemId/measure", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit") || shouldMask(actor?.role, "projects")) return res.status(403).json({ error: "Access denied" });
  try {
    const result = await recordBoqMeasurement(req.params.id, req.params.itemId, req.body, actor);
    res.status(201).json(maskEntity(result, actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/boq/generate-ipc", async (req, res) => {
  const actor = (req as any).user;
  if ((!hasPermission(actor?.role, "projects", "edit") && !hasPermission(actor?.role, "finance", "create")) || shouldMask(actor?.role, "projects")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const result = await generateIpcFromBoq(prisma, req.params.id, req.body, actor, req.get("Idempotency-Key"));
    res.status(201).json(maskEntity(result, actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

// Earned Value Management (EVM) & 4-Column Project Cost Control Analytics (Wave P4)
router.get("/:id/analytics", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "reports", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const ledger = await computeProjectCostControlLedger(prisma, req.params.id);
    if (!ledger) return res.status(404).json({ error: "Project not found" });

    const maskFin = shouldMask(role, "projects");
    const m = <T,>(val: T): T | "Restricted" => (maskFin ? "Restricted" : val);

    const byCategory = Object.entries(ledger.byCategory).map(([category, row]) => ({
      category,
      estimated: m(row.estimated),
      committed: m(row.committed),
      actual: m(row.actual),
      eac: m(row.eac),
      variance: m(row.variance),
    }));
    const bySource = Object.entries(ledger.bySource).map(([sourceModule, row]) => ({
      sourceModule,
      entries: row.count,
      actual: m(row.actual),
    }));

    res.json({
      billingModel: ledger.billingModel,
      progress: {
        physicalProgress: ledger.evm.physicalProgress,
        approvedProgress: ledger.evm.certifiedProgress,
        plannedProgress: ledger.evm.plannedProgress,
        forecastBasis: "Indicative linear elapsed-date plan; certified progress only",
        spi: ledger.evm.spi,
        cpi: m(ledger.evm.cpi),
        scheduleHealth: ledger.evm.scheduleHealth,
        costHealth: m(ledger.evm.costHealth),
        overallHealth: m(ledger.evm.overallHealth),
      },
      evm: {
        forecastBasis:
          String(ledger.evm.forecastBasis || "").endsWith("_FORECAST_RECORD")
            ? "Recorded project forecast"
            : "Committed exposure & CPI forecast",
        originalContractValue: m(ledger.originalContractValue),
        approvedVoDelta: m(ledger.approvedVoDelta),
        approvedVoBudgetDelta: m(ledger.approvedVoBudgetDelta),
        contractValue: m(ledger.currentContractValue),
        bac: m(ledger.evm.bac),
        pv: m(ledger.evm.pv),
        ev: m(ledger.evm.ev),
        ac: m(ledger.evm.ac),
        sv: m(ledger.evm.sv),
        cv: m(ledger.evm.cv),
        svPct: ledger.evm.svPct,
        cvPct: m(ledger.evm.cvPct),
        spi: ledger.evm.spi,
        cpi: m(ledger.evm.cpi),
        eac: m(ledger.evm.eac),
        etc: m(ledger.evm.etc),
        vac: m(ledger.evm.vac),
        tcpi: m(ledger.evm.tcpi),
        scheduleHealth: ledger.evm.scheduleHealth,
        costHealth: m(ledger.evm.costHealth),
        overallHealth: m(ledger.evm.overallHealth),
        projectedMargin: m(ledger.evm.projectedGrossMargin),
        projectedMarginPct: m(ledger.evm.projectedMarginPct),
        totalInvoiced: m(ledger.billingPosition.totalInvoiced),
        totalApprovedUninvoiced: m(ledger.billingPosition.totalApprovedUninvoiced),
        totalRetentionHeld: m(ledger.billingPosition.totalRetentionHeld),
        unbilledEarnedValue: m(ledger.billingPosition.unbilledEarnedValue),
      },
      costControl: {
        budget: m(ledger.costControl.budget),
        committed: m(ledger.costControl.committed),
        actual: m(ledger.costControl.actual),
        totalExposure: m(ledger.costControl.totalExposure),
        remainingBudget: m(ledger.costControl.remainingBudget),
        eac: m(ledger.costControl.eac),
        vac: m(ledger.costControl.vac),
        commitmentsBreakdown: {
          smrOpenCommitment: m(ledger.costControl.commitmentsBreakdown.smrOpenCommitment),
          directPoOpenCommitment: m(ledger.costControl.commitmentsBreakdown.directPoOpenCommitment),
          fleetOpenCommitment: m(ledger.costControl.commitmentsBreakdown.fleetOpenCommitment),
          subcontractOpenCommitment: m(ledger.costControl.commitmentsBreakdown.subcontractOpenCommitment),
        },
      },
      billingPosition: {
        totalInvoiced: m(ledger.billingPosition.totalInvoiced),
        totalApprovedUninvoiced: m(ledger.billingPosition.totalApprovedUninvoiced),
        totalProgressCertified: m(ledger.billingPosition.totalProgressCertified),
        totalRetentionHeld: m(ledger.billingPosition.totalRetentionHeld),
        totalRetentionReleased: m(ledger.billingPosition.totalRetentionReleased),
        totalAdvancesBilled: m(ledger.billingPosition.totalAdvancesBilled),
        totalAdvancesRecovered: m(ledger.billingPosition.totalAdvancesRecovered),
        netAdvanceBalance: m(ledger.billingPosition.netAdvanceBalance),
        unbilledEarnedValue: m(ledger.billingPosition.unbilledEarnedValue),
        boqTotalContract: m(ledger.billingPosition.boqTotalContract),
        boqCertifiedValue: m(ledger.billingPosition.boqCertifiedValue),
      },
      byCategory,
      bySource,
    });
  } catch (error: any) {
    if(error?.httpStatus)return projectError(res,error);
    console.error("Failed to compute project analytics:", error);
    sendServerError(res, req, error, "Failed to compute project analytics");
  }
});

// ============================================================================
// Wave P5: Subcontractor Management (Agreements, IPCs, Backcharges) & IFRS 15 WIP
// ============================================================================

// Replace every numeric money field with the placeholder; ids, status, dates and text are kept.
const subcontractMoneyFields = /amount|value|retention|payable|deduct|total|cost|certified|net|gross|vat/i;
function maskSubcontractMoney(row: any) {
  if (!row || typeof row !== "object") return row;
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "number" && subcontractMoneyFields.test(k) ? "Restricted" : v]));
}

router.get("/:id/subcontracts", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const data = await listProjectSubcontracts(prisma, req.params.id);
    if (shouldMask(role, "projects")) {
      return res.json({
        subcontracts: data.subcontracts.map((s: any) => ({
          ...s,
          contractValue: "Restricted",
          certifiedToDate: "Restricted",
          retentionHeld: "Restricted",
          openBackcharges: "Restricted",
          remainingCommitment: "Restricted",
          ...(Array.isArray(s.ipcs) ? { ipcs: s.ipcs.map(maskSubcontractMoney) } : {}),
          ...(Array.isArray(s.backcharges) ? { backcharges: s.backcharges.map(maskSubcontractMoney) } : {}),
        })),
        summary: {
          count: data.summary.count,
          totalContractValue: "Restricted",
          totalCertified: "Restricted",
          totalRemainingCommitment: "Restricted",
          totalRetentionHeld: "Restricted",
        },
      });
    }
    res.json(data);
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/subcontracts", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(maskEntity(await createSubcontract(req.params.id, req.body, actor), actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/subcontracts/:subId/backcharges", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(maskEntity(await createSubcontractBackcharge(req.params.id, req.params.subId, req.body, actor), actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/subcontracts/:subId/ipcs", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit") && !hasPermission(actor?.role, "finance", "create")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.status(201).json(maskEntity(await createSubcontractIpc(req.params.id, req.params.subId, req.body, actor), actor.role));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/subcontract-ipcs/:ipcId/approve", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "finance", "approve") && !hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Approval authority required." });
  }
  try {
    res.json(maskEntity(await approveSubcontractIpc(req.params.id, req.params.ipcId, actor), actor.role));
  } catch (error: any) {
    if (error?.statusCode || error?.httpStatus) {
      return sendRouteError(res, req, error, error?.statusCode || error?.httpStatus, "Unable to complete the request.", () => ({ error: error.message, ...(error.code ? { code: error.code } : {}) }));
    }
    projectError(res, error);
  }
});

router.get("/:id/wip-runs", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where = { projectId: req.params.id };
    const [rawRuns, total] = await Promise.all([
      prisma.projectWipRun.findMany({
        where,
        orderBy: [{ periodMonth: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.projectWipRun.count({ where }),
    ]);
    const { items: runs } = applyPaginationHeaders(res, rawRuns, pagination.limit, total);
    res.json(shouldMask(role, "projects") ? runs.map((r) => ({ ...r, contractValue: "Restricted", earnedRevenueToDate: "Restricted", billedRevenueToDate: "Restricted", wipAmount: "Restricted" })) : runs);
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/wip-runs", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied: Finance approval authority required for IFRS 15 WIP GL recognition." });
  }
  try {
    res.status(201).json(maskEntity(await runProjectWipRecognition(req.params.id, req.body, actor), actor.role));
  } catch (error: any) {
    if (error?.statusCode || error?.httpStatus) {
      return sendRouteError(res, req, error, error?.statusCode || error?.httpStatus, "Unable to complete the request.", () => ({ error: error.message, ...(error.code ? { code: error.code } : {}) }));
    }
    projectError(res, error);
  }
});

// ============================================================================
// Wave P6: Field Execution (Daily Site Reports, RFIs, Snags) & DLP / PAC / FAC
// ============================================================================

router.get("/:id/field-ops", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    res.json(await getProjectFieldOpsOverview(prisma, req.params.id));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/daily-reports", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await createDailySiteReport(req.params.id, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/rfis", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await createProjectRfi(req.params.id, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/rfis/:rfiId/answer", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit") && !hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.json(await answerProjectRfi(req.params.id, req.params.rfiId, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/snags", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit")) return res.status(403).json({ error: "Access denied" });
  try {
    res.status(201).json(await createProjectSnag(req.params.id, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.put("/:id/snags/:snagId", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "edit") && !hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.json(await updateProjectSnagStatus(req.params.id, req.params.snagId, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/dlp/pac", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Project approval authority required to issue PAC." });
  }
  try {
    res.status(201).json(await issuePacCertificate(req.params.id, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.post("/:id/dlp/fac", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Project approval authority required to issue FAC." });
  }
  try {
    res.status(201).json(await issueFacCertificate(req.params.id, req.body, actor));
  } catch (error: any) {
    projectError(res, error);
  }
});

router.get("/:id/dlp/print-pdf", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const certType = String(req.query.type || "PAC").trim().toUpperCase() === "FAC" ? "FAC" : "PAC";
    const [project, dlp] = await Promise.all([
      prisma.project.findUnique({
        where: { id: req.params.id },
        include: { client: true, contract: { include: { client: true } } },
      }),
      prisma.projectDlpRecord.findUnique({ where: { projectId: req.params.id } }),
    ]);
    if (!project) return res.status(404).json({ error: "Project not found" });
    if (!dlp) return res.status(404).json({ error: "No PAC/FAC Handover Certificate has been issued for this project yet." });
    if (certType === "FAC" && dlp.status !== "FAC_ISSUED") {
      return res.status(409).json({ error: "Final Acceptance Certificate (FAC) has not been issued yet." });
    }
    const html = renderHandoverCertificatePdfHtml(project, dlp, certType, shouldMask(role, "projects"));
    const pdfBuffer = await generatePdfFromHtml(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${project.code}-${certType}.pdf"`);
    res.send(pdfBuffer);
  } catch (error: any) {
    sendServerError(res, req, error, "Failed to generate Handover Certificate PDF");
  }
});

export default router;
