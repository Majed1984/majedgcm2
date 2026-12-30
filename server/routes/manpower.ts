import { isPublicServerError, sendRouteError, sendServerError } from "../lib/http-runtime";
import {dispatchEligibility,requireCrewEligibility} from "../services/dispatch-eligibility";
import { attendanceHours } from "../services/payroll-calendar";
import { validSaudiIban } from "../services/payroll-identity";
import { accountingToday } from "../lib/accounting-date";

function pendingBankChange(input: any, actor: any, worker?: any) {
  const bank = input.bank_name === undefined || input.bank_name === "Restricted"
    ? worker?.bank_name ?? null : String(input.bank_name ?? "").trim() || null;
  const iban = input.iban === undefined || input.iban === "Restricted"
    ? worker?.iban ?? null : String(input.iban ?? "").replace(/\s/g, "").toUpperCase() || null;
  if (iban === (worker?.iban ?? null) && bank === (worker?.bank_name ?? null)) return {};
  if (!actor?.id || shouldMask(actor.role, "payroll_salaries") ||
      !(hasPermission(actor.role, "payroll", "edit") || hasPermission(actor.role, "hr", "edit") ||
        ["Admin", "System Admin", "MD / Executive Director"].includes(actor.role))) {
    throw Object.assign(new Error("Banking permission required"), { httpStatus: 403 });
  }
  if (iban && !validSaudiIban(iban)) throw Object.assign(new Error("Invalid Saudi IBAN"), { httpStatus: 400 });
  return { pendingIban: iban, pendingIbanBankName: bank, pendingIbanRequestedAt: new Date(), pendingIbanRequestedById: actor.id };
}
import { datedCrewMember } from "../services/crew-dates";
import {createManpowerTimesheet, assertUnclaimedManpowerWork, lockManpowerWork} from '../services/manpower-timesheets';
import {recalculateCosts, lockProject} from '../services/project-controls';
import {projectOperation} from '../services/project-operation';
import { effectiveProjectTimeWhere } from "../services/project-time-state";
import crypto from "crypto";
import { format } from "date-fns";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, sendNotification, notifyApproverRoles, ai, Type, getSystemSettings, roundHalala, escapeHtml, withSerializableTransaction, isUniqueConstraintViolation, formatAuditUser, isSameActor, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { APPROVAL_ROUTING_MATRIX } from "../../src/lib/approvalRouting";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { calculateSaudiGosi, calculateSaudiEosb } from "../services/saudi-payroll-engine";
import { computeKsaWorkerRates, computeTimesheetWorkerBurdenedCost } from "../modules/manpower/manpower-economics.service";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import {
  syncWorkerIqamaFromCerts,
  normalizeCheckpointStatus,
  computeMobilizationReadiness,
} from "../modules/manpower/manpower-compliance.service";
import { checkWorkerCrossModuleAvailability } from "../modules/manpower/manpower-availability.service";
import {
  listManpowerVendorAccruals,
  accrueSubcontractedTimesheet,
  listGosiRemittances,
  createAndPayGosiRemittance,
  listFinalSettlements,
  createFinalSettlement,
  approveFinalSettlement,
  payFinalSettlement,
  listCampsWithOccupancy,
  createCamp,
  addCampRoom,
  checkInWorkerToCamp,
  checkOutWorkerFromCamp,
  postCampCostAllocationToProject,
  getWorker360Profile,
  renderWorkerGatePassBadgePdf,
  renderDeploymentLetterPdf,
} from "../modules/manpower/manpower-enterprise.service";

const router = express.Router();

function safeManpowerError(req: any, res: any, e: any, genericMessage: string) {
  const status = Number(e?.httpStatus || e?.statusCode || 500);
  const requestId = String(req?.requestId || req?.headers?.["x-request-id"] || crypto.randomUUID());
  console.error(`[MANPOWER_ERROR][req:${requestId}] ${genericMessage}:`, e);
  if (status >= 400 && status < 500 && e?.message) {
    return sendRouteError(res, req, e, status, genericMessage, () => ({ error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.extra || {}), requestId }));
  }
  return sendServerError(res, req, e, genericMessage);
}

const MANPOWER_DOMAIN = "MANPOWER_WORKER";

// Historical operational/financial links retain identity, never an HR dossier.
function manpowerResponse(value: any): any {
  if (Array.isArray(value)) return value.map(manpowerResponse);
  if (!value || typeof value !== "object" || Object.prototype.toString.call(value) !== "[object Object]" || typeof value.toJSON === "function") return value;
  if ("personnelDomain" in value && "first_name" in value && value.personnelDomain !== MANPOWER_DOMAIN) {
    return { id: value.id, code: value.code, full_name: value.full_name, personnelDomain: value.personnelDomain, historicalRecord: true, requiresHrReview: value.personnelDomain === null };
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, manpowerResponse(item)]));
}
router.use((_req, res, next) => {
  const json = res.json.bind(res);
  res.json = ((value: any) => json(isPublicServerError(value) ? value : manpowerResponse(value))) as typeof res.json;
  next();
});

async function requireManpowerWorkers(ids: string[], db: any = prisma): Promise<void> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (!uniqueIds.length) return;
  const workers = await db.worker.findMany({ where: { id: { in: uniqueIds } }, select: { id: true, personnelDomain: true, status: true } });
  if (workers.length !== uniqueIds.length) {
    throw makeHttpError(404, "Worker not found", "WORKER_NOT_FOUND");
  }
  if (workers.some((worker: any) => worker.personnelDomain !== MANPOWER_DOMAIN)) {
    throw makeHttpError(409, "Only classified manpower workers may be selected. Company employees belong to HR; unclassified records require HR review.", "PERSONNEL_DOMAIN_MISMATCH");
  }
}

// Only new commitments require active status. Historical edits and releases must remain possible.
async function lockCrewWorkers(tx: any, incoming: string[], outgoing: string[] = []) {
  const ids = [...new Set([...incoming, ...outgoing])].sort();
  if (!ids.length || ids.length > 100 || ids.some(id => typeof id !== "string" || !id.trim()) ||
      ids.length !== incoming.length + outgoing.length) {
    throw makeHttpError(400, "Select distinct workers.", "INVALID_WORKERS");
  }
  for (const id of ids) await tx.worker.updateMany({ where: { id }, data: { id } });
  await requireManpowerWorkers(ids, tx);
  const unavailable = await tx.worker.findFirst({
    where: { id: { in: incoming }, status: { notIn: ["ACTIVE", "Active", "MOBILIZED", "STANDBY", "AVAILABLE"] } }, select: { code: true }
  });
  if (unavailable) throw makeHttpError(409, "Only active manpower workers can be assigned.", "WORKER_NOT_ASSIGNABLE");
}

async function checkCrewPlacement(tx: any, workerId: string, group: any, previous?: any) {
  if (!group || ["CLOSED", "CANCELLED", "COMPLETED", "RELEASED", "DEMOBILIZED"].includes(group.status))
    throw makeHttpError(409, "Select an open deployment group.", "GROUP_CLOSED");
  const startDate = new Date();
  const availability = await checkWorkerCrossModuleAvailability(tx, workerId, {
    excludeDeploymentGroupId: previous?.deployment_group_id, startDate,
    endDate: group.planned_end_date > startDate ? group.planned_end_date : startDate
  });
  if (!availability.available) throw makeHttpError(409, availability.details || "Worker is unavailable.", "WORKER_ALREADY_COMMITTED",
    { conflictSource: availability.source, conflictCode: availability.code, workerId });
  const other = await tx.workerAssignment.findFirst({ where: {
    worker_id: workerId, status: { in: ["ACTIVE", "RESERVED", "MOBILIZED", "DEPLOYED"] },
    ...(previous?.worker_assignment_id ? { id: { not: previous.worker_assignment_id } } : {})
  } });
  if (other) throw makeHttpError(409, "Release the existing assignment first.", "WORKER_ALREADY_DEPLOYED");
}

// Enforce domain ownership before any route-specific mutation. Financial history
// GETs retain their existing authorization and records; new operational selections
// cannot reuse a company employee or an unclassified legacy worker.
router.use(async (req, res, next) => {
  const role = (req as any).user?.role;
  // Statutory GOSI Remittances & Final Settlements apply across both Manpower & Company Employee domains
  if (req.path.startsWith("/final-settlements") || req.path.startsWith("/gosi-remittances")) return next();
  if (!["view", "create", "edit", "approve"].some(action => hasPermission(role, "manpower", action))) return next();
  try {
    const directWorker = req.path.match(/^\/workers\/([^/]+)(?:\/|$)/);
    const crewWorker = req.path.match(/^\/deployment-groups\/[^/]+\/workers\/([^/]+)\/(?:replace|transfer)$/);
    const cert = req.path.match(/^\/certifications\/([^/]+)$/);
    if (directWorker) {
      const worker = await prisma.worker.findFirst({ where: { id: decodeURIComponent(directWorker[1]), personnelDomain: MANPOWER_DOMAIN }, select: { id: true } });
      if (!worker) return res.status(404).json({ error: "Worker not found", code: "WORKER_NOT_FOUND" });
    }
    if (cert) {
      const certificate = await prisma.workerCertification.findFirst({ where: { id: decodeURIComponent(cert[1]), worker: { personnelDomain: MANPOWER_DOMAIN } }, select: { id: true } });
      if (!certificate) return res.status(404).json({ error: "Certification not found" });
    }
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const workerIds: string[] = [];
    const assignmentIds: string[] = [];
    const collect = (value: any, depth = 0) => {
      if (!value || typeof value !== "object" || depth > 20) return;
      if (Array.isArray(value)) { value.forEach(item => collect(item, depth + 1)); return; }
      for (const [key, entry] of Object.entries(value)) {
        if (["worker_id", "workerId", "replacement_worker_id"].includes(key) && typeof entry === "string") workerIds.push(entry);
        if (["worker_ids", "workerIds"].includes(key) && Array.isArray(entry)) workerIds.push(...entry.filter(id => typeof id === "string"));
        if (["worker_assignment_id", "assignment_id"].includes(key) && typeof entry === "string") assignmentIds.push(entry);
        collect(entry, depth + 1);
      }
    };
    collect(req.body);
    if (crewWorker) workerIds.push(decodeURIComponent(crewWorker[1]));
    if (assignmentIds.length) {
      const assignments = await prisma.workerAssignment.findMany({ where: { id: { in: assignmentIds } }, select: { worker_id: true } });
      workerIds.push(...assignments.map(item => item.worker_id));
    }
    const mobilization = req.path.match(/^\/mobilizations\/([^/]+)$/);
    if (mobilization) {
      const item = await prisma.mobilizationRecord.findUnique({ where: { id: decodeURIComponent(mobilization[1]) }, include: { worker_assignment: { select: { worker_id: true } } } });
      if (item?.worker_assignment) workerIds.push(item.worker_assignment.worker_id);
    }
    const bulkMobilization = req.path.match(/^\/requirements\/([^/]+)\/mobilization\/bulk$/);
    if (bulkMobilization) {
      const items = await prisma.mobilizationRecord.findMany({ where: {
        worker_assignment: { manpower_requirement_id: decodeURIComponent(bulkMobilization[1]) },
        ...(Array.isArray(req.body?.selectedIds) && req.body.selectedIds.length ? { id: { in: req.body.selectedIds } } : {}),
      }, include: { worker_assignment: { select: { worker_id: true } } } });
      workerIds.push(...items.flatMap(item => item.worker_assignment ? [item.worker_assignment.worker_id] : []));
    }
    const groupAction = req.path.match(/^\/deployment-groups\/([^/]+)\/(?:activate|dispatch|mobilize|attendance|generate-outputs)$/);
    const isTimesheetWrite = /^(?:\/requirements\/[^/]+)?\/(?:group-timesheets|timesheets)(?:\/[^/]+(?:\/approve)?)?$/.test(req.path);
    let groupId = groupAction ? decodeURIComponent(groupAction[1]) : (isTimesheetWrite || req.path === "/attendance" ? req.body?.deployment_group_id : null);
    if (isTimesheetWrite && !groupId) {
      const existingId = req.path.match(/^\/(?:group-timesheets|timesheets)\/([^/]+)/)?.[1];
      if (existingId) groupId = (await prisma.groupTimesheet.findUnique({ where: { id: decodeURIComponent(existingId) }, select: { deployment_group_id: true } }))?.deployment_group_id;
      const requirementId = req.path.match(/^\/requirements\/([^/]+)\/timesheets$/)?.[1] || req.body?.manpower_requirement_id;
      if (requirementId && !groupId) {
        const assignments = await prisma.workerAssignment.findMany({ where: { manpower_requirement_id: requirementId, status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] } }, select: { worker_id: true } });
        workerIds.push(...assignments.map(item => item.worker_id));
      }
    }
    if (groupId) {
      const members = await prisma.deploymentGroupWorker.findMany({ where: { deployment_group_id: groupId, status: "ACTIVE" }, select: { worker_id: true } });
      workerIds.push(...members.map(item => item.worker_id));
    }
    await requireManpowerWorkers(workerIds);
    next();
  } catch (error: any) {
    if (error?.httpStatus) return sendRouteError(res, req, error, error?.httpStatus, "Unable to complete the request.", () => ({ error: error.message, code: error.code }));
    next(error);
  }
});

function isPostgresUrl(): boolean {
  const url = process.env.DATABASE_URL || "";
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function makeHttpError(
  httpStatus: number,
  message: string,
  code: string,
  extra?: Record<string, any>
): Error & { httpStatus: number; code: string; extra?: Record<string, any> } {
  const err = new Error(message) as Error & {
    httpStatus: number;
    code: string;
    extra?: Record<string, any>;
  };
  err.httpStatus = httpStatus;
  err.code = code;
  if (extra) err.extra = extra;
  return err;
}

function getAuthenticatedActor(req: any) {
  const u = req?.user;
  return {
    id: u?.id || undefined,
    email: u?.email || undefined,
    name: u?.name || undefined,
    role: u?.role || undefined,
  };
}

function generateCollisionSafeCode(prefix: string): string {
  const stamp = format(new Date(), "yyyyMMdd");
  const suffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}-${stamp}-${suffix}`;
}

function parseNonNegativeFiniteHour(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

const EDITABLE_TIMESHEET_STATUSES = new Set([
  "DRAFT",
  "PENDING_VERIFICATION",
  "SUBMITTED",
  "UNDER_REVIEW",
  "SENT_BACK",
  "CLIENT_SIGNED",
]);

const ALLOWED_TIMESHEET_UPDATE_STATUSES = new Set([
  "DRAFT",
  "PENDING_VERIFICATION",
  "SUBMITTED",
  "UNDER_REVIEW",
  "SENT_BACK",
  "CLIENT_SIGNED",
  "APPROVED",
  "REJECTED",
]);




function computeWorkerEffectiveRates(worker: any): { regularRate: number; overtimeRate: number; holidayRate: number } {
  const r = computeKsaWorkerRates(worker);
  return { regularRate: r.regularRate, overtimeRate: r.overtimeRate, holidayRate: r.holidayRate };
}

async function recomputeRequirementLineCounters(tx: any, lineId: string) {
  const line = await tx.manpowerRequirementLine.findUnique({ where: { id: lineId } });
  if (!line) return;
  const [assignedCount, mobilizedCount] = await Promise.all([
    tx.workerAssignment.count({
      where: { manpower_requirement_line_id: lineId, status: { in: ["RESERVED", "ACTIVE", "MOBILIZED", "DEPLOYED"] } }
    }),
    tx.workerAssignment.count({
      where: { manpower_requirement_line_id: lineId, status: { in: ["MOBILIZED", "DEPLOYED", "ACTIVE"] } }
    }),
  ]);
  const reqQty = Math.max(1, Number(line.required_quantity || 1));
  const remaining = Math.max(0, reqQty - assignedCount);
  const fulfilment = Math.min(100, Math.round((assignedCount / reqQty) * 100));
  const mobPct = Math.min(100, Math.round((mobilizedCount / reqQty) * 100));
  await tx.manpowerRequirementLine.update({
    where: { id: lineId },
    data: {
      assigned_quantity: assignedCount,
      mobilized_quantity: mobilizedCount,
      active_quantity: mobilizedCount,
      remaining_quantity: remaining,
      fulfilment_percentage: fulfilment,
      mobilization_percentage: mobPct,
    }
  });
}

function computeCertStatus(expiryDate: Date | string | null | undefined, explicitStatus?: string | null): string {
  const upper = String(explicitStatus || "").toUpperCase();
  if (upper === "REVOKED" || upper === "PENDING") return upper;
  if (!expiryDate) return upper || "VALID";
  const exp = new Date(expiryDate);
  if (Number.isNaN(exp.getTime())) return upper || "VALID";
  const now = new Date();
  const daysLeft = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) return "EXPIRED";
  if (daysLeft <= 30) return "EXPIRING_SOON";
  return "VALID";
}

function summarizeWorkerCompliance(worker: any): {
  complianceStatus: "COMPLIANT" | "EXPIRING_SOON" | "NON_COMPLIANT";
  expiredCertCount: number;
  expiringSoonCertCount: number;
} {
  const certs = Array.isArray(worker?.certifications) ? worker.certifications : [];
  let expired = 0;
  let expiring = 0;
  for (const c of certs) {
    const st = computeCertStatus(c.expiryDate, c.status);
    if (st === "EXPIRED" || st === "REVOKED") expired += 1;
    else if (st === "EXPIRING_SOON") expiring += 1;
  }
  if (worker?.iqama_expiry) {
    const iqStatus = computeCertStatus(worker.iqama_expiry);
    const hasIqamaCert = certs.some((c: any) => c.certType === "IQAMA");
    if (!hasIqamaCert) {
      if (iqStatus === "EXPIRED") expired += 1;
      else if (iqStatus === "EXPIRING_SOON") expiring += 1;
    }
  }
  const complianceStatus =
    expired > 0 ? "NON_COMPLIANT" : expiring > 0 ? "EXPIRING_SOON" : "COMPLIANT";
  return { complianceStatus, expiredCertCount: expired, expiringSoonCertCount: expiring };
}

/**
 * Decoupled operational deployment status synchronization.
 * Updates Worker.deploymentStatus (BENCH | ALLOCATED | MOBILIZED | DEMOBILIZED)
 * without mutating HR Worker.status (ACTIVE | ON_LEAVE | TERMINATED).
 */
async function syncWorkerDeploymentStatus(workerIds: string | string[], tx: any = prisma): Promise<void> {
  const ids = Array.from(new Set((Array.isArray(workerIds) ? workerIds : [workerIds]).filter(Boolean)));
  for (const workerId of ids) {
    const [activeDgws, activeAsgs] = await Promise.all([
      tx.deploymentGroupWorker.findMany({
        where: { worker_id: workerId, status: "ACTIVE" },
        include: { deployment_group: { select: { status: true } } },
      }),
      tx.workerAssignment.findMany({
        where: { worker_id: workerId, status: { in: ["RESERVED", "ACTIVE", "MOBILIZED", "DEPLOYED"] } },
        select: { status: true },
      }),
    ]);

    let nextDeploymentStatus = "BENCH";
    const isMobilized =
      activeDgws.some((d: any) => ["ACTIVE", "MOBILIZED"].includes(String(d.deployment_group?.status || "").toUpperCase())) ||
      activeAsgs.some((a: any) => ["MOBILIZED", "DEPLOYED"].includes(String(a.status || "").toUpperCase()));

    if (isMobilized) {
      nextDeploymentStatus = "MOBILIZED";
    } else if (activeDgws.length > 0 || activeAsgs.length > 0) {
      nextDeploymentStatus = "ALLOCATED";
    }

    await tx.worker.updateMany({
      where: { id: workerId, personnelDomain: MANPOWER_DOMAIN },
      data: { deploymentStatus: nextDeploymentStatus },
    });
  }
}


  router.get("/dashboard", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const requirements = await prisma.manpowerRequirement.groupBy({
        by: ['status'],
        _count: { _all: true }
      });
      const reqStatusCount = (status) => requirements.find(r => r.status === status)?._count?._all || 0;

      const linesAggr = await prisma.manpowerRequirementLine.aggregate({
        _sum: {
          required_quantity: true,
          assigned_quantity: true,
          mobilized_quantity: true,
          active_quantity: true,
          remaining_quantity: true
        }
      });

      const timesheets = await prisma.groupTimesheet.groupBy({
        by: ['status'],
        _count: { _all: true }
      });
      const tsStatusCount = (status) => timesheets.find(t => t.status === status)?._count?._all || 0;

      const payrollReadyCount = await prisma.payrollReadyRecord.count({ where: { status: "PENDING" } });
      const invoiceReadyAggr = await prisma.invoiceReadyRecord.aggregate({
        where: { status: "PENDING" },
        _sum: { billing_amount: true }
      });

      const mobilizationIssues = await prisma.mobilizationRecord.count({ where: { status: "BLOCKED" } });
      const settings = await getSystemSettings();
      const warningDays = Number(settings.iqamaExpiryWarningDays ?? 30);
      const alertCutoff = new Date();
      alertCutoff.setDate(alertCutoff.getDate() + warningDays);
      const documentAlerts = await prisma.worker.count({
        where: {
          personnelDomain: MANPOWER_DOMAIN,
          status: { notIn: ["TERMINATED", "INACTIVE", "EXITED"] },
          OR: [
            { iqama_expiry: { lte: alertCutoff } },
            { passport_expiry: { lte: alertCutoff } },
          ]
        }
      });

      res.json({
        stats: {
          openRequirements: reqStatusCount("DRAFT") + reqStatusCount("PENDING_APPROVAL"),
          pendingApproval: reqStatusCount("PENDING_APPROVAL"),
          approvedRequirements: reqStatusCount("APPROVED"),
          inStaffing: reqStatusCount("RESOURCE_MATCHING"),
          mobilizing: reqStatusCount("MOBILIZING"),
          activeRequirements: reqStatusCount("ACTIVE"),
          closing: reqStatusCount("CLOSING"),
          completed: reqStatusCount("COMPLETED"),

          totalRequired: linesAggr._sum.required_quantity || 0,
          totalAssigned: linesAggr._sum.assigned_quantity || 0,
          totalMobilized: linesAggr._sum.mobilized_quantity || 0,
          totalActive: linesAggr._sum.active_quantity || 0,
          remainingVacancies: linesAggr._sum.remaining_quantity || 0,

          timesheetsPending:
            tsStatusCount("PENDING_VERIFICATION") +
            tsStatusCount("UNDER_REVIEW") +
            tsStatusCount("SUBMITTED") +
            tsStatusCount("CLIENT_SIGNED"),
          timesheetsApproved: tsStatusCount("APPROVED"),
          payrollReadyCount,
          invoiceReadyValue: shouldMask(role, "finance_totals") ? "Restricted" : (invoiceReadyAggr._sum.billing_amount || 0),
          
          mobilizationIssues,
          documentAlerts
        },
        recentRequirements: maskEntity(await prisma.manpowerRequirement.findMany({
          take: 5,
          orderBy: { created_at: 'desc' },
          include: { client: true, project: true }
        }), role),
        recentAssignments: maskEntity(await prisma.workerAssignment.findMany({
          where: { worker: { personnelDomain: MANPOWER_DOMAIN } },
          take: 5,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { worker: true, deployment_group: true }
        }), role)
      });
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to load dashboard statistics");
    }
  });

  router.get("/dashboard/action-items", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    try {
      const settings = await getSystemSettings();
      const warningDays = Number(settings.iqamaExpiryWarningDays ?? 30);
      const now = new Date();
      const in30Days = new Date();
      in30Days.setDate(in30Days.getDate() + warningDays);

      const actionLimit = parsePagination(req, { defaultLimit: 100, maxLimit: 200 }).limit;

      // a. Requirements needing workers: ManpowerRequirementLine where fulfilment_percentage < 100
      const unfulfilledLines = await prisma.manpowerRequirementLine.findMany({
        where: {
          OR: [
            { fulfilment_percentage: { lt: 100 } },
            { remaining_quantity: { gt: 0 } }
          ],
          manpower_requirement: {
            status: { notIn: ["CANCELLED", "COMPLETED", "REJECTED"] }
          }
        },
        include: {
          manpower_requirement: {
            include: {
              client: { select: { id: true, name: true, code: true } },
              project: { select: { id: true, title: true, code: true } }
            }
          }
        },
        orderBy: [
          { manpower_requirement: { priority: 'asc' } },
          { manpower_requirement: { required_start_date: 'asc' } },
          { id: 'asc' }
        ],
        take: actionLimit,
      });

      const unfulfilledRequirements = unfulfilledLines.map(line => {
        const needed = Math.max(0, line.required_quantity - line.assigned_quantity);
        return {
          id: line.id,
          requirementId: line.manpower_requirement_id,
          requirementCode: line.manpower_requirement?.code || "MRQ",
          requirementTitle: line.manpower_requirement?.request_title || "Requirement",
          clientName: line.manpower_requirement?.client?.name || "Client",
          projectName: line.manpower_requirement?.project?.title || null,
          trade: line.trade,
          jobTitle: line.job_title || line.trade,
          requiredQuantity: line.required_quantity,
          assignedQuantity: line.assigned_quantity,
          reservedQuantity: line.reserved_quantity,
          neededQuantity: needed,
          fulfilmentPercentage: Math.round(line.fulfilment_percentage),
          priority: line.manpower_requirement?.priority || "MEDIUM",
          requiredStartDate: line.manpower_requirement?.required_start_date,
          matchUrl: `/manpower/requirements/${line.manpower_requirement_id}/matching`
        };
      });

      // b. Timesheets awaiting approval: GroupTimesheet where status is not yet APPROVED
      const pendingTimesheetRecords = await prisma.groupTimesheet.findMany({
        where: {
          status: { not: "APPROVED" }
        },
        include: {
          deployment_group: {
            select: { id: true, name: true, code: true }
          },
          manpower_requirement: {
            select: { 
              id: true, 
              code: true, 
              request_title: true,
              client: { select: { id: true, name: true } }
            }
          }
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: actionLimit,
      });

      const pendingTimesheets = pendingTimesheetRecords.map(ts => ({
        id: ts.id,
        code: ts.code,
        deploymentGroupName: ts.deployment_group?.name || ts.deployment_group?.code || "Deployment Group",
        deploymentGroupCode: ts.deployment_group?.code || "",
        requirementCode: ts.manpower_requirement?.code || "",
        clientName: ts.manpower_requirement?.client?.name || "",
        periodStart: ts.period_start,
        periodEnd: ts.period_end,
        periodType: ts.period_type,
        workerCount: ts.worker_count,
        totalRegularHours: ts.total_regular_hours,
        totalOvertimeHours: ts.total_overtime_hours,
        status: ts.status,
        createdAt: ts.created_at,
        timesheetUrl: `/manpower/group-timesheets/${ts.id}`
      }));

      // c. Worker documents expiring soon or already expired
      const workersWithExpiringDocs = await prisma.worker.findMany({
        where: {
          personnelDomain: MANPOWER_DOMAIN,
          OR: [
            { iqama_expiry: { lte: in30Days } },
            { passport_expiry: { lte: in30Days } }
          ]
        },
        select: {
          id: true,
          code: true,
          full_name: true,
          trade: true,
          job_title: true,
          status: true,
          iqama_number: true,
          iqama_expiry: true,
          passport_number: true,
          passport_expiry: true
        },
        orderBy: [{ iqama_expiry: 'asc' }, { id: 'asc' }],
        take: actionLimit,
      });

      const expiringWorkerDocuments: Array<{
        id: string;
        workerId: string;
        workerCode: string;
        workerName: string;
        trade: string | null;
        documentType: "Iqama" | "Passport";
        documentNumber: string | null;
        expiryDate: Date;
        daysRemaining: number;
        isExpired: boolean;
        status: "EXPIRED" | "EXPIRING_SOON";
        workerUrl: string;
      }> = [];

      workersWithExpiringDocs.forEach(w => {
        if (w.iqama_expiry && new Date(w.iqama_expiry) <= in30Days) {
          const expDate = new Date(w.iqama_expiry);
          const diffTime = expDate.getTime() - now.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          const isExpired = diffDays < 0;
          expiringWorkerDocuments.push({
            id: `${w.id}-iqama`,
            workerId: w.id,
            workerCode: w.code,
            workerName: w.full_name,
            trade: w.trade,
            documentType: "Iqama",
            documentNumber: w.iqama_number,
            expiryDate: expDate,
            daysRemaining: diffDays,
            isExpired,
            status: isExpired ? "EXPIRED" : "EXPIRING_SOON",
            workerUrl: `/manpower/workers/${w.id}`
          });
        }

        if (w.passport_expiry && new Date(w.passport_expiry) <= in30Days) {
          const expDate = new Date(w.passport_expiry);
          const diffTime = expDate.getTime() - now.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          const isExpired = diffDays < 0;
          expiringWorkerDocuments.push({
            id: `${w.id}-passport`,
            workerId: w.id,
            workerCode: w.code,
            workerName: w.full_name,
            trade: w.trade,
            documentType: "Passport",
            documentNumber: w.passport_number,
            expiryDate: expDate,
            daysRemaining: diffDays,
            isExpired,
            status: isExpired ? "EXPIRED" : "EXPIRING_SOON",
            workerUrl: `/manpower/workers/${w.id}`
          });
        }
      });

      // Sort: Expired (most negative days) first, then expiring soonest (smallest positive days)
      expiringWorkerDocuments.sort((a, b) => a.daysRemaining - b.daysRemaining);

      res.json(maskEntity({
        unfulfilledRequirements,
        pendingTimesheets,
        expiringWorkerDocuments
      }, role));
    } catch (e) {
      console.error("Failed to load action items:", e);
      sendServerError(res, req, e, "Failed to load manpower action items");
    }
  });

  // --- WORKERS ---

  router.get("/workers", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      
      const trade = req.query.trade as string || "ALL";
      const status = req.query.status as string || "ALL";
      const deploymentStatus = req.query.deploymentStatus as string || "ALL";
      
      const where: any = { personnelDomain: MANPOWER_DOMAIN };
      if (search) {
        where.OR = [
          { code: { contains: search } },
          { full_name: { contains: search } },
          { iqama_number: { contains: search } },
          { nationality: { contains: search } }
        ];
      }
      if (trade && trade !== "ALL") {
        where.trade = trade;
      }
      if (status && status !== "ALL") {
        where.status = status;
      }
      if (deploymentStatus && deploymentStatus !== "ALL") {
        where.deploymentStatus = deploymentStatus;
      }
      
      const [workers, total, activeCount, benchCount, mobilizedCount] = await Promise.all([
        prisma.worker.findMany({
          where,
          include: {
            assignments: {
              where: { status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED", "RESERVED"] } },
              include: { deployment_group: { select: { id: true, code: true, name: true, site_location: true } } },
              take: 1,
              orderBy: { createdAt: 'desc' }
            },
            certifications: {
              orderBy: { expiryDate: 'asc' }
            }
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.worker.count({ where }),
        prisma.worker.count({ where: { personnelDomain: MANPOWER_DOMAIN, status: "ACTIVE" } }),
        prisma.worker.count({ where: { personnelDomain: MANPOWER_DOMAIN, status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] }, deploymentStatus: "BENCH" } }),
        prisma.worker.count({ where: { personnelDomain: MANPOWER_DOMAIN, status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] }, deploymentStatus: "MOBILIZED" } }),
      ]);

      const enrichedWorkers = workers.map((w) => {
        const compliance = summarizeWorkerCompliance(w);
        return {
          ...w,
          certifications: (w.certifications || []).map((c) => ({
            ...c,
            status: computeCertStatus(c.expiryDate, c.status),
          })),
          ...compliance,
        };
      });
      
      res.json({
        items: maskEntity(enrichedWorkers, role),
        total,
        page,
        pageSize,
        kpis: { total, active: activeCount, bench: benchCount, mobilized: mobilizedCount },
      });
    } catch (e) {
      sendServerError(res, req, e, "Failed to fetch workers");
    }
  });


  router.get("/workers/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const worker = await prisma.worker.findUnique({
        where: { id: req.params.id, personnelDomain: MANPOWER_DOMAIN },
        include: {
          assignments: {
            include: { deployment_group: true }
          },
          certifications: {
            orderBy: { expiryDate: 'asc' }
          }
        }
      });
      if (!worker) return res.status(404).json({ error: "Worker not found" });
      const compliance = summarizeWorkerCompliance(worker);
      const enriched = {
        ...worker,
        certifications: (worker.certifications || []).map((c) => ({
          ...c,
          status: computeCertStatus(c.expiryDate, c.status),
        })),
        ...compliance,
      };
      res.json(maskEntity(enriched, role));
    } catch (e) {
      sendServerError(res, req, e, "Failed to fetch worker details");
    }
  });

  // --- KSA Worker Certifications (Iqama, Ajeer, Qiwa, Aramco/SABIC Gate Pass, Medical, H2S, TUV) ---

  const validCertificateUrl = (value:unknown) => {
    if (!value) return true;
    if (typeof value !== "string" || /[\\\s]/.test(value)) return false;
    try {
      const url = new URL(value,"https://local.invalid");
      return value.startsWith("/") ? !value.startsWith("//") && url.origin==="https://local.invalid"
        : /^https:\/\//i.test(value) && url.protocol==="https:" && !url.username && !url.password;
    } catch { return false; }
  };
  router.get("/workers/:id/certifications", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const where = { workerId: req.params.id, worker: { personnelDomain: MANPOWER_DOMAIN } };
      const [rawCerts, total] = await Promise.all([
        prisma.workerCertification.findMany({
          where,
          orderBy: [{ expiryDate: "asc" }, { createdAt: "desc" }, { id: "asc" }],
          ...paginationPrismaArgs(pagination),
        }),
        prisma.workerCertification.count({ where }),
      ]);
      const { items: certs } = applyPaginationHeaders(res, rawCerts, pagination.limit, total);
      const now = new Date();
      const formatted = certs.map((c) => {
        const computedStatus = computeCertStatus(c.expiryDate, c.status);
        const daysUntilExpiry = c.expiryDate
          ? Math.ceil((new Date(c.expiryDate).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
          : null;
        const privileged = hasPermission(role,"manpower","edit");
        return { ...c,certNumber:privileged?c.certNumber:null,documentUrl:privileged && validCertificateUrl(c.documentUrl)?c.documentUrl:null, status: computedStatus, daysUntilExpiry };
      });
      res.json(formatted);
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to load worker certifications");
    }
  });

  router.post("/workers/:id/certifications", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit") && !hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const worker = await prisma.worker.findUnique({ where: { id: req.params.id, personnelDomain: MANPOWER_DOMAIN } });
      if (!worker) return res.status(404).json({ error: "Worker not found" });

      if (!validCertificateUrl(req.body.documentUrl)) return res.status(400).json({error:"Invalid certification URL."});
      const certType = String(req.body.certType || "").trim().toUpperCase();
      const allowedTypes = [
        "IQAMA", "AJEER", "QIWA", "GATE_PASS", "MEDICAL", "SAFETY_H2S", "TRADE_TUV", "DRIVING_LICENSE"
      ];
      if (!allowedTypes.includes(certType)) {
        return res.status(400).json({ error: `Invalid certification type: ${req.body.certType}` });
      }

      const issueDate = req.body.issueDate ? new Date(req.body.issueDate) : null;
      const expiryDate = req.body.expiryDate ? new Date(req.body.expiryDate) : null;
      const computedStatus = computeCertStatus(expiryDate, req.body.status);

      const cert = await prisma.workerCertification.create({
        data: {
          workerId: worker.id,
          certType,
          certNumber: req.body.certNumber ? String(req.body.certNumber).trim() : null,
          issuingAuthority: req.body.issuingAuthority ? String(req.body.issuingAuthority).trim() : null,
          issueDate,
          expiryDate,
          status: computedStatus,
          documentUrl: req.body.documentUrl ? String(req.body.documentUrl).trim() : null,
          notes: req.body.notes ? String(req.body.notes).trim() : null,
        },
      });

      // Keep Worker.iqama_number & iqama_expiry synchronized when an IQAMA certification is recorded
      if (certType === "IQAMA" && (cert.certNumber || cert.expiryDate)) {
        await prisma.worker.update({
          where: { id: worker.id },
          data: {
            ...(cert.certNumber ? { iqama_number: cert.certNumber } : {}),
            ...(cert.expiryDate ? { iqama_expiry: cert.expiryDate } : {}),
          },
        });
      }

      await logAudit("CREATE", "WorkerCertification", cert.id, `Added ${certType} certification for ${worker.full_name} (${worker.code})`, user || role);
      res.status(201).json(cert);
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to add worker certification");
    }
  });

  router.put("/certifications/:certId", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.workerCertification.findFirst({ where: { id: req.params.certId,worker:{personnelDomain:MANPOWER_DOMAIN} } });
      if (!existing) return res.status(404).json({ error: "Certification not found" });

      if (!validCertificateUrl(req.body.documentUrl)) return res.status(400).json({error:"Invalid certification URL."});
      const nextExpiry = req.body.expiryDate !== undefined
        ? (req.body.expiryDate ? new Date(req.body.expiryDate) : null)
        : existing.expiryDate;
      const nextStatus = computeCertStatus(nextExpiry, req.body.status !== undefined ? req.body.status : existing.status);

      const updated = await prisma.workerCertification.update({
        where: { id: existing.id },
        data: {
          certType: req.body.certType ? String(req.body.certType).trim().toUpperCase() : undefined,
          certNumber: req.body.certNumber !== undefined ? (req.body.certNumber ? String(req.body.certNumber).trim() : null) : undefined,
          issuingAuthority: req.body.issuingAuthority !== undefined ? (req.body.issuingAuthority ? String(req.body.issuingAuthority).trim() : null) : undefined,
          issueDate: req.body.issueDate !== undefined ? (req.body.issueDate ? new Date(req.body.issueDate) : null) : undefined,
          expiryDate: nextExpiry,
          status: nextStatus,
          documentUrl: req.body.documentUrl !== undefined ? req.body.documentUrl : undefined,
          notes: req.body.notes !== undefined ? req.body.notes : undefined,
        },
      });

      if (String(updated.certType || "").toUpperCase() === "IQAMA") {
        await syncWorkerIqamaFromCerts(prisma, updated.workerId);
      }

      await logAudit("UPDATE", "WorkerCertification", updated.id, `Updated ${updated.certType} certification (${updated.status})`, user || role);
      res.json(updated);
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to update certification");
    }
  });

  router.delete("/certifications/:certId", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.workerCertification.findFirst({ where: { id: req.params.certId,worker:{personnelDomain:MANPOWER_DOMAIN} } });
      if (!existing) return res.status(404).json({ error: "Certification not found" });

      await prisma.workerCertification.delete({ where: { id: existing.id } });
      if (String(existing.certType || "").toUpperCase() === "IQAMA") {
        await syncWorkerIqamaFromCerts(prisma, existing.workerId);
      }
      await logAudit("DELETE", "WorkerCertification", existing.id, `Deleted ${existing.certType} certification`, user || role);
      res.json({ message: "Certification deleted successfully" });
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to delete certification");
    }
  });

  router.get("/compliance/expiring", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const horizonDays = Math.min(365, Math.max(1, parseInt(String(req.query.days || "30"), 10) || 30));
      const now = new Date();

      const workers = await prisma.worker.findMany({
        where: { personnelDomain: MANPOWER_DOMAIN, status: { not: "TERMINATED" } },
        include: {
          certifications: true,
          assignments: {
            where: { status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] } },
            include: { deployment_group: { select: { code: true, name: true } } },
            take: 1,
          },
        },
      });

      const alerts: any[] = [];
      let totalCerts = 0;
      let expiredCount = 0;
      let expiringSoonCount = 0;
      let validCount = 0;
      const nonCompliantWorkerSet = new Set<string>();

      for (const w of workers) {
        const activeCrew = w.assignments?.[0]?.deployment_group?.name || null;
        for (const c of w.certifications) {
          totalCerts += 1;
          const st = computeCertStatus(c.expiryDate, c.status);
          const daysUntilExpiry = c.expiryDate
            ? Math.ceil((new Date(c.expiryDate).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
            : null;
          if (st === "EXPIRED" || st === "REVOKED") {
            expiredCount += 1;
            nonCompliantWorkerSet.add(w.id);
            alerts.push({
              id: c.id,
              workerId: w.id,
              workerCode: w.code,
              workerName: w.full_name,
              trade: w.trade,
              deploymentStatus: w.deploymentStatus,
              activeCrew,
              certType: c.certType,
              certNumber: c.certNumber,
              issuingAuthority: c.issuingAuthority,
              expiryDate: c.expiryDate ? new Date(c.expiryDate).toISOString().split("T")[0] : null,
              daysUntilExpiry,
              status: st,
            });
          } else if (daysUntilExpiry !== null && daysUntilExpiry <= horizonDays) {
            expiringSoonCount += 1;
            alerts.push({
              id: c.id,
              workerId: w.id,
              workerCode: w.code,
              workerName: w.full_name,
              trade: w.trade,
              deploymentStatus: w.deploymentStatus,
              activeCrew,
              certType: c.certType,
              certNumber: c.certNumber,
              issuingAuthority: c.issuingAuthority,
              expiryDate: c.expiryDate ? new Date(c.expiryDate).toISOString().split("T")[0] : null,
              daysUntilExpiry,
              status: "EXPIRING_SOON",
            });
          } else {
            validCount += 1;
          }
        }
      }

      alerts.sort((a, b) => (a.daysUntilExpiry ?? 9999) - (b.daysUntilExpiry ?? 9999));

      res.json({
        summary: {
          totalCerts,
          expiredCount,
          expiringSoonCount,
          validCount,
          nonCompliantWorkers: nonCompliantWorkerSet.size,
          horizonDays,
        },
        alerts,
      });
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to load compliance radar");
    }
  });


  router.post("/workers", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.code) {
        data.code = generateCollisionSafeCode("WRK");
      }
      if (!data.full_name) {
        data.full_name = `${data.first_name || ""} ${data.last_name || ""}`.trim();
      }
      
      const actor = (req as any).user;
      const banking = pendingBankChange(data, actor);
      const newWorker = await withSerializableTransaction(async tx => {
        const created = await tx.worker.create({
        data: {
          personnelDomain: MANPOWER_DOMAIN,
          code: data.code,
          first_name: data.first_name || "New",
          last_name: data.last_name || "Worker",
          full_name: data.full_name,
          nationality: data.nationality,
          passport_number: data.passport_number,
          passport_expiry: data.passport_expiry ? new Date(data.passport_expiry) : null,
          iqama_number: data.iqama_number,
          iqama_expiry: data.iqama_expiry ? new Date(data.iqama_expiry) : null,
          iqamaProfession: data.iqamaProfession || null,
          muqeemNumber: data.muqeemNumber || null,
          qiwaContractId: data.qiwaContractId || null,
          ajeerPermitNumber: data.ajeerPermitNumber || null,
          sponsorshipType: data.sponsorshipType || "OWN_SPONSORSHIP",
          vendorId: data.vendorId || null,
          vendorHourlyCostRate: data.vendorHourlyCostRate !== undefined && data.vendorHourlyCostRate !== "" ? parseFloat(data.vendorHourlyCostRate) : null,
          date_of_birth: data.date_of_birth ? new Date(data.date_of_birth) : null,
          gender: data.gender,
          blood_group: data.blood_group,
          trade: data.trade,
          job_title: data.job_title,
          skill_level: data.skill_level,
          email: data.email,
          phone: data.phone,
          emergency_contact_name: data.emergency_contact_name ?? null,
          emergency_contact_phone: data.emergency_contact_phone ?? null,
          ...banking,
          accommodation_location: data.accommodation_location ?? null,
          transport_route: data.transport_route ?? null,
          payroll_eligibility: data.payroll_eligibility !== undefined ? Boolean(data.payroll_eligibility) : true,
          billing_eligibility: data.billing_eligibility !== undefined ? Boolean(data.billing_eligibility) : true,
          employmentType: data.employmentType || "FREELANCER",
          isSaudiNational: data.isSaudiNational !== undefined ? Boolean(data.isSaudiNational) : (String(data.nationality || "").toLowerCase().includes("saudi")),
          allowanceEligible: data.allowanceEligible !== undefined ? Boolean(data.allowanceEligible) : true,
          hireDate: data.hireDate ? new Date(data.hireDate) : new Date(),
          annualLeaveBalance: data.annualLeaveBalance !== undefined && data.annualLeaveBalance !== "" ? parseFloat(data.annualLeaveBalance) : 21,
          status: data.status || "ACTIVE",
          base_salary: data.base_salary !== undefined && data.base_salary !== "" ? parseFloat(data.base_salary) : 0,
          hourly_rate: data.hourly_rate !== undefined && data.hourly_rate !== "" ? parseFloat(data.hourly_rate) : 0,
          overtime_rate: data.overtime_rate !== undefined && data.overtime_rate !== "" ? parseFloat(data.overtime_rate) : 0,
          housing_allowance: data.housing_allowance !== undefined && data.housing_allowance !== "" ? parseFloat(data.housing_allowance) : 0,
          transportation_allowance: data.transportation_allowance !== undefined && data.transportation_allowance !== "" ? parseFloat(data.transportation_allowance) : 0,
          other_allowances: data.other_allowances !== undefined && data.other_allowances !== "" ? parseFloat(data.other_allowances) : 0,
          notes: data.notes
        }
      });
        if (banking.pendingIbanRequestedById) await logAudit("CREATE", "Worker", created.id,
          `iban: "" -> pending "${banking.pendingIban ?? ""}"; bank_name: "" -> pending "${banking.pendingIbanBankName ?? ""}"`, actor, tx);
        return created;
      });
      res.status(201).json(maskEntity(newWorker, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      if ([400,403].includes(e.httpStatus)) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message}));
      sendServerError(res, req, e, "Failed to create worker");
    }
  });


  router.put("/workers/:id", async (req, res) => {

    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body || {};
      const existing = await prisma.worker.findUnique({ where: { id: req.params.id } });
      if (!existing || existing.personnelDomain !== MANPOWER_DOMAIN) return res.status(404).json({ error: "Worker not found" });

      // Wave M4 (P0-1): Strict Compensation & Banking Write Guard (prevents Supervisor/PM/Manpower Manager IBAN or salary hijack)
      const canEditCompensation =
        !shouldMask(role, "payroll_salaries") &&
        (hasPermission(role, "payroll", "edit") ||
          hasPermission(role, "hr", "edit") ||
          ["Admin", "System Admin", "MD / Executive Director"].includes(role));

      const SENSITIVE_COMP_KEYS = [
        "base_salary",
        "hourly_rate",
        "overtime_rate",
        "housing_allowance",
        "transportation_allowance",
        "other_allowances",
        "iban",
        "bank_name",
        "employmentType",
        "isSaudiNational",
        "payroll_eligibility",
        "gosiRegisteredWage",
        "vendorHourlyCostRate",
      ];

      if (!canEditCompensation) {
        const attemptedRestrictedMut: string[] = [];
        for (const key of SENSITIVE_COMP_KEYS) {
          const val = data[key];
          if (val === undefined || val === null || val === "" || val === "Restricted") continue;
          const prev = (existing as any)[key];
          const prevStr = prev === null || prev === undefined ? "" : String(prev);
          const nextStr = String(val);
          if (typeof prev === "boolean") {
            if (Boolean(val) !== prev) attemptedRestrictedMut.push(key);
          } else if (!Number.isNaN(Number(val)) && prevStr !== "" && !Number.isNaN(Number(prevStr))) {
            if (Math.abs(Number(val) - Number(prevStr)) > 0.001) attemptedRestrictedMut.push(key);
          } else if (nextStr !== prevStr) {
            attemptedRestrictedMut.push(key);
          }
        }
        if (attemptedRestrictedMut.length > 0) {
          return res.status(403).json({
            error: `Access denied: Payroll/HR compensation clearance is required to modify [${attemptedRestrictedMut.join(", ")}].`,
            code: "COMPENSATION_EDIT_FORBIDDEN",
            fields: attemptedRestrictedMut,
          });
        }
      }

      const computedFullName = data.full_name !== undefined
        ? data.full_name
        : (data.first_name !== undefined || data.last_name !== undefined
            ? `${data.first_name || ""} ${data.last_name || ""}`.trim() || undefined
            : undefined);

      const parseNumField = (v: any) => {
        if (v === undefined || v === "" || v === null || v === "Restricted") return undefined;
        const n = parseFloat(v);
        return Number.isFinite(n) ? n : undefined;
      };

      const compPatch = canEditCompensation
        ? {
            ...pendingBankChange(data, user, existing),
            ...(data.payroll_eligibility !== undefined ? { payroll_eligibility: Boolean(data.payroll_eligibility) } : {}),
            ...(data.employmentType !== undefined ? { employmentType: data.employmentType } : {}),
            ...(data.isSaudiNational !== undefined ? { isSaudiNational: Boolean(data.isSaudiNational) } : {}),
            ...(data.allowanceEligible !== undefined ? { allowanceEligible: Boolean(data.allowanceEligible) } : {}),
            ...(parseNumField(data.base_salary) !== undefined ? { base_salary: parseNumField(data.base_salary) } : {}),
            ...(parseNumField(data.hourly_rate) !== undefined ? { hourly_rate: parseNumField(data.hourly_rate) } : {}),
            ...(parseNumField(data.overtime_rate) !== undefined ? { overtime_rate: parseNumField(data.overtime_rate) } : {}),
            ...(parseNumField(data.housing_allowance) !== undefined ? { housing_allowance: parseNumField(data.housing_allowance) } : {}),
            ...(parseNumField(data.transportation_allowance) !== undefined ? { transportation_allowance: parseNumField(data.transportation_allowance) } : {}),
            ...(parseNumField(data.other_allowances) !== undefined ? { other_allowances: parseNumField(data.other_allowances) } : {}),
            ...(parseNumField(data.vendorHourlyCostRate) !== undefined ? { vendorHourlyCostRate: parseNumField(data.vendorHourlyCostRate) } : {}),
          }
        : {};

      const updated = await withSerializableTransaction(async tx => {
      const updated = await tx.worker.update({
        where: { id: req.params.id, personnelDomain: MANPOWER_DOMAIN, updatedAt: existing.updatedAt },
        data: {
          ...(data.first_name !== undefined ? { first_name: data.first_name } : {}),
          ...(data.last_name !== undefined ? { last_name: data.last_name } : {}),
          ...(computedFullName !== undefined ? { full_name: computedFullName } : {}),
          ...(data.nationality !== undefined ? { nationality: data.nationality } : {}),
          ...(data.passport_number !== undefined && data.passport_number !== "Restricted" ? { passport_number: data.passport_number } : {}),
          ...(data.passport_expiry !== undefined ? { passport_expiry: data.passport_expiry ? new Date(data.passport_expiry) : null } : {}),
          ...(data.iqama_number !== undefined ? { iqama_number: data.iqama_number } : {}),
          ...(data.iqama_expiry !== undefined ? { iqama_expiry: data.iqama_expiry ? new Date(data.iqama_expiry) : null } : {}),
          ...(data.iqamaProfession !== undefined ? { iqamaProfession: data.iqamaProfession || null } : {}),
          ...(data.muqeemNumber !== undefined ? { muqeemNumber: data.muqeemNumber || null } : {}),
          ...(data.qiwaContractId !== undefined ? { qiwaContractId: data.qiwaContractId || null } : {}),
          ...(data.ajeerPermitNumber !== undefined ? { ajeerPermitNumber: data.ajeerPermitNumber || null } : {}),
          ...(data.sponsorshipType !== undefined ? { sponsorshipType: data.sponsorshipType } : {}),
          ...(data.vendorId !== undefined ? { vendorId: data.vendorId || null } : {}),
          ...(data.date_of_birth !== undefined ? { date_of_birth: data.date_of_birth ? new Date(data.date_of_birth) : null } : {}),
          ...(data.gender !== undefined ? { gender: data.gender } : {}),
          ...(data.blood_group !== undefined ? { blood_group: data.blood_group } : {}),
          ...(data.trade !== undefined ? { trade: data.trade } : {}),
          ...(data.job_title !== undefined ? { job_title: data.job_title } : {}),
          ...(data.skill_level !== undefined ? { skill_level: data.skill_level } : {}),
          ...(data.email !== undefined ? { email: data.email } : {}),
          ...(data.phone !== undefined ? { phone: data.phone } : {}),
          ...(data.emergency_contact_name !== undefined ? { emergency_contact_name: data.emergency_contact_name } : {}),
          ...(data.emergency_contact_phone !== undefined ? { emergency_contact_phone: data.emergency_contact_phone } : {}),
          ...(data.accommodation_location !== undefined ? { accommodation_location: data.accommodation_location } : {}),
          ...(data.transport_route !== undefined ? { transport_route: data.transport_route } : {}),
          ...(data.billing_eligibility !== undefined ? { billing_eligibility: Boolean(data.billing_eligibility) } : {}),
          ...(data.hireDate !== undefined ? { hireDate: data.hireDate ? new Date(data.hireDate) : null } : {}),
          ...(parseNumField(data.annualLeaveBalance) !== undefined ? { annualLeaveBalance: parseNumField(data.annualLeaveBalance) } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...compPatch,
        }
      });

      if (Object.keys(compPatch).length > 0) {
        await logAudit(
          "UPDATE",
          "Worker",
          updated.id,
          `Updated worker ${updated.code} compensation/banking fields: [${Object.keys(compPatch).join(", ")}]`,
          user || role, tx
        );
        if ("pendingIban" in compPatch) await logAudit("UPDATE", "Worker", updated.id,
          `iban: "${existing.iban ?? ""}" -> pending "${updated.pendingIban ?? ""}"; bank_name: "${existing.bank_name ?? ""}" -> pending "${updated.pendingIbanBankName ?? ""}"`, user, tx);
      }
      return updated;
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      if ([400,403].includes(e.httpStatus)) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message}));
      sendServerError(res, req, e, "Failed to update worker");
    }
  });

  // --- REQUIREMENTS ---

  router.get("/requirements", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "").trim();

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { request_title: { contains: search } },
            { code: { contains: search } },
            { client: { name: { contains: search } } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ status });
      }
      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.manpowerRequirement.findMany({
          where,
          orderBy: { created_at: 'desc' },
          include: {
            client: true,
            contract: true,
            project: true,
            lines: true,
            assignments: {
              where: { status: { in: ["RESERVED", "ACTIVE", "MOBILIZED", "DEPLOYED"] } },
              select: { id: true, worker_id: true, status: true }
            }
          },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.manpowerRequirement.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch requirements");
    }
  });


  router.get("/requirements/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const role = (req as any).user?.role as string;
      const reqId = req.params.id;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id: reqId },
        include: {
          client: true,
          contract: true,
          project: true,
          lines: true,
          assignments: {
            take: 100, orderBy: { id: "asc" },
            include: { worker: true, deployment_group: true }
          },
          attendances: {
            include: { worker: true },
            orderBy: { work_date: "desc" },
            take: 100
          },
          deployment_groups: {
            take: 100, orderBy: { id: "asc" },
            include: { workers: { take: 100, orderBy: { id: "asc" }, include: { worker: true } }, _count: { select: { workers: true } } }
          }
        }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      const [assignments, crews, attendance, activeAssignments, activeCrewWorkers] = await Promise.all([
        prisma.workerAssignment.count({where:{manpower_requirement_id:reqId}}),
        prisma.deploymentGroup.count({where:{manpower_requirement_id:reqId}}),
        prisma.attendance.count({where:{manpower_requirement_id:reqId}}),
        prisma.workerAssignment.count({where:{manpower_requirement_id:reqId,status:{in:["RESERVED","ACTIVE","MOBILIZED","DEPLOYED"]}}}),
        prisma.deploymentGroupWorker.count({where:{manpower_requirement_id:reqId,status:"ACTIVE"}}),
      ]);
      res.json(maskEntity({...record,detailWindow:{limit:100,assignments,crews,attendance,activeAssignments,activeCrewWorkers}}, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch requirement details");
    }
  });


  router.post("/requirements", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.code) {
        const count = await prisma.manpowerRequirement.count();
        data.code = `REQ-${String(count + 1).padStart(4, '0')}`;
      }
      
      const user = (req as any).user;
      const requestedInitStatus = data.status || "DRAFT";
      if (!["DRAFT", "PENDING_APPROVAL"].includes(requestedInitStatus)) {
        return res.status(400).json({ error: `New manpower requirements must start in DRAFT or PENDING_APPROVAL status.` });
      }

      const newRequirement = await projectOperation(prisma,'manpowerRequirement','create',{
        data: {
          code: data.code,
          client_id: data.client_id,
          contract_id: data.contract_id,
          contract_scope_id: data.contract_scope_id || null,
          project_id: data.project_id || null,
          billing_type: data.billing_type || "HOURLY",
          site_location: data.site_location,
          request_title: data.request_title,
          request_description: data.request_description,
          request_date: data.request_date ? new Date(data.request_date) : new Date(),
          required_start_date: data.required_start_date ? new Date(data.required_start_date) : new Date(),
          expected_end_date: data.expected_end_date ? new Date(data.expected_end_date) : null,
          shift_type: data.shift_type || "DAY",
          standard_hours_per_day: data.standard_hours_per_day ? parseFloat(data.standard_hours_per_day) : 8.0,
          standard_days_per_week: data.standard_days_per_week ? parseInt(data.standard_days_per_week) : 6,
          priority: data.priority || "MEDIUM",
          status: requestedInitStatus,
          requested_by: user?.email || user?.name || role,
          notes: data.notes
        }
      });

      // Create lines if provided
      if (Array.isArray(data.lines) && data.lines.length > 0) {
        for (let i = 0; i < data.lines.length; i++) {
          const line = data.lines[i];
          const reqQty = Math.max(1, parseInt(line.required_quantity) || 1);
          await prisma.manpowerRequirementLine.create({
            data: {
              code: `${newRequirement.code}-L${i + 1}`,
              manpower_requirement_id: newRequirement.id,
              trade: line.trade,
              job_title: line.job_title || line.trade,
              required_quantity: reqQty,
              remaining_quantity: reqQty,
              client_regular_rate: line.client_regular_rate ? parseFloat(line.client_regular_rate) : 0,
              client_overtime_rate: line.client_overtime_rate ? parseFloat(line.client_overtime_rate) : 0,
              default_worker_cost_rate: line.default_worker_cost_rate ? parseFloat(line.default_worker_cost_rate) : 0,
              start_date: line.start_date ? new Date(line.start_date) : new Date()
            }
          });
        }
      }

      const createdWithLines = await prisma.manpowerRequirement.findUnique({
        where: { id: newRequirement.id },
        include: { lines: true }
      });

      res.status(201).json(maskEntity(createdWithLines || newRequirement, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to create requirement");
    }
  });


  router.put("/requirements/:id", async (req, res) => {

    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      const existing = await prisma.manpowerRequirement.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "Requirement not found" });

      if (data.status && data.status !== existing.status && ["APPROVED", "ACTIVE", "REJECTED"].includes(data.status)) {
        if (!hasPermission(role, "manpower", "approve")) {
          return res.status(403).json({ error: "Access denied. Manpower approval authority required for this status transition." });
        }
        // Wave M4 (P0-7): Enforce creator SoD on PUT /requirements/:id just like POST /requirements/:id/approve
        if (["APPROVED", "ACTIVE"].includes(data.status)) {
          const actorIds = [user?.id, user?.email, user?.name].filter(Boolean).map((v: any) => String(v).trim().toLowerCase());
          const creatorMarkers = [existing.requested_by, existing.submitted_by].filter(Boolean).map((v: any) => String(v).trim().toLowerCase());
          const isSelfApprove = creatorMarkers.some((m) => actorIds.some((a) => m === a || m.includes(a)));
          if (isSelfApprove) {
            return res.status(403).json({
              error: "Segregation of Duties violation: the requirement creator/requester cannot self-approve this manpower requirement.",
              code: "SELF_APPROVAL_DENIED",
            });
          }
        }
      }

      const updated = await projectOperation(prisma,'manpowerRequirement','update',{
        where: { id: req.params.id },
        data: {
          ...(data.client_id !== undefined ? { client_id: data.client_id } : {}),
          ...(data.contract_id !== undefined ? { contract_id: data.contract_id } : {}),
          ...(data.project_id !== undefined ? { project_id: data.project_id || null } : {}),
          ...(data.site_location !== undefined ? { site_location: data.site_location } : {}),
          ...(data.request_title !== undefined ? { request_title: data.request_title } : {}),
          ...(data.request_description !== undefined ? { request_description: data.request_description } : {}),
          ...(data.required_start_date !== undefined ? { required_start_date: data.required_start_date ? new Date(data.required_start_date) : undefined } : {}),
          ...(data.expected_end_date !== undefined ? { expected_end_date: data.expected_end_date ? new Date(data.expected_end_date) : null } : {}),
          ...(data.shift_type !== undefined ? { shift_type: data.shift_type } : {}),
          ...(data.standard_hours_per_day !== undefined ? { standard_hours_per_day: parseFloat(data.standard_hours_per_day) } : {}),
          ...(data.standard_days_per_week !== undefined ? { standard_days_per_week: parseInt(data.standard_days_per_week) } : {}),
          ...(data.priority !== undefined ? { priority: data.priority } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {})
        }
      });

      if (Array.isArray(data.lines) && data.lines.length > 0) {
        for (let i = 0; i < data.lines.length; i++) {
          const line = data.lines[i];
          const reqQty = Math.max(1, parseInt(line.required_quantity) || 1);
          if (line.id) {
            await prisma.manpowerRequirementLine.updateMany({
              where: { id: line.id, manpower_requirement_id: existing.id },
              data: {
                trade: line.trade,
                job_title: line.job_title || line.trade,
                required_quantity: reqQty,
                client_regular_rate: line.client_regular_rate !== undefined ? parseFloat(line.client_regular_rate) : undefined,
                client_overtime_rate: line.client_overtime_rate !== undefined ? parseFloat(line.client_overtime_rate) : undefined,
                default_worker_cost_rate: line.default_worker_cost_rate !== undefined ? parseFloat(line.default_worker_cost_rate) : undefined,
                start_date: line.start_date ? new Date(line.start_date) : undefined
              }
            });
            await recomputeRequirementLineCounters(prisma, line.id);
          } else {
            await prisma.manpowerRequirementLine.create({
              data: {
                code: `${existing.code}-L${Date.now().toString().slice(-4)}-${i + 1}`,
                manpower_requirement_id: existing.id,
                trade: line.trade,
                job_title: line.job_title || line.trade,
                required_quantity: reqQty,
                remaining_quantity: reqQty,
                client_regular_rate: line.client_regular_rate ? parseFloat(line.client_regular_rate) : 0,
                client_overtime_rate: line.client_overtime_rate ? parseFloat(line.client_overtime_rate) : 0,
                default_worker_cost_rate: line.default_worker_cost_rate ? parseFloat(line.default_worker_cost_rate) : 0,
                start_date: line.start_date ? new Date(line.start_date) : new Date()
              }
            });
          }
        }
      }

      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to update requirement");
    }
  });

  // --- DEPLOYMENT GROUPS ---

  router.get("/deployment-groups", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "").trim();
      const requirementId = (req.query.manpower_requirement_id as string || "").trim();

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { name: { contains: search } },
            { code: { contains: search } },
            { site_location: { contains: search } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ status });
      }
      if (requirementId) {
        conditions.push({ manpower_requirement_id: requirementId });
      }
      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.deploymentGroup.findMany({
          where,
          orderBy: [{ created_at: 'desc' },{id:'desc'}],
          include: {
            manpower_requirement: { include: { client: true } },
            workers: { take: 10, orderBy:{id:"asc"}, include: { worker: true } },
            _count:{select:{workers:{where:{status:"ACTIVE"}}}}
          },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.deploymentGroup.count({ where })
      ]);
      res.json({ items: maskEntity(records.map(record=>({...record,workerCount:record._count.workers,rosterPreviewLimit:10})), role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch deployment groups");
    }
  });


  router.get("/deployment-groups/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const rosterPage = Math.max(1, Number.parseInt(String(req.query.rosterPage || 1)) || 1);
      const record = await prisma.deploymentGroup.findUnique({
        where: { id: req.params.id },
        include: {
          manpower_requirement: { include: { client: true, contract: true, project: true } },
          workers: { take: 100, skip: (rosterPage-1)*100, orderBy:{id:"asc"}, include: { worker: true } },
          worker_assignments: { take:100, orderBy:{id:"asc"}, include: { worker: true } },
          _count:{select:{workers:true,worker_assignments:true}}
        }
      });
      if (!record) return res.status(404).json({ error: "Deployment group not found" });
      res.json(maskEntity({...record,rosterWindow:{page:rosterPage,pageSize:100,total:record._count.workers,assignmentPreviewLimit:100}}, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch deployment group details");
    }
  });


  router.post("/deployment-groups", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.code) {
        data.code = generateCollisionSafeCode("DG");
      }

      // Fetch the requirement to populate some default values
      const requirement = await prisma.manpowerRequirement.findUnique({
        where: { id: data.manpower_requirement_id }
      });
      if (!requirement) {
        return res.status(404).json({ error: "Manpower Requirement not found" });
      }

      const newGroup = await prisma.deploymentGroup.create({
        data: {
          code: data.code,
          manpower_requirement_id: data.manpower_requirement_id,
          name: data.name || `Deployment Group for ${requirement.code}`,
          client_id: requirement.client_id,
          contract_id: requirement.contract_id,
          project_id: requirement.project_id,
          stageId: data.stageId || null,
          site_location: data.site_location || requirement.site_location,
          supervisor_id: data.supervisor_id,
          coordinator_id: data.coordinator_id,
          shift_type: data.shift_type || requirement.shift_type,
          standard_hours_per_day: data.standard_hours_per_day ? parseFloat(data.standard_hours_per_day) : requirement.standard_hours_per_day,
          standard_days_per_week: data.standard_days_per_week ? parseInt(data.standard_days_per_week) : requirement.standard_days_per_week,
          start_date: data.start_date ? new Date(data.start_date) : new Date(),
          planned_end_date: data.planned_end_date ? new Date(data.planned_end_date) : null,
          status: "DRAFT",
          created_by: (req as any).user?.name || (req as any).user?.email || role,
          notes: data.notes
        }
      });
      res.status(201).json(maskEntity(newGroup, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to create deployment group");
    }
  });


  router.put("/deployment-groups/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (data.status !== undefined) return res.status(400).json({error:"Use a crew transition action to change status."});
      const updated = await prisma.deploymentGroup.update({
        where: { id: req.params.id },
        data: {
          name: data.name,
          site_location: data.site_location,
          supervisor_id: data.supervisor_id,
          coordinator_id: data.coordinator_id,
          shift_type: data.shift_type,
          notes: data.notes
        }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to update deployment group");
    }
  });

  // --- BULK ASSIGNMENTS ---

  router.get("/assignments", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "").trim();

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { worker: { first_name: { contains: search } } },
            { worker: { last_name: { contains: search } } },
            { worker: { code: { contains: search } } },
            { code: { contains: search } },
            { deployment_group: { name: { contains: search } } },
            { deployment_group: { code: { contains: search } } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ status });
      }
      if (req.query.manpower_requirement_id) conditions.push({ manpower_requirement_id: String(req.query.manpower_requirement_id) });
      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.workerAssignment.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: {
            worker: true,
            deployment_group: { include: { manpower_requirement: { include: { client: true } } } },
            manpower_requirement_line: true
          },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.workerAssignment.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch assignments");
    }
  });

  router.get("/assignments/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const record = await prisma.workerAssignment.findUnique({
        where: { id: req.params.id },
        include: {
          worker: true,
          deployment_group: { include: { manpower_requirement: { include: { client: true, project: true } } } },
          manpower_requirement_line: true,
          mobilization_records: true,
          attendances: { orderBy: { work_date: "desc" }, take: 30 }
        }
      });
      if (!record) return res.status(404).json({ error: "Assignment not found" });
      res.json(maskEntity(record, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch assignment details");
    }
  });


  router.put("/assignments/:id", async (req, res) => {
    const actor = (req as any).user;
    if (!hasPermission(actor?.role, "manpower", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      if (Object.keys(req.body).some(key => key !== "notes") || typeof req.body.notes !== "string" || req.body.notes.length > 5000) {
        return res.status(400).json({ error: "Only assignment notes may be edited. Use release/transfer to change placement." });
      }
      const result = await withSerializableTransaction(async tx => {
        await tx.workerAssignment.updateMany({ where: { id: req.params.id }, data: { id: req.params.id } });
        const assignment = await tx.workerAssignment.findUnique({ where: { id: req.params.id } });
        if (!assignment) throw makeHttpError(404, "Assignment not found", "ASSIGNMENT_NOT_FOUND");
        await requireManpowerWorkers([assignment.worker_id], tx);
        if (!["ACTIVE", "MOBILIZED"].includes(assignment.status)) throw makeHttpError(409, "Closed assignments are immutable.", "ASSIGNMENT_CLOSED");
        if (assignment.projectId || assignment.project_id) await lockProject(tx, assignment.projectId || assignment.project_id!);
        const updated = await projectOperation(tx, "workerAssignment", "update", { where: { id: assignment.id }, data: { notes: req.body.notes.trim() } });
        await logAudit("UPDATE", "WorkerAssignment", assignment.id, "Updated operational placement notes", actor, tx);
        return updated;
      });
      res.json(maskEntity(result, actor.role));
    } catch (e: any) { return safeManpowerError(req, res, e, "Failed to update deployment record"); }
  });

  router.post("/assignments", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { deployment_group_id, project_id, worker_ids, notes, start_date } = req.body;
      if ((!deployment_group_id && !project_id) || !Array.isArray(worker_ids) || worker_ids.length === 0) {
        return res.status(400).json({ error: "Invalid deployment group, project, or worker list." });
      }

      const assignments = await withSerializableTransaction(async tx => {
      const prisma = tx;
      const workerIds = [...new Set(worker_ids.map(String))].sort();
      if (workerIds.length !== worker_ids.length || workerIds.length > 100) throw makeHttpError(400, "Select 1–100 unique workers.", "INVALID_WORKERS");
      const start = start_date ? new Date(start_date) : new Date();
      if (!Number.isFinite(start.getTime())) throw makeHttpError(400, "Invalid start date.", "INVALID_DATE");
      await lockCrewWorkers(tx, workerIds);
      let dg = null;
      if (deployment_group_id) {
        dg = await prisma.deploymentGroup.findUnique({
          where: { id: deployment_group_id },
          include: { manpower_requirement: { include: { lines: true } } }
        });
        if (!dg) throw makeHttpError(404, "Deployment group not found", "GROUP_NOT_FOUND");
        if (project_id && dg.project_id && project_id !== dg.project_id) throw makeHttpError(400, "Project must match the deployment group.", "PROJECT_MISMATCH");
        if (["CLOSED", "CANCELLED", "COMPLETED", "RELEASED"].includes(dg.status)) throw makeHttpError(409, "Deployment group is closed.", "GROUP_CLOSED");
      }

      const projectId = project_id || dg?.project_id;
      if (projectId) await lockProject(tx, projectId);
      for (const workerId of workerIds) {
        const availability = await checkWorkerCrossModuleAvailability(tx, workerId, { startDate: start });
        if (!availability.available) throw makeHttpError(409, "Worker is unavailable. Release or transfer the existing commitment first.", "WORKER_ALREADY_DEPLOYED");
        const existing = await tx.workerAssignment.findFirst({ where: { worker_id: workerId, status: { in: ["RESERVED", "ACTIVE", "MOBILIZED", "DEPLOYED"] } }, select: { id: true } });
        if (existing) throw makeHttpError(409, "Worker already has an active assignment.", "WORKER_ALREADY_DEPLOYED");
      }

      const actorName = (req as any).user?.name || (req as any).user?.email || role;
      const createdAssignments = [];
      for (const workerId of workerIds) {
        const uniqueSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
        const code = `ASG-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

        const worker = await prisma.worker.findUnique({ where: { id: workerId } });
        let matchedLine = null;
        if (dg) {
          const line = dg.manpower_requirement.lines[0];
          matchedLine = dg.manpower_requirement.lines.find(l => l.trade === worker?.trade) || line;
        }

        const resolvedProjectId = project_id || dg?.project_id || null;
        const resolvedClientId = dg?.client_id || null;
        const resolvedContractId = dg?.contract_id || null;

        await requireCrewEligibility(tx,workerId,req,start);
        // Create WorkerAssignment
        const asg = await projectOperation(prisma,'workerAssignment','create',{
          data: {
            code,
            manpower_requirement_id: dg?.manpower_requirement_id || null,
            manpower_requirement_line_id: dg ? (matchedLine?.id || null) : null,
            deployment_group_id: dg?.id || null,
            client_id: resolvedClientId,
            clientId: resolvedClientId,
            contract_id: resolvedContractId,
            contractId: resolvedContractId,
            project_id: resolvedProjectId,
            projectId: resolvedProjectId,
            worker_id: workerId,
            status: "ACTIVE",
            start_date: start,
            notes: notes || "Assigned via bulk selector"
          }
        });

        if (dg && matchedLine) {
          const dgwCode = `DGW-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
          await prisma.deploymentGroupWorker.create({
            data: {
              code: dgwCode,
              deployment_group_id: dg.id,
              worker_id: workerId,
              manpower_requirement_id: dg.manpower_requirement_id,
              manpower_requirement_line_id: matchedLine.id,
              worker_assignment_id: asg.id,
              trade: worker?.trade || "Labourer",
              job_title: worker?.job_title || worker?.trade || "Labourer",
              client_regular_rate: matchedLine.client_regular_rate || 0,
              client_overtime_rate: matchedLine.client_overtime_rate || 0,
              start_date: start,
              status: "ACTIVE",
              added_by: actorName
            }
          });

          const mobCode = `MOB-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
          await prisma.mobilizationRecord.create({
            data: {
              code: mobCode,
              manpower_requirement_id: dg.manpower_requirement_id,
              deployment_group_id: dg.id,
              worker_assignment_id: asg.id,
              worker_id: workerId,
              transport_status: "PENDING",
              accommodation_status: "PENDING",
              site_access_status: "PENDING",
              gate_pass_status: "PENDING",
              safety_induction_status: "PENDING",
              medical_clearance_status: "PENDING",
              ppe_issue_status: "PENDING",
              planned_mobilization_date: start,
              status: "PENDING",
              notes: "Onboarding initiated automatically upon assignment"
            }
          });

          await recomputeRequirementLineCounters(prisma, matchedLine.id);
        }

        createdAssignments.push(asg);
      }

      await logAudit("CREATE", "WorkerAssignment", createdAssignments[0].id, `Created ${createdAssignments.length} placements atomically`, (req as any).user, tx);
      await syncWorkerDeploymentStatus(workerIds, tx);
      return createdAssignments;
      });
      res.status(201).json(maskEntity({ message: `Successfully assigned ${worker_ids.length} workers`, assignments }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      if (!(e.httpStatus >= 400 && e.httpStatus < 500)) return sendServerError(res, req, e, "Request failed");
      sendRouteError(res, req, e, e?.httpStatus, "Failed to create assignments", () => ({ error: e.httpStatus ? e.message : "Failed to create assignments", code: e.code }));
    }
  });

  // --- MOBILIZATION ENDPOINTS ---

  router.get("/mobilizations", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "ALL").trim();

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { code: { contains: search } },
            { worker: { first_name: { contains: search } } },
            { worker: { last_name: { contains: search } } },
            { worker: { code: { contains: search } } },
            { deployment_group: { name: { contains: search } } },
            { deployment_group: { code: { contains: search } } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ status });
      }

      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.mobilizationRecord.findMany({
          where,
          include: {
            worker: true,
            deployment_group: true,
            manpower_requirement: true,
            worker_assignment: true
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.mobilizationRecord.count({ where })
      ]);

      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch mobilization records");
    }
  });


  router.put("/mobilizations/:id", async (req, res) => {

    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body || {};
      const actor = user?.name || user?.email || role;
      const existingMob = await prisma.mobilizationRecord.findUnique({
        where: { id: req.params.id },
        include: { worker_assignment: true },
      });
      if (!existingMob) return res.status(404).json({ error: "Mobilization record not found" });

      const isComplete = ["COMPLETED", "DEPLOYED", "DISPATCHED", "CLEARED"].includes(String(data.status || "").toUpperCase());

      // Wave M5: Hard KSA Compliance Gate before completing mobilization (with audited MD/Admin override)
      let complianceGateStatus = existingMob.complianceGateStatus || "PENDING";
      let complianceOverrideBy = existingMob.complianceOverrideBy || null;
      let complianceOverrideReason = existingMob.complianceOverrideReason || null;
      let complianceOverrideAt = existingMob.complianceOverrideAt || null;

      if (isComplete) {
        const executive=["Admin","System Admin","MD / Executive Director"].includes(role);
        const gate = await dispatchEligibility(prisma,"manpower",{workerId:existingMob.worker_id},new Date(),
          {actor:user,reason:executive && data.overrideComplianceGate===true?data.complianceOverrideReason:undefined});
        if (gate.status === "BLOCKED") {
          return res.status(409).json({error:"KSA Compliance Gate blocked mobilization: "+gate.blockingReasons.join(" "),
            code:"WORKER_COMPLIANCE_BLOCKED",blockingReasons:gate.blockingReasons,warnings:gate.warnings});
        }
        if(gate.overridden) {
          const overrideReason=String(data.complianceOverrideReason).trim();
          complianceGateStatus = "OVERRIDDEN";
          complianceOverrideBy = formatAuditUser(user);
          complianceOverrideReason = overrideReason;
          complianceOverrideAt = new Date();
          await logAudit(
            "OVERRIDE",
            "MobilizationRecord",
            existingMob.id,
            `Executive compliance override by ${complianceOverrideBy}: ${overrideReason} [Blocked: ${gate.blockingReasons.join("; ")}]`,
            user || role
          );
        } else {
          complianceGateStatus = "PASSED";
        }
      }

      const nextCheckpoints = {
        transport_status: data.transport_status !== undefined ? normalizeCheckpointStatus(data.transport_status) : existingMob.transport_status,
        accommodation_status: data.accommodation_status !== undefined ? normalizeCheckpointStatus(data.accommodation_status) : existingMob.accommodation_status,
        site_access_status: data.site_access_status !== undefined ? normalizeCheckpointStatus(data.site_access_status) : existingMob.site_access_status,
        gate_pass_status: data.gate_pass_status !== undefined ? normalizeCheckpointStatus(data.gate_pass_status) : existingMob.gate_pass_status,
        safety_induction_status: data.safety_induction_status !== undefined ? normalizeCheckpointStatus(data.safety_induction_status) : existingMob.safety_induction_status,
        medical_clearance_status: data.medical_clearance_status !== undefined ? normalizeCheckpointStatus(data.medical_clearance_status) : existingMob.medical_clearance_status,
        ppe_issue_status: data.ppe_issue_status !== undefined ? normalizeCheckpointStatus(data.ppe_issue_status) : existingMob.ppe_issue_status,
      };
      const readiness = computeMobilizationReadiness(nextCheckpoints);

      const updated = await prisma.mobilizationRecord.update({
        where: { id: req.params.id },
        data: {
          ...nextCheckpoints,
          status: data.status !== undefined ? data.status : existingMob.status,
          complianceGateStatus,
          complianceOverrideBy,
          complianceOverrideReason,
          complianceOverrideAt,
          readinessPct: readiness.readinessPct,
          notes: data.notes !== undefined ? data.notes : existingMob.notes,
          actual_mobilization_date: data.actual_mobilization_date ? new Date(data.actual_mobilization_date) : (isComplete ? new Date() : existingMob.actual_mobilization_date),
          completed_by: isComplete ? actor : (data.completed_by ?? existingMob.completed_by),
          completed_at: isComplete ? new Date() : existingMob.completed_at,
        },
        include: { worker_assignment: true }
      });
      if (isComplete && updated.worker_assignment) {
        await projectOperation(prisma,'workerAssignment','update',{
          where: { id: updated.worker_assignment.id },
          data: { status: "MOBILIZED" }
        }).catch(() => {});
        if (updated.worker_assignment.manpower_requirement_line_id) {
          await recomputeRequirementLineCounters(prisma, updated.worker_assignment.manpower_requirement_line_id);
        }
        await syncWorkerDeploymentStatus(updated.worker_id);
      }
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to update mobilization status");
    }
  });

  // --- ATTENDANCE ---

  router.get("/attendance", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "").trim();
      const deploymentGroupId = (req.query.deployment_group_id as string || "").trim();
      const requirementId = (req.query.manpower_requirement_id as string || "").trim();
      const startDate = req.query.start_date ? new Date(String(req.query.start_date)) : null;
      const endDate = req.query.end_date ? new Date(String(req.query.end_date)) : null;
      if (startDate && !isNaN(startDate.getTime())) startDate.setUTCHours(0, 0, 0, 0);
      if (endDate && !isNaN(endDate.getTime())) endDate.setUTCHours(23, 59, 59, 999);

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { worker: { full_name: { contains: search } } },
            { worker: { code: { contains: search } } },
            { deployment_group: { name: { contains: search } } },
            { deployment_group: { code: { contains: search } } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ attendance_status: status });
      }
      if (deploymentGroupId) {
        conditions.push({ deployment_group_id: deploymentGroupId });
      }
      if (requirementId) {
        conditions.push({ manpower_requirement_id: requirementId });
      }
      if (startDate && !isNaN(startDate.getTime())) {
        conditions.push({ work_date: { gte: startDate } });
      }
      if (endDate && !isNaN(endDate.getTime())) {
        conditions.push({ work_date: { lte: endDate } });
      }
      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.attendance.findMany({
          where,
          orderBy: [{ work_date: 'desc' }, {id:'desc'}],
          include: { worker: true, deployment_group: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.attendance.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch attendance");
    }
  });


  router.post(["/attendance", "/deployment-groups/:id/attendance"], async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create") && !hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const deployment_group_id = req.params.id || req.body.deployment_group_id;
      const work_date = req.body.work_date || req.body.date || accountingToday();
      const attendance_rows = req.body.attendance_rows || req.body.attendance_records || req.body.records || [];
      if (!deployment_group_id || !work_date || !Array.isArray(attendance_rows) || !attendance_rows.length) {
        return res.status(400).json({ error: "Missing required attendance parameters" });
      }

      const dg = await prisma.deploymentGroup.findUnique({
        where: { id: deployment_group_id as string }
      });
      if (!dg) return res.status(404).json({ error: "Deployment group not found" });

      const count = await withSerializableTransaction(async tx => {
        const crew = await tx.deploymentGroup.update({ where: { id: dg.id }, data: { id: dg.id },
          include: { workers: {include:{worker_assignment:true}} } });
        const correction = String(req.body.correctionReason || "").trim();
        if (correction && !hasPermission(role,"manpower","approve"))
          throw makeHttpError(403,"An approver is required for a historical correction.","CORRECTION_FORBIDDEN");
        const payrollCalendar = await getSystemSettings(tx);
        const savedAttendance = [];
        const workerDays = new Set<string>();
        for (const row of attendance_rows) {
          if (!row || typeof row.worker_id !== "string" || !row.worker_id.trim())
            throw makeHttpError(400, "Select a worker for every attendance row.", "INVALID_WORKERS");
          const rowDateStr = String(row.work_date ?? row.date ?? work_date);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(rowDateStr))
            throw makeHttpError(400, "Use YYYY-MM-DD for attendance.", "INVALID_DATE");
          const workerDay = row.worker_id + ":" + rowDateStr;
          if (workerDays.has(workerDay))
            throw makeHttpError(400, "Enter each worker only once per day.", "DUPLICATE_ATTENDANCE");
          workerDays.add(workerDay);
          const dayStart = new Date(`${rowDateStr}T00:00:00.000Z`);
          if (!Number.isFinite(dayStart.getTime()) || dayStart.toISOString().slice(0, 10) !== rowDateStr)
            throw makeHttpError(400, "Invalid attendance date.", "INVALID_DATE");
          const dayEnd = new Date(`${rowDateStr}T23:59:59.999Z`);
          const actorName = (req as any).user?.name || (req as any).user?.email || role;

          // 5b: Block attendance modification when ANY non-rejected timesheet covers this worker and date
          const lockedTimesheet = await tx.groupTimesheet.findFirst({
            where: {
              status: { notIn: ["REJECTED", "CANCELLED"] },
              period_start: { lte: dayEnd },
              period_end: { gte: dayStart },
              workers: { some: { worker_id: row.worker_id } },
            },
            select: { id: true, code: true, status: true },
          });
          if (lockedTimesheet) {
            throw makeHttpError(409, `Attendance date ${rowDateStr} is locked by ${lockedTimesheet.status} timesheet ${lockedTimesheet.code}.`,
              "ATTENDANCE_PERIOD_LOCKED", { timesheetId: lockedTimesheet.id, timesheetCode: lockedTimesheet.code });
          }

          // Upsert by matching same calendar day for this worker in this group
          const existing = await tx.attendance.findFirst({
            where: {
              deployment_group_id,
              worker_id: row.worker_id,
              work_date: { gte: dayStart, lte: dayEnd }
            }
          });

          const candidates = crew.workers.filter((m:any) => m.worker_id === row.worker_id &&
            (existing ? existing.worker_assignment_id === m.worker_assignment_id :
              m.status === "ACTIVE" && ["ACTIVE","MOBILIZED","DEPLOYED"].includes(m.worker_assignment?.status)));
          if (!candidates.length) throw makeHttpError(409, "Assign the worker to this crew before recording attendance.", "CREW_ASSIGNMENT_REQUIRED");
          const valid = candidates.filter((m:any) => datedCrewMember(crew,m.worker_assignment,row.worker_id,dayStart) === m);
          if (valid.length !== 1) throw makeHttpError(409,"Work date must be within one matching crew assignment.","ATTENDANCE_OUTSIDE_ASSIGNMENT");
          const member = valid[0];
          const historical = member.status !== "ACTIVE" || !["ACTIVE","MOBILIZED","DEPLOYED"].includes(member.worker_assignment.status)
            || ["COMPLETED","RELEASED","CANCELLED","DEMOBILIZED","CLOSED"].includes(crew.status);
          if (historical && (!existing || !correction))
            throw makeHttpError(409,"A released assignment requires an authorized correction to an existing record.","CREW_ASSIGNMENT_REQUIRED");
          const manpower_requirement_id = crew.manpower_requirement_id;
          const worker_assignment_id = member.worker_assignment_id;
          const attStatus = String(row.attendance_status || row.status || existing?.attendance_status || "PRESENT").trim().toUpperCase();
          if (!["PRESENT", "LATE", "HALF_DAY", "ABSENT", "ON_LEAVE", "REST_DAY", "SICK"].includes(attStatus))
            throw makeHttpError(400, "Select a valid attendance status.", "INVALID_ATTENDANCE_STATUS");
          const hours = (value: unknown, fallback = 0) => {
            if (!["PRESENT", "LATE", "HALF_DAY"].includes(attStatus)) return 0;
            if (value === undefined) return fallback;
            if (typeof value === "number") return value;
            return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
          };
          const defaultHours = attendanceHours(dayStart, 8, 0, payrollCalendar).regular;
          let regHours = hours(row.regular_hours, existing?.regular_hours ?? (attStatus === "HALF_DAY" ? NaN : defaultHours));
          let otHours = hours(row.overtime_hours, existing?.overtime_hours ?? 0);
          const holidayHours = hours(row.holiday_hours, existing?.holiday_hours ?? 0);
          const nightShiftHours = hours(row.night_shift_hours, existing?.night_shift_hours ?? 0);

          // Wave M4 (P0-6): Enforce finite non-negative hours and KSA 24-hour daily cap
          if (
            !Number.isFinite(regHours) || regHours < 0 ||
            !Number.isFinite(otHours) || otHours < 0 ||
            !Number.isFinite(holidayHours) || holidayHours < 0 ||
            !Number.isFinite(nightShiftHours) || nightShiftHours < 0 || nightShiftHours > 24 ||
            regHours + otHours + holidayHours > 24
          ) {
            throw makeHttpError(400, "Enter valid daily hours between 0 and 24.", "INVALID_ATTENDANCE_HOURS");
          }

          ({ regular: regHours, overtime: otHours } = attendanceHours(dayStart, regHours, otHours, payrollCalendar));
          if (existing) {
            const record = await tx.attendance.update({
              where: { id: existing.id },
              data: {
                attendance_status: attStatus,
                regular_hours: regHours,
                overtime_hours: otHours,
                holiday_hours: holidayHours,
                night_shift_hours: nightShiftHours,
                supervisor_notes: row.supervisor_notes ?? row.remarks ?? existing.supervisor_notes
              }
            });
            // 5b: Always audit attendance updates (with before/after snapshot)
            await logAudit("UPDATE", "Attendance", existing.id, JSON.stringify({
              reason: correction || "Attendance update",
              before: existing,
              after: record,
            }), (req as any).user, tx);
            savedAttendance.push(record);
          } else {
            const code = `ATT-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

            const record = await tx.attendance.create({
              data: {
                code,
                manpower_requirement_id,
                deployment_group_id,
                worker_assignment_id: worker_assignment_id!,
                worker_id: row.worker_id,
                work_date: dayStart,
                attendance_status: attStatus,
                regular_hours: regHours,
                overtime_hours: otHours,
                holiday_hours: holidayHours,
                night_shift_hours: nightShiftHours,
                supervisor_notes: row.supervisor_notes ?? row.remarks ?? "",
                created_by: actorName,
                site_location: dg.site_location || ""
              }
            });
            savedAttendance.push(record);
          }
        }
        return savedAttendance.length;
      });

      res.status(201).json({ message: "Attendance saved successfully", count });
    } catch (e: any) {
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code, ...e.extra }));
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to save attendance records");
    }
  });

  // --- GROUP TIMESHEETS ---
  const handleGetTimesheets = async (req: any, res: any) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "").trim();

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { code: { contains: search } },
            { deployment_group: { name: { contains: search } } },
            { deployment_group: { code: { contains: search } } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ status });
      }
      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.groupTimesheet.findMany({
          where,
          orderBy: { created_at: 'desc' },
          include: { deployment_group: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.groupTimesheet.count({ where })
      ]);

      const mapped = records.map(r => ({
        ...r,
        title: `Group Timesheet [${format(new Date(r.period_start), "yyyy-MM-dd")} to ${format(new Date(r.period_end), "yyyy-MM-dd")}]`,
        start_date: r.period_start,
        end_date: r.period_end
      }));

      res.json({ items: maskEntity(mapped, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      console.error(e); sendServerError(res, req, e, "Failed to fetch timesheets");
    }
  };

  const handleGetTimesheetDetail = async (req: any, res: any) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const record = await prisma.groupTimesheet.findUnique({
        where: { id: req.params.id },
        include: {
          deployment_group: true,
          manpower_requirement: true,
          workers: {
            include: { worker: true, deployment_group_worker: true }
          },
          financeInvoices: {
            where: { status: { not: "CANCELLED" } },
            select: { id: true, code: true, status: true, amount: true, vatAmount: true, grossAmount: true, createdAt: true },
            orderBy: { createdAt: "desc" }
          },
          invoice_records: {
            select: { id: true, code: true, status: true, amount: true, financeInvoiceId: true }
          }
        }
      });
      if (!record) return res.status(404).json({ error: "Timesheet not found" });

      const linkedProjectCost = await prisma.projectCost.findFirst({
        where: { sourceKey: `MP-TS-${record.id}` },
        select: { id: true, code: true, actualCost: true, quantity: true, category: true }
      });

      const lines = record.workers.map(w => {
        const { regularRate: rateRegular, overtimeRate: rateOvertime } = computeWorkerEffectiveRates(w.worker);
        const clientRateRegular = parseFloat(w.deployment_group_worker?.client_regular_rate?.toString() || "0");
        const clientRateOvertime = parseFloat(w.deployment_group_worker?.client_overtime_rate?.toString() || "0");

        return {
          id: w.id,
          worker_id: w.worker_id,
          worker: w.worker,
          regular_hours: w.regular_hours,
          overtime_hours: w.overtime_hours,
          holiday_hours: w.holiday_hours,
          approved_holiday_hours: w.approved_holiday_hours,
          approved_regular_hours: w.approved_regular_hours,
          approved_overtime_hours: w.approved_overtime_hours,
          notes: w.notes ?? null,
          calculated_cost_amount: roundHalala((w.approved_regular_hours * rateRegular) + (w.approved_overtime_hours * rateOvertime)),
          calculated_billing_amount: roundHalala((w.approved_regular_hours * clientRateRegular) + (w.approved_overtime_hours * clientRateOvertime))
        };
      });

      const mapped = {
        ...record,
        title: `Group Timesheet [${format(new Date(record.period_start), "yyyy-MM-dd")} to ${format(new Date(record.period_end), "yyyy-MM-dd")}]`,
        start_date: record.period_start,
        end_date: record.period_end,
        lines,
        linkedProjectCost,
        canApprove:hasPermission(role,'manpower','approve')&&record.submittedByUserId!==(req as any).user.id&&!isSameActor(record.submitted_by,(req as any).user,role),
        reviewBlocker:(record.submittedByUserId===(req as any).user.id||isSameActor(record.submitted_by,(req as any).user,role))?'A different authorized reviewer must approve submitted time.':null,
      };
      res.json(maskEntity(mapped, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch timesheet details");
    }
  };

  const handleCreateTimesheet = async (req: any, res: any) => {
    const actor = (req as any).user;
    if(!hasPermission(actor?.role,'manpower','create'))return res.status(403).json({error:'Access denied'});
    try {
      const result=await createManpowerTimesheet({groupId:req.body.deployment_group_id,periodStart:req.body.start_date??req.body.period_start,periodEnd:req.body.end_date??req.body.period_end,workerAttendance:req.body.workers_attendance,notes:req.body.notes},getAuthenticatedActor(req));
      res.status(result.statusCode).json(maskEntity({...result.timesheet,idempotent:result.idempotent},actor.role));
    }catch(error:any){sendRouteError(res, req, error, error?.httpStatus, 'Failed to generate timesheet', () => ({error:error.httpStatus?error.message:'Failed to generate timesheet',code:error.code||'TIMESHEET_CREATION_FAILED'}));}
  };

  const handleUpdateTimesheet = async (req: any, res: any) => {
    const role = (req as any).user?.role as string;
    const rawStatus = req.body?.status !== undefined && req.body?.status !== null
      ? String(req.body.status).trim().toUpperCase()
      : undefined;

    if (rawStatus !== undefined && !ALLOWED_TIMESHEET_UPDATE_STATUSES.has(rawStatus)) {
      return res.status(400).json({
        error: `Invalid timesheet status transition target: ${rawStatus}`,
        code: "INVALID_TIMESHEET_TRANSITION",
      });
    }

    const isPrivilegedDecision = rawStatus === "APPROVED" || rawStatus === "REJECTED";
    if (isPrivilegedDecision) {
      if (!hasPermission(role, "manpower", "approve")) {
        return res.status(403).json({
          error: "Access denied: manpower.approve permission is required to approve or reject timesheets",
          code: "FORBIDDEN_TIMESHEET_APPROVAL",
        });
      }
    } else {
      if (!hasPermission(role, "manpower", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }
    }

    try {
      const tsId = req.params.id;
      const { comments, workers } = req.body || {};
      const actor = getAuthenticatedActor(req);
      const actorLabel = formatAuditUser(actor);

      const vatRate = Number((await getSystemSettings()).vatRate ?? 0.15);
      const txResult = await withSerializableTransaction(async (tx) => {
        const source = await tx.groupTimesheet.findUnique({where:{id:tsId},include:{workers:{select:{worker_id:true}}}});
        if(!source)throw makeHttpError(404,'Timesheet not found','TIMESHEET_NOT_FOUND');
        if(source.project_id)await lockProject(tx,source.project_id);
        await lockManpowerWork(tx,source.workers.map((w:any)=>w.worker_id));
        await projectOperation(tx,'groupTimesheet','updateMany',{where:{id:tsId},data:{id:tsId}});

        const ts = await tx.groupTimesheet.findUnique({
          where: { id: tsId },
          include: {
            workers: { include: { worker: true, deployment_group_worker: true } },
            deployment_group: true,
            payroll_batch_source: true,
            payroll_records: { include: { worker: true } },
            invoice_records: { include: { client: true, worker: true } },
          },
        });

        if (!ts) {
          throw makeHttpError(404, "Timesheet not found", "TIMESHEET_NOT_FOUND");
        }

        // Guard Task 2 provenance and already-processed/invoiced records against mutation or reset
        const hasConsumedPayroll =
          ts.status === "PROCESSED" ||
          Boolean(ts.payroll_batch_source) ||
          ts.payroll_records.some(
            (pr: any) =>
              Boolean(pr.payroll_batch_id) ||
              pr.status === "PROCESSED" ||
              pr.processing_status === "PROCESSED"
          );
        if (hasConsumedPayroll) {
          throw makeHttpError(
            409,
            "Timesheet has already been consumed by a payroll batch and cannot be modified or re-approved",
            "TIMESHEET_CONSUMED_BY_PAYROLL"
          );
        }

        const hasInvoicedBilling = ts.invoice_records.some(
          (ir: any) => ir.status === "INVOICED" || ir.status === "PROCESSED"
        );
        if (hasInvoicedBilling) {
          throw makeHttpError(
            409,
            "Timesheet has already been invoiced and cannot be modified",
            "TIMESHEET_ALREADY_INVOICED"
          );
        }

        const targetStatus = rawStatus || ts.status;
        if(isPrivilegedDecision && (ts.submittedByUserId===actor.id || isSameActor(ts.submitted_by,actor,role)))throw makeHttpError(403,'A different authorized reviewer must approve or reject submitted time.','TIMESHEET_SELF_REVIEW');
        if(targetStatus==='APPROVED')await assertUnclaimedManpowerWork(tx,ts);

        if (targetStatus === 'APPROVED') {
          const projectDayStart = new Date(ts.period_start); projectDayStart.setUTCHours(0, 0, 0, 0);
          const projectDayEnd = new Date(ts.period_end); projectDayEnd.setUTCHours(23, 59, 59, 999);
          const conflictingProjectTime = await tx.projectTimeEntry.findFirst({ where: {
            workerId: { in: ts.workers.map((line: any) => line.worker_id) },
            workDate: { gte: projectDayStart, lte: projectDayEnd },
            AND: [effectiveProjectTimeWhere, { OR: [{ nativeTimesheetId: null }, { nativeTimesheetId: { not: ts.id } }] }],
          }, select: { id: true } });
          if (conflictingProjectTime) throw makeHttpError(409, 'Project time already covers a worker/date in this timesheet. Review the original project-linked record to prevent duplicate payroll.', 'DUPLICATE_PROJECT_TIME');
        }


        // Preserve existing approval state and outputs on repeat approval without deleting or duplicating
        if (ts.status === "APPROVED") {
          if (targetStatus === "APPROVED" && (!Array.isArray(workers) || workers.length === 0)) {
            return {
              statusCode: 200,
              payload: {
                ...ts,
                payrollRecords: ts.payroll_records,
                invoiceRecords: ts.invoice_records,
                idempotent: true,
              },
            };
          }
          throw makeHttpError(
            409,
            "Approved timesheet cannot be modified or downgraded directly",
            "INVALID_TIMESHEET_TRANSITION"
          );
        }

        // Enforce valid workflow transitions
        if (ts.status === "REJECTED" && targetStatus === "APPROVED") {
          throw makeHttpError(
            409,
            "Rejected timesheet must be revised and resubmitted before approval",
            "INVALID_TIMESHEET_TRANSITION"
          );
        }
        if (!EDITABLE_TIMESHEET_STATUSES.has(ts.status) && ts.status !== "REJECTED") {
          throw makeHttpError(
            409,
            `Timesheet in status ${ts.status} cannot transition to ${targetStatus}`,
            "INVALID_TIMESHEET_TRANSITION"
          );
        }

        // 1. Validate & apply worker adjustments if provided
        const workerMap = new Map<string, any>(ts.workers.map((w: any) => [w.id, w]));
        let final_approved_reg = Number(ts.total_approved_regular_hours || 0);
        let final_approved_ot = Number(ts.total_approved_overtime_hours || 0);
        let workerHoursExplicitlyAdjusted = false;

        if (Array.isArray(workers) && workers.length && (!hasPermission(role,"manpower","approve") ||
            ts.submittedByUserId===actor.id || isSameActor(ts.submitted_by,actor,role)))
          throw makeHttpError(403,"Only an independent reviewer can set approved hours.","TIMESHEET_SELF_REVIEW");
        if (workers !== undefined) {
          if (!Array.isArray(workers)) {
            throw makeHttpError(400, "workers must be an array", "INVALID_TIMESHEET_HOURS");
          }
          workerHoursExplicitlyAdjusted = workers.length > 0;
          const updatedHoursById = new Map<string, { reg: number; ot: number; hol: number; notes?: string }>();

          for (const w of workers) {
            if (!w?.id || !workerMap.has(w.id)) {
              throw makeHttpError(
                400,
                `Worker line ${w?.id || "(missing)"} does not belong to timesheet ${ts.code}`,
                "INVALID_TIMESHEET_HOURS"
              );
            }
            const regHrs = parseNonNegativeFiniteHour(w.approved_regular_hours);
            const otHrs = parseNonNegativeFiniteHour(w.approved_overtime_hours);
            const holHrs = w.approved_holiday_hours === undefined ? Number(ts.reviewed_by ? workerMap.get(w.id).approved_holiday_hours || 0 : workerMap.get(w.id).holiday_hours || 0) : parseNonNegativeFiniteHour(w.approved_holiday_hours);
            if (regHrs === null || otHrs === null || holHrs === null) {
              throw makeHttpError(
                400,
                `Approved hours must be finite non-negative numbers for worker line ${w.id}`,
                "INVALID_TIMESHEET_HOURS"
              );
            }
            const recorded = workerMap.get(w.id);
            if (updatedHoursById.has(w.id) || regHrs>recorded.regular_hours || otHrs>recorded.overtime_hours || holHrs>Number(recorded.holiday_hours||0))
              throw makeHttpError(400,"Review each line once and do not exceed recorded hours.","INVALID_TIMESHEET_HOURS");
            updatedHoursById.set(w.id, {
              reg: regHrs,
              ot: otHrs,
              hol: holHrs,
              notes: typeof w.notes === "string" ? w.notes : undefined,
            });
          }

          let total_reg = 0;
          let total_ot = 0;
          for (const existingLine of ts.workers) {
            const adj = updatedHoursById.get(existingLine.id);
            if (adj) {
              await tx.groupTimesheetWorker.update({
                where: { id: existingLine.id },
                data: {
                  approved_regular_hours: adj.reg,
                  approved_overtime_hours: adj.ot,
                  approved_holiday_hours: adj.hol,
                  notes: adj.notes ?? "Adjusted during review",
                },
              });
              total_reg += adj.reg;
              total_ot += adj.ot;
            } else {
              total_reg += Number(existingLine.approved_regular_hours || 0);
              total_ot += Number(existingLine.approved_overtime_hours || 0);
            }
          }
          final_approved_reg = total_reg;
          final_approved_ot = total_ot;
        } else if (targetStatus === "APPROVED") {
          // If approving an unreviewed generated timesheet without explicit overrides,
          // promote each worker's recorded attendance hours to approved hours.
          // If a reviewer already explicitly adjusted hours (including explicit 0), preserve them!
          const alreadyReviewed =
            Boolean(ts.reviewed_by) ||
            ts.workers.some(
              (w: any) => Number(w.approved_regular_hours || 0) > 0 || Number(w.approved_overtime_hours || 0) > 0
            );
          if (!alreadyReviewed) {
            let total_reg = 0;
            let total_ot = 0;
            for (const existingLine of ts.workers) {
              const regHrs = parseNonNegativeFiniteHour(existingLine.regular_hours);
              const otHrs = parseNonNegativeFiniteHour(existingLine.overtime_hours);
              const holHrs = parseNonNegativeFiniteHour(existingLine.holiday_hours ?? 0);
              if (regHrs === null || otHrs === null || holHrs === null) {
                throw makeHttpError(
                  400,
                  `Recorded attendance hours are invalid for worker line ${existingLine.id}`,
                  "INVALID_TIMESHEET_HOURS"
                );
              }
              await tx.groupTimesheetWorker.update({
                where: { id: existingLine.id },
                data: {
                  approved_regular_hours: regHrs,
                  approved_overtime_hours: otHrs,
                  approved_holiday_hours: holHrs,
                },
              });
              total_reg += regHrs;
              total_ot += otHrs;
            }
            final_approved_reg = total_reg;
            final_approved_ot = total_ot;
          } else {
            final_approved_reg = ts.workers.reduce(
              (sum: number, w: any) => sum + Number(w.approved_regular_hours || 0),
              0
            );
            final_approved_ot = ts.workers.reduce(
              (sum: number, w: any) => sum + Number(w.approved_overtime_hours || 0),
              0
            );
          }
        }

        const now = new Date();
        // Never trust client-supplied approved_by; always record real authenticated actor
        const updateData: any = {
          status: targetStatus,
          total_approved_regular_hours: final_approved_reg,
          total_approved_overtime_hours: final_approved_ot,
        };

        if (comments !== undefined) {
          updateData.send_back_comment = comments || null;
        }

        if (targetStatus === "APPROVED") {
          updateData.approved_by = actorLabel;
          updateData.approvedByUserId = actor?.id || null;
          updateData.approved_at = now;
          updateData.reviewed_by = ts.reviewed_by || actorLabel;
          updateData.reviewed_at = ts.reviewed_at || now;
        } else if (targetStatus === "REJECTED" || targetStatus === "SENT_BACK") {
          updateData.approved_by = null;
          updateData.approvedByUserId = null;
          updateData.approved_at = null;
          // A rejection decision does not certify the initial zero approved hours.
          // Decision attribution remains in the mandatory audit; preserve actual hour reviews.
          if (workerHoursExplicitlyAdjusted) {
            updateData.reviewed_by = actorLabel;
            updateData.reviewed_at = now;
          }
        } else {
          updateData.approved_by = null;
          updateData.approvedByUserId = null;
          updateData.approved_at = null;
          if (workerHoursExplicitlyAdjusted) {
            updateData.reviewed_by = actorLabel;
            updateData.reviewed_at = now;
          }
        }

        await projectOperation(tx,'groupTimesheet','update',{
          where: { id: ts.id },
          data: updateData,
        });

        let payrollRecordsCreated = 0;
        let totalTimesheetPayrollCost = 0;
        let totalTimesheetBurdenedCost = 0;
        let totalTimesheetHours = 0;
        let anyTmBillingSuppressed = false;
        let resolvedStageId: string | null = (ts as any).stageId || (ts.deployment_group as any)?.stageId || null;

        let invoiceRecordsCreated = 0;

        // 3. Only on authorized transition to APPROVED: atomically & idempotently create financially eligible outputs
        if (targetStatus === "APPROVED") {
          const refreshedWorkers = await tx.groupTimesheetWorker.findMany({
            where: { group_timesheet_id: ts.id },
            include: { worker: true, deployment_group_worker: { include: { manpower_requirement_line: true } } },
          });

          const linkedProj = ts.project_id
            ? await tx.project.findUnique({ where: { id: ts.project_id }, select: { billingModel: true } })
            : null;
          const suppressTmBilling = Boolean(
            linkedProj && ["LUMP_SUM_IPC", "UNIT_RATE_BOQ", "COST_PLUS"].includes(String(linkedProj.billingModel || "").toUpperCase())
          );
          anyTmBillingSuppressed = suppressTmBilling;

          for (const workerTs of refreshedWorkers) {
            const workerObj = workerTs.worker;
            const dgw = workerTs.deployment_group_worker;
            if (!resolvedStageId && (dgw as any)?.manpower_requirement_line?.stageId) {
              resolvedStageId = (dgw as any).manpower_requirement_line.stageId;
            }

            const approvedReg = Number(workerTs.approved_regular_hours);
            const approvedOt = Number(workerTs.approved_overtime_hours);
            const approvedHol = Number((workerTs as any).approved_holiday_hours ?? (workerTs as any).holiday_hours ?? 0);
            const costBreakdown = computeTimesheetWorkerBurdenedCost(
              workerObj,
              approvedReg,
              approvedOt,
              approvedHol,
              ts.period_end ? new Date(ts.period_end) : undefined
            );
            const rateRegular = costBreakdown.rates.regularRate;
            const rateOvertime = costBreakdown.rates.overtimeRate;
            const payAmount = costBreakdown.wageCost;
            const workerBurdenedCost =
              workerObj?.sponsorshipType === "VENDOR_SUBCONTRACTED"
                ? costBreakdown.wageCost
                : costBreakdown.totalBurdenedCost;
            totalTimesheetPayrollCost = roundHalala(totalTimesheetPayrollCost + payAmount);
            totalTimesheetBurdenedCost = roundHalala(totalTimesheetBurdenedCost + workerBurdenedCost);
            totalTimesheetHours += approvedReg + approvedOt + approvedHol;

            // Snapshot burdened direct labor cost on GroupTimesheetWorker
            await tx.groupTimesheetWorker.update({
              where: { id: workerTs.id },
              data: {
                approved_holiday_hours: approvedHol,
                burdened_cost_total: workerBurdenedCost,
              },
            });

            const prSourceKey = `${ts.id}-${workerTs.id}-PR`;
            const existingPr = await tx.payrollReadyRecord.findFirst({
              where: {
                OR: [
                  { group_timesheet_worker_id: workerTs.id },
                  { source_key: prSourceKey },
                ],
              },
            });

            if (!existingPr && workerObj.payroll_eligibility !== false && workerObj.sponsorshipType !== "VENDOR_SUBCONTRACTED") {
              await tx.payrollReadyRecord.create({
                data: {
                  code: generateCollisionSafeCode("PR"),
                  manpower_requirement_id: ts.manpower_requirement_id,
                  manpower_requirement_line_id: dgw?.manpower_requirement_line_id || null,
                  deployment_group_id: ts.deployment_group_id,
                  group_timesheet_id: ts.id,
                  group_timesheet_worker_id: workerTs.id,
                  assignment_id: dgw?.worker_assignment_id || null,
                  workerAssignmentId: dgw?.worker_assignment_id || null,
                  worker_id: workerTs.worker_id,
                  normal_hours: approvedReg,
                  approved_regular_hours: approvedReg,
                  overtime_hours: approvedOt,
                  approved_overtime_hours: approvedOt,
                  hourly_cost_rate: rateRegular,
                  hourly_rate: rateRegular,
                  overtime_cost_rate: rateOvertime,
                  total_cost: payAmount,
                  payroll_amount: payAmount,
                  gross_pay_amount: payAmount,
                  status: "PENDING",
                  processing_status: "PENDING",
                  period_start: ts.period_start,
                  period_end: ts.period_end,
                  source_module: "MANPOWER",
                  source_type: "TIMESHEET",
                  source_key: prSourceKey,
                },
              });
              payrollRecordsCreated++;
            }

            const clientRateRegular = Number(dgw?.client_regular_rate || 0);
            const clientRateOvertime = Number(dgw?.client_overtime_rate || 0);
            const billingAmount = roundHalala(
              approvedReg * clientRateRegular + (approvedOt + approvedHol) * clientRateOvertime
            );
            const vatAmt = roundHalala(billingAmount * vatRate);
            const totalAmt = roundHalala(billingAmount + vatAmt);

            const invSourceKey = `${ts.id}-${workerTs.id}-INV`;
            const existingIr = await tx.invoiceReadyRecord.findFirst({
              where: {
                OR: [
                  { group_timesheet_id: ts.id, worker_id: workerTs.worker_id },
                  { source_key: invSourceKey },
                ],
              },
            });

            // 5b: Skip invoice-ready creation when client rate / billing amount is 0
            if (!existingIr && workerObj.billing_eligibility !== false && !suppressTmBilling && billingAmount > 0 && (clientRateRegular > 0 || clientRateOvertime > 0)) {
              await tx.invoiceReadyRecord.create({
                data: {
                  code: generateCollisionSafeCode("INV-RDY"),
                  manpower_requirement_id: ts.manpower_requirement_id,
                  deployment_group_id: ts.deployment_group_id,
                  group_timesheet_id: ts.id,
                  assignment_id: dgw?.worker_assignment_id || null,
                  client_id: ts.client_id,
                  clientId: ts.client_id,
                  contract_id: ts.contract_id,
                  contractId: ts.contract_id,
                  project_id: ts.project_id,
                  projectId: ts.project_id,
                  worker_id: workerTs.worker_id,
                  period_start: ts.period_start,
                  period_end: ts.period_end,
                  total_billable_hours: approvedReg + approvedOt + approvedHol,
                  billing_amount: billingAmount,
                  total_billable_amount: billingAmount,
                  total_billing: billingAmount,
                  amount: billingAmount,
                  vatAmount: vatAmt,
                  totalAmount: totalAmt,
                  status: "PENDING",
                  description: `Manpower billing for ${workerObj?.trade || workerObj?.first_name || "Worker"} under group ${ts.deployment_group?.name || ts.code}`,
                  source_module: "MANPOWER",
                  sourceModule: "manpower",
                  source_type: "TIMESHEET",
                  sourceType: "timesheet",
                  source_key: invSourceKey,
                },
              });
              invoiceRecordsCreated++;
            }
          }

          await tx.groupTimesheet.update({
            where: { id: ts.id },
            data: {
              billingStatus: anyTmBillingSuppressed ? "NOT_APPLICABLE" : "PENDING",
              payrollStatus: "PENDING",
              ...(resolvedStageId ? { stageId: resolvedStageId } : {}),
            },
          });
        }

        if (targetStatus === "APPROVED" && ts.project_id && totalTimesheetBurdenedCost > 0) {
          await AccountingAutomationService.assertAccountingPeriodOpen(new Date(ts.period_end || new Date()), tx);
          const sourceKey = `MP-TS-${ts.id}`;
          if (!(await tx.projectCost.findFirst({ where: { sourceKey } }))) {
            await projectOperation(tx,'projectCost','create',{ data: {
              code: generateCollisionSafeCode("PC"),
              projectId: ts.project_id,
              stageId: resolvedStageId,
              category: "Manpower",
              description: `Manpower Crew Timesheet ${ts.code}`,
              quantity: totalTimesheetHours,
              unit: "hr",
              unitCost: roundHalala(totalTimesheetBurdenedCost / (totalTimesheetHours || 1)),
              estimatedCost: 0,
              actualCost: totalTimesheetBurdenedCost,
              supplier: "Internal Manpower Division",
              reference: ts.code,
              sourceModule: "MANPOWER",
              sourceKey,
              notes: ts.deployment_group?.name
                ? `Crew: ${ts.deployment_group.name} | Base Wage: SAR ${totalTimesheetPayrollCost.toFixed(2)} | Burdened: SAR ${totalTimesheetBurdenedCost.toFixed(2)}`
                : null,
            } });
            await recalculateCosts(tx, ts.project_id);
          }
        }

        if(targetStatus==='APPROVED' && ts.project_id)await recalculateCosts(tx,ts.project_id);

        const auditAction =
          targetStatus === "APPROVED"
            ? "APPROVE"
            : targetStatus === "REJECTED"
            ? "REJECT"
            : "UPDATE";

        await logAudit(
          auditAction,
          "GroupTimesheet",
          ts.id,
          JSON.stringify({
            code: ts.code,
            previous_status: ts.status,
            new_status: targetStatus,
            approved_by: targetStatus === "APPROVED" ? actorLabel : null,
            total_approved_regular_hours: final_approved_reg,
            total_approved_overtime_hours: final_approved_ot,
            payroll_records_created: payrollRecordsCreated,
            invoice_records_created: invoiceRecordsCreated,
            comments: comments || null,
          }),
          actor,
          tx
        );

        const finalRecord = await tx.groupTimesheet.findUnique({
          where: { id: ts.id },
          include: {
            workers: { include: { worker: true, deployment_group_worker: true } },
            deployment_group: true,
            payroll_records: { include: { worker: true } },
            invoice_records: { include: { client: true, worker: true } },
          },
        });

        return {
          statusCode: 200,
          payload: {
            ...finalRecord,
            payrollRecords: finalRecord?.payroll_records || [],
            invoiceRecords: finalRecord?.invoice_records || [],
            idempotent: false,
          },
        };
      });

      res.status(txResult.statusCode).json(maskEntity(txResult.payload, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code, ...(e.extra || {}) }));
      }
      if (isUniqueConstraintViolation(e)) {
        const existing = await prisma.groupTimesheet.findUnique({
          where: { id: req.params.id },
          include: {
            workers: { include: { worker: true, deployment_group_worker: true } },
            deployment_group: true,
            payroll_records: { include: { worker: true } },
            invoice_records: { include: { client: true, worker: true } },
          },
        });
        if (existing && existing.status === "APPROVED") {
          return res.status(200).json(
            maskEntity(
              {
                ...existing,
                payrollRecords: existing.payroll_records,
                invoiceRecords: existing.invoice_records,
                idempotent: true,
              },
              role
            )
          );
        }
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update timesheet", code: "TIMESHEET_UPDATE_FAILED" });
    }
  };

  // Register both base endpoints and group-timesheets aliases for optimal frontend-backend parity

  router.get("/timesheets", handleGetTimesheets);

  router.get("/group-timesheets", handleGetTimesheets);


  router.get("/group-timesheets/preview", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { deployment_group_id, start_date, end_date } = req.query;
      if (!deployment_group_id || !start_date || !end_date) {
        return res.status(400).json({ error: "Missing required query parameters" });
      }

      const dg = await prisma.deploymentGroup.findUnique({
        where: { id: deployment_group_id as string },
        include: { workers: { include: { worker: true } } }
      });
      if (!dg) return res.status(404).json({ error: "Deployment group not found" });

      const sDate = new Date(start_date as string);
      const eDate = new Date(end_date as string);
      if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) {
        return res.status(400).json({ error: "Invalid date format provided" });
      }
      if (eDate.getTime() < sDate.getTime()) {
        return res.status(400).json({ error: "end_date must be on or after start_date." });
      }
      if ((eDate.getTime() - sDate.getTime()) / (24 * 60 * 60 * 1000) > 366) {
        return res.status(400).json({ error: "Date range cannot exceed 366 days." });
      }
      sDate.setHours(0, 0, 0, 0);
      eDate.setHours(23, 59, 59, 999);

      const attendanceSums = await prisma.attendance.groupBy({
        by: ["worker_id"],
        where: {
          deployment_group_id: deployment_group_id as string,
          work_date: {
            gte: sDate,
            lte: eDate
          }
        },
        _sum: { regular_hours: true, overtime_hours: true }
      });
      const hoursByWorker = new Map(attendanceSums.map(a => [a.worker_id, a._sum]));

      const previewData = dg.workers.map(dgw => {
        const agg = hoursByWorker.get(dgw.worker_id);
        const regular_hours = Number(agg?.regular_hours || 0);
        const overtime_hours = Number(agg?.overtime_hours || 0);
        const client_rate = parseFloat(dgw.client_regular_rate?.toString() || "0");
        const client_ot_rate = parseFloat(dgw.client_overtime_rate?.toString() || "0");

        return {
          worker_id: dgw.worker_id,
          worker: dgw.worker || { first_name: "Unknown", last_name: "Worker", worker_code: "N/A" },
          trade: dgw.trade || dgw.worker?.trade || "Labourer",
          regular_hours,
          overtime_hours,
          estimated_billing: (regular_hours * client_rate) + (overtime_hours * client_ot_rate)
        };
      });

      res.json(maskEntity(previewData, role));
    } catch (e) {
      console.error("Error in timesheet preview generation:", e);
      sendServerError(res, req, e, "Failed to generate timesheet preview");
    }
  });


  router.get("/timesheets/:id", handleGetTimesheetDetail);

  router.get("/group-timesheets/:id", handleGetTimesheetDetail);


  router.post("/timesheets", handleCreateTimesheet);

  router.post("/group-timesheets", handleCreateTimesheet);


  router.put("/timesheets/:id", handleUpdateTimesheet);

  router.put("/group-timesheets/:id", handleUpdateTimesheet);

  router.put("/group-timesheets/:id/approve", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    // Only force APPROVED if caller didn't explicitly specify DRAFT/REJECTED
    if (!req.body.status || req.body.status === "APPROVED") {
      req.body.status = "APPROVED";
    }
    await handleUpdateTimesheet(req, res);
  });

  // Bilingual Aramco/SABIC-Ready Client Sign-Off Timesheet PDF
  router.get(["/group-timesheets/:id/print-pdf", "/timesheets/:id/print-pdf"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const ts = await prisma.groupTimesheet.findUnique({
        where: { id: req.params.id },
        include: {
          deployment_group: true,
          manpower_requirement: { include: { client: true, contract: true, project: true } },
          workers: { include: { worker: true, deployment_group_worker: true } }
        }
      });
      if (!ts) return res.status(404).json({ error: "Timesheet not found" });

      const settings = await getSystemSettings();
      const maskFin = shouldMask(role, "finance_totals");
      const totalReg = ts.workers.reduce((s, w) => s + Number(w.approved_regular_hours || w.regular_hours || 0), 0);
      const totalOt = ts.workers.reduce((s, w) => s + Number(w.approved_overtime_hours || w.overtime_hours || 0), 0);
      let grandBilling = 0;

      const rowsHtml = ts.workers.map((w, idx) => {
        const reg = Number(w.approved_regular_hours || w.regular_hours || 0);
        const ot = Number(w.approved_overtime_hours || w.overtime_hours || 0);
        const cReg = Number(w.deployment_group_worker?.client_regular_rate || 0);
        const cOt = Number(w.deployment_group_worker?.client_overtime_rate || 0);
        const lineBill = roundHalala(reg * cReg + ot * cOt);
        grandBilling = roundHalala(grandBilling + lineBill);
        return `<tr>
          <td style="text-align:center">${idx + 1}</td>
          <td><b>${escapeHtml(w.worker?.code || "—")}</b></td>
          <td>${escapeHtml(w.worker?.full_name || "Worker")}</td>
          <td>${escapeHtml(w.worker?.iqama_number || "—")}</td>
          <td>${escapeHtml(w.deployment_group_worker?.trade || w.worker?.trade || "—")}</td>
          <td style="text-align:right">${reg.toFixed(1)}</td>
          <td style="text-align:right">${ot.toFixed(1)}</td>
          <td style="text-align:right"><b>${(reg + ot).toFixed(1)}</b></td>
          ${maskFin ? "" : `<td style="text-align:right">SAR ${lineBill.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>`}
        </tr>`;
      }).join("");

      const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Timesheet Sign-Off ${escapeHtml(ts.code)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11px; margin: 24px; }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 16px; }
  .title { font-size: 16px; font-weight: 800; color: #1e1b4b; }
  .subtitle { font-size: 11px; color: #475569; margin-top: 2px; }
  .meta-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; margin-bottom: 14px; }
  .meta-item label { font-size: 9px; text-transform: uppercase; color: #64748b; display: block; font-weight: 700; }
  .meta-item span { font-size: 11px; font-weight: 700; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #1e1b4b; color: #fff; padding: 7px 6px; text-align: left; font-size: 10px; text-transform: uppercase; }
  td { border: 1px solid #e2e8f0; padding: 6px; font-size: 10px; }
  tfoot td { background: #f1f5f9; font-weight: 800; }
  .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 32px; }
  .sig-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; min-height: 85px; }
  .sig-title { font-weight: 700; font-size: 10px; text-transform: uppercase; color: #334155; border-bottom: 1px dashed #cbd5e1; padding-bottom: 4px; margin-bottom: 28px; }
  .sig-line { font-size: 9px; color: #64748b; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title">${escapeHtml(settings.companyName)}</div>
      <div class="subtitle">${escapeHtml(settings.companyNameAr || "")} • CR: ${escapeHtml(settings.crNumber)} • VAT: ${escapeHtml(settings.vatRegistrationNumber || settings.vatNumber)}</div>
    </div>
    <div style="text-align:right">
      <div class="title">MANPOWER TIMESHEET / كشف ساعات العمل</div>
      <div class="subtitle">Ref: <b>${escapeHtml(ts.code)}</b> • Status: <b>${escapeHtml(ts.status)}</b></div>
    </div>
  </div>
  <div class="meta-grid">
    <div class="meta-item"><label>Client / العميل</label><span>${escapeHtml(ts.manpower_requirement?.client?.name || "—")}</span></div>
    <div class="meta-item"><label>Contract / العقد</label><span>${escapeHtml(ts.manpower_requirement?.contract?.code || "—")}</span></div>
    <div class="meta-item"><label>Crew / المجموعة</label><span>${escapeHtml(ts.deployment_group?.name || ts.deployment_group?.code || "—")}</span></div>
    <div class="meta-item"><label>Site Location / الموقع</label><span>${escapeHtml(ts.deployment_group?.site_location || ts.manpower_requirement?.site_location || "—")}</span></div>
    <div class="meta-item"><label>Billing Period / الفترة</label><span>${format(new Date(ts.period_start), "yyyy-MM-dd")} to ${format(new Date(ts.period_end), "yyyy-MM-dd")}</span></div>
    <div class="meta-item"><label>Total Crew Headcount</label><span>${ts.workers.length} Workers</span></div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="text-align:center">#</th>
        <th>Code</th>
        <th>Worker Full Name</th>
        <th>Iqama / ID</th>
        <th>Trade</th>
        <th style="text-align:right">Reg Hrs</th>
        <th style="text-align:right">OT Hrs</th>
        <th style="text-align:right">Total Hrs</th>
        ${maskFin ? "" : `<th style="text-align:right">Billable (Ex-VAT)</th>`}
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="5" style="text-align:right">TOTAL APPROVED HOURS / إجمالي الساعات المعتمدة</td>
        <td style="text-align:right">${totalReg.toFixed(1)}</td>
        <td style="text-align:right">${totalOt.toFixed(1)}</td>
        <td style="text-align:right">${(totalReg + totalOt).toFixed(1)}</td>
        ${maskFin ? "" : `<td style="text-align:right">SAR ${grandBilling.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>`}
      </tr>
    </tfoot>
  </table>
  <div class="sig-grid">
    <div class="sig-box"><div class="sig-title">1. Site Supervisor / مشرف الموقع</div><div class="sig-line">Name / Signature / Date</div></div>
    <div class="sig-box"><div class="sig-title">2. GCM Operations / عمليات القوى العاملة</div><div class="sig-line">Approved by: ${escapeHtml(ts.approved_by || "Pending")}</div></div>
    <div class="sig-box"><div class="sig-title">3. Client Representative / ممثل العميل</div><div class="sig-line">Client Stamp / Signature / Date</div></div>
  </div>
</body>
</html>`;

      const pdfBuffer = await generatePdfFromHtml(html);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="Timesheet_${ts.code}.pdf"`);
      res.send(pdfBuffer);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to generate timesheet sign-off PDF");
    }
  });

  // --- REQUIREMENT WORKFLOW & TRANSITIONS ---

  router.post("/requirements/:id/submit", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status !== "DRAFT") {
        return res.status(400).json({ error: "Only DRAFT requirements can be submitted" });
      }
      if (!record.lines || record.lines.length === 0) {
        return res.status(400).json({ error: "At least one requirement line is required before submission" });
      }
      const user = (req as any).user;
      const updated = await projectOperation(prisma,'manpowerRequirement','update',{
        where: { id },
        data: {
          status: "PENDING_APPROVAL",
          submitted_by: formatAuditUser(user || role),
          submitted_at: new Date()
        }
      });
      await logAudit(
        "SUBMIT",
        "ManpowerRequirement",
        id,
        `Requirement submitted for approval by ${role}`,
        user || role
      );
      await notifyApproverRoles(
        APPROVAL_ROUTING_MATRIX.manpower_requirement.requiredRoles,
        "Manpower Requisition Pending Approval",
        `Manpower Requisition ${updated.code} (${updated.request_title}) requires approval from Manpower Manager or Executive Director.`,
        { excludeUserId: user?.id, projectId: updated.project_id }
      ).catch(() => {});
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to submit requirement");
    }
  });


  router.post("/requirements/:id/approve", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status !== "PENDING_APPROVAL") {
        return res.status(400).json({ error: "Only PENDING_APPROVAL requirements can be approved" });
      }
      
      const user = (req as any).user;
      const actorIdentity = user?.email || user?.name || role;
      // Rule: Creator cannot approve own request (compare real user identity, not role)
      const isSelfApproval =
        Boolean(record.requested_by) &&
        (record.requested_by === user?.email ||
          record.requested_by === user?.name ||
          record.requested_by === user?.id ||
          record.requested_by === role);
      if (isSelfApproval) {
        if (role !== "System Admin" && role !== "MD / Executive Director") {
          return res.status(403).json({ error: "Request creator cannot approve their own requirement" });
        }
      }

      const updated = await projectOperation(prisma,'manpowerRequirement','update',{
        where: { id },
        data: {
          status: "APPROVED",
          approved_by: actorIdentity,
          approved_at: new Date()
        }
      });
      await logAudit(
        "APPROVE",
        "ManpowerRequirement",
        id,
        `Requirement approved by ${role}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to approve requirement");
    }
  });


  router.post("/requirements/:id/reject", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const { rejection_reason } = req.body;
      if (!rejection_reason) {
        return res.status(400).json({ error: "Rejection reason is required" });
      }
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status !== "PENDING_APPROVAL") {
        return res.status(400).json({ error: "Only PENDING_APPROVAL requirements can be rejected" });
      }
      const updated = await projectOperation(prisma,'manpowerRequirement','update',{
        where: { id },
        data: {
          status: "REJECTED",
          rejected_by: role,
          rejected_at: new Date(),
          rejection_reason: rejection_reason
        }
      });
      await logAudit(
        "REJECT",
        "ManpowerRequirement",
        id,
        `Requirement rejected by ${role}. Reason: ${rejection_reason}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to reject requirement");
    }
  });


  router.post("/requirements/:id/cancel", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const { cancellation_reason } = req.body;
      if (!cancellation_reason) {
        return res.status(400).json({ error: "Cancellation reason is required" });
      }
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status === "COMPLETED") {
        return res.status(409).json({ error: "Cannot cancel a COMPLETED manpower requirement." });
      }
      const updated = await projectOperation(prisma,'manpowerRequirement','update',{
        where: { id },
        data: {
          status: "CANCELLED",
          cancelled_by: (req as any).user?.email || (req as any).user?.name || role,
          cancelled_at: new Date(),
          cancellation_reason: cancellation_reason
        }
      });
      await logAudit(
        "CANCEL",
        "ManpowerRequirement",
        id,
        `Requirement cancelled by ${role}. Reason: ${cancellation_reason}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to cancel requirement");
    }
  });


  router.get("/requirements/:id/fulfilment", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: {
          lines: true,
          deployment_groups: {
            include: { workers: { include: { worker: true } } }
          }
        }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });

      const linesData = record.lines.map(line => {
        const reserved = line.reserved_quantity || 0;
        const assigned = line.assigned_quantity || 0;
        const mobilized = line.mobilized_quantity || 0;
        const active = line.active_quantity || 0;
        const remaining = Math.max(0, line.required_quantity - active);
        const fulfilmentPercentage = line.required_quantity > 0 ? (assigned / line.required_quantity) * 100 : 0;
        const mobilizationPercentage = line.required_quantity > 0 ? (mobilized / line.required_quantity) * 100 : 0;

        return {
          id: line.id,
          code: line.code,
          trade: line.trade,
          required: line.required_quantity,
          reserved,
          assigned,
          mobilized,
          active,
          remaining,
          fulfilmentPercentage,
          mobilizationPercentage
        };
      });

      res.json(maskEntity({
        requirement_id: record.id,
        code: record.code,
        status: record.status,
        lines: linesData
      }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch fulfilment details");
    }
  });



  router.get("/requirements/:id/workers", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const where = { manpower_requirement_id: req.params.id };
      const [rawItems, total] = await Promise.all([
        prisma.workerAssignment.findMany({
          where,
          include: { worker: true, deployment_group: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          ...paginationPrismaArgs(pagination),
        }),
        prisma.workerAssignment.count({ where }),
      ]);
      const { items, nextCursor } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
      res.json({ items: maskEntity(items, role), nextCursor });
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to load workers");
    }
  });


  router.post("/requirements/:id/mobilization/bulk", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { id } = req.params;
      const { action, selectedIds } = req.body; 

      if (!action) return res.status(400).json({ error: "Missing action" });

      let whereClause: any = { worker_assignment: { manpower_requirement_id: id } };
      if (selectedIds && selectedIds.length > 0) {
        whereClause.id = { in: selectedIds };
      }

      let dataToUpdate: any = {};
      if (action === "MARK_GATE_PASS") dataToUpdate.gate_pass_status = "CLEARED";
      if (action === "MARK_TRANSPORT") dataToUpdate.transport_status = "CLEARED";
      if (action === "MARK_SAFETY") dataToUpdate.safety_induction_status = "CLEARED";
      if (action === "MARK_PPE") dataToUpdate.ppe_issue_status = "CLEARED";
      if (action === "MARK_MEDICAL") dataToUpdate.medical_clearance_status = "CLEARED";
      if (action === "MARK_SITE_ACCESS") dataToUpdate.site_access_status = "CLEARED";
      if (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE") {
        // Capture only not-yet-deployed records BEFORE mutating status so updates & counters are exact and idempotent
        whereClause.status = { not: "DEPLOYED" };
        dataToUpdate.status = "DEPLOYED";
        dataToUpdate.actual_mobilization_date = new Date();
      }

      const targetMobs = (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE")
        ? await prisma.mobilizationRecord.findMany({
            where: whereClause,
            include: { worker_assignment: true }
          })
        : [];

      // Wave M5: Hard KSA Compliance Gate before bulk mobilization
      if (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE") {
        const blockedWorkers: Array<{ workerId: string; reasons: string[] }> = [];
        for (const mob of targetMobs) {
          const gate = await dispatchEligibility(prisma,"manpower",{workerId:mob.worker_id},new Date());
          if (gate.status === "BLOCKED") {
            blockedWorkers.push({ workerId: mob.worker_id, reasons: gate.blockingReasons });
          }
        }
        if (blockedWorkers.length > 0) {
          return res.status(409).json({
            error: `KSA Compliance Gate blocked bulk mobilization for ${blockedWorkers.length} worker(s).`,
            code: "WORKER_COMPLIANCE_BLOCKED",
            blockedWorkers,
          });
        }
        dataToUpdate.complianceGateStatus = "PASSED";
      }

      const updateWhere = (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE")
        ? { id: { in: targetMobs.map(m => m.id) } }
        : whereClause;

      await prisma.mobilizationRecord.updateMany({
        where: updateWhere,
        data: dataToUpdate
      });

      // If mobilized, update worker assignments and recompute exact requirement line counters & deployment status
      if (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE") {
         const touchedLineIds = new Set<string>();
         const touchedWorkerIds: string[] = [];
         for (const mob of targetMobs) {
           if (mob.worker_assignment) {
             await projectOperation(prisma,'workerAssignment','update',{
               where: { id: mob.worker_assignment.id },
               data: { status: "MOBILIZED" }
             });
             touchedWorkerIds.push(mob.worker_assignment.worker_id);
             if (mob.worker_assignment.manpower_requirement_line_id) {
               touchedLineIds.add(mob.worker_assignment.manpower_requirement_line_id);
             }
           }
         }
         for (const lid of touchedLineIds) {
           await recomputeRequirementLineCounters(prisma, lid);
         }
         if (touchedWorkerIds.length > 0) {
           await syncWorkerDeploymentStatus(touchedWorkerIds);
         }
      }

      res.json({ success: true });
    } catch (error) {
      console.error(error);
      sendServerError(res, req, error, "Failed to update mobilization");
    }
  });
  router.get("/requirements/:id/mobilization", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const where = { worker_assignment: { manpower_requirement_id: req.params.id } };
      const [rawItems, total] = await Promise.all([
        prisma.mobilizationRecord.findMany({
          where,
          include: { worker_assignment: { include: { worker: true, deployment_group: true } } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          ...paginationPrismaArgs(pagination),
        }),
        prisma.mobilizationRecord.count({ where }),
      ]);
      const { items, nextCursor } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
      res.json({ items: maskEntity(items, role), nextCursor });
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to load mobilization records");
    }
  });


  router.post('/requirements/:id/timesheets',async(req,res)=>{
    const actor=(req as any).user;
    if(!hasPermission(actor?.role,'manpower','create')&&!hasPermission(actor?.role,'manpower','edit'))return res.status(403).json({error:'Access denied'});
    try{
      const result=await createManpowerTimesheet({requirementId:req.params.id,groupId:req.body.deployment_group_id,periodStart:req.body.period_start,periodEnd:req.body.period_end,workerAttendance:req.body.workers_attendance,notes:req.body.notes},getAuthenticatedActor(req));
      res.status(result.statusCode).json(maskEntity({message:result.idempotent?'Existing timesheet returned':'Timesheet created successfully',timesheet:result.timesheet,idempotent:result.idempotent},actor.role));
    }catch(error:any){sendRouteError(res, req, error, error?.httpStatus, 'Failed to create timesheet', () => ({error:error.httpStatus?error.message:'Failed to create timesheet',code:error.code||'TIMESHEET_CREATION_FAILED'}));}
  });
  router.get("/requirements/:id/timesheets", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const where = {
        OR: [
          { manpower_requirement_id: req.params.id },
          { deployment_group: { manpower_requirement_id: req.params.id } }
        ]
      };
      const [rawItems, total] = await Promise.all([
        prisma.groupTimesheet.findMany({
          where,
          include: { deployment_group: true },
          orderBy: [{ created_at: "desc" }, { id: "desc" }],
          ...paginationPrismaArgs(pagination),
        }),
        prisma.groupTimesheet.count({ where }),
      ]);
      const { items, nextCursor } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
      res.json({ items: maskEntity(items, role), nextCursor });
    } catch (e) {
      console.error(e);
      sendServerError(res, req, e, "Failed to load timesheets");
    }
  });

  router.get("/requirements/:id/matching", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });

      const requestedTrades = record.lines.map(l => l.trade);
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const where = {
        personnelDomain: MANPOWER_DOMAIN,
        trade: { in: requestedTrades },
        status: { in: ["ACTIVE", "STANDBY", "AVAILABLE"] }
      };

      const [rawWorkers, total] = await Promise.all([
        prisma.worker.findMany({
          where,
          orderBy: [{ code: "asc" }, { id: "asc" }],
          ...paginationPrismaArgs(pagination),
        }),
        prisma.worker.count({ where }),
      ]);
      const { items: matchingWorkers } = applyPaginationHeaders(res, rawWorkers, pagination.limit, total);

      res.json(maskEntity(matchingWorkers, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch matching workers");
    }
  });


  router.get("/requirements/:id/deployment-groups", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const where = { manpower_requirement_id: id };
      const [rawGroups, total] = await Promise.all([
        prisma.deploymentGroup.findMany({
          where,
          include: { workers: { include: { worker: true } } },
          orderBy: [{ created_at: "desc" }, { id: "desc" }],
          ...paginationPrismaArgs(pagination),
        }),
        prisma.deploymentGroup.count({ where }),
      ]);
      const { items: groups } = applyPaginationHeaders(res, rawGroups, pagination.limit, total);
      res.json(maskEntity(groups, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch linked deployment groups");
    }
  });


  // SINGLE-PAGE REGISTRATION WORKFLOW
  router.post("/requirements/:id/workers/register", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create") && !hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { id } = req.params;
      let workersToRegister = req.body.workers || [req.body]; // support bulk or single

      const requirement = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });

      if (!requirement) {
        return res.status(404).json({ error: "Requirement not found" });
      }

      const results = { submitted: workersToRegister.length, success: 0, reused: 0, blocked: 0, errors: [] as any[] };
      const createdAssignments = [];

      for (const workerData of workersToRegister) {
        try {
          await prisma.$transaction(async (tx) => {
            // Find existing worker by unique identifiers if provided
            let worker = null;
            const idNumber = workerData.iqama_number || workerData.national_id;
            if (idNumber || workerData.passport_number) {
              const orConditions = [];
              if (idNumber) orConditions.push({ iqama_number: idNumber });
              if (workerData.passport_number) orConditions.push({ passport_number: workerData.passport_number });

              if (orConditions.length > 0) {
                worker = await tx.worker.findFirst({
                  where: { OR: orConditions }
                });
              }
            }

            let reused = false;
            if (worker) {
              if (worker.personnelDomain !== MANPOWER_DOMAIN) {
                results.blocked++;
                results.errors.push({ worker: workerData.full_name || "Unknown", reason: "Existing identity belongs to HR or requires HR domain review." });
                return;
              }
              await lockCrewWorkers(tx, [worker.id]);
              const availability = await checkWorkerCrossModuleAvailability(tx, worker.id);
              if (!availability.available) throw makeHttpError(409, availability.details || "Worker unavailable", "WORKER_ALREADY_COMMITTED");
              // Check if worker is already active on another requirement
              const activeAssignments = await tx.workerAssignment.findMany({
                where: {
                  worker_id: worker.id,
                  status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED", "RESERVED"] }
                }
              });

              if (activeAssignments.length > 0) {
                // Block assignment
                results.blocked++;
                results.errors.push({ worker: workerData.full_name || "Unknown", reason: "Worker already assigned and active on another requirement." });
                return; // skip to next worker in loop by returning from transaction callback
              }
              reused = true;
            } else {
              // Create new worker
              const workerCode = await generateCode("WRK", "manpower", undefined, tx);
              worker = await tx.worker.create({
                data: {
                  personnelDomain: MANPOWER_DOMAIN,
                  employmentType: "FREELANCER",
                  code: workerCode,
                  full_name: workerData.full_name,
                  first_name: workerData.full_name.split(" ")[0] || "Unknown",
                  last_name: workerData.full_name.split(" ").slice(1).join(" ") || "Unknown",
                  trade: workerData.trade || "General Laborer",
                  job_title: workerData.job_title || workerData.trade || "Worker",
                  nationality: workerData.nationality || "Unknown",
                  iqama_number: idNumber || null,
                  passport_number: workerData.passport_number || null,
                  phone: workerData.mobile_number || workerData.phone || null,
                  base_salary: workerData.basic_salary || workerData.base_salary || 0,
                  hourly_rate: workerData.hourly_rate || 0,
                  overtime_rate: workerData.overtime_rate || 0,
                  housing_allowance: workerData.housing_allowance || workerData.accommodation_allowance || 0,
                  transportation_allowance: workerData.transportation_allowance || 0,
                  other_allowances: Number(workerData.other_allowances || 0) + Number(workerData.food_allowance || 0),
                  status: "ACTIVE",
                  deploymentStatus: "BENCH",
                  notes: workerData.employee_number ? `Employee #${workerData.employee_number}` : null
                }
              });
            }

            // Find matching requirement line
            let reqLine = requirement.lines.find(l => l.trade === worker?.trade || l.job_title === worker?.trade);
            if (!reqLine && workerData.line_id) {
              reqLine = requirement.lines.find(l => l.id === workerData.line_id);
            }
            if (!reqLine && requirement.lines.length > 0) {
              reqLine = requirement.lines[0]; // fallback to first line if single trade req
            }

            if (!reqLine || !worker) {
              throw new Error("Could not match worker trade to requirement line");
            }

            // Create Worker Assignment
            const assignmentCode = await generateCode("WAS", "manpower", undefined, tx);
            const assignment = await projectOperation(tx,'workerAssignment','create',{
              data: {
                code: assignmentCode,
                manpower_requirement_id: requirement.id,
                manpower_requirement_line_id: reqLine.id,
                worker_id: worker.id,
                client_id: requirement.client_id,
                clientId: requirement.client_id,
                contract_id: requirement.contract_id,
                contractId: requirement.contract_id,
                project_id: requirement.project_id,
                projectId: requirement.project_id,
                status: "RESERVED",
                start_date: new Date(),
              }
            });

            // Update Requirement Line counts
            await tx.manpowerRequirementLine.update({
              where: { id: reqLine.id },
              data: {
                reserved_quantity: { increment: 1 },
                assigned_quantity: { increment: 1 },
                remaining_quantity: { decrement: 1 },
              }
            });

            // Update decoupled Worker deploymentStatus (never overwrite HR status)
            await tx.worker.update({
              where: { id: worker.id },
              data: { deploymentStatus: "ALLOCATED" }
            });

            // Audit using tx inside transaction
            await tx.auditLog.create({ 
              data: { 
                code: "AUDIT-" + Date.now() + "-" + Math.floor(Math.random()*10000), 
                actorId: (req as any).user?.id || "SYSTEM",
                action: "REGISTER_WORKER", 
                entity: "MANPOWER_REQUIREMENT", 
                entityId: requirement.id, 
                details: `Registered and assigned ${worker.full_name} (${worker.code}) (Reused: ${reused})` 
              } 
            });

            createdAssignments.push(assignment);
            results.success++;
            if (reused) results.reused++;

          }, { timeout: 20000, maxWait: 10000 }); // end transaction
        } catch (err: any) {
          results.errors.push({ worker: workerData.full_name || "Unknown", reason: err.message });
        }
      }

      // Final recalculation of percentages for requirement lines
      for (const line of requirement.lines) {
        const updatedLine = await prisma.manpowerRequirementLine.findUnique({ where: { id: line.id } });
        if (updatedLine && updatedLine.required_quantity > 0) {
          const fulfilment_percentage = (updatedLine.assigned_quantity / updatedLine.required_quantity) * 100;
          await prisma.manpowerRequirementLine.update({
            where: { id: line.id },
            data: { fulfilment_percentage }
          });
        }
      }

      res.json(results);
    } catch (error) {
      console.error(error);
      sendServerError(res, req, error, "Failed to register workers");
    }
  });
  router.post("/requirements/:id/workers/reserve", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const { worker_ids } = req.body;
      if (!Array.isArray(worker_ids)) {
        return res.status(400).json({ error: "Invalid worker list" });
      }

      await prisma.worker.updateMany({
        where: { id: { in: worker_ids }, personnelDomain: MANPOWER_DOMAIN },
        data: { deploymentStatus: "ALLOCATED" }
      });

      const reqRecord = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (reqRecord) {
        for (const line of reqRecord.lines) {
          const matchedCount = await prisma.worker.count({
            where: {
              id: { in: worker_ids },
              trade: line.trade
            }
          });
          if (matchedCount > 0) {
            await prisma.manpowerRequirementLine.update({
              where: { id: line.id },
              data: {
                reserved_quantity: { increment: matchedCount }
              }
            });
          }
        }
      }

      res.json({ success: true, message: `Successfully reserved ${worker_ids.length} workers` });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to reserve workers");
    }
  });


  router.post("/requirements/:id/workers/bulk-match", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });

      const results = [];
      for (const line of record.lines) {
        const available = await prisma.worker.findMany({
          where: {
            personnelDomain: MANPOWER_DOMAIN,
            trade: line.trade,
            status: { in: ["ACTIVE", "AVAILABLE", "STANDBY"] }
          },
          take: line.required_quantity
        });
        results.push({
          line_id: line.id,
          trade: line.trade,
          required: line.required_quantity,
          matched: available.map(w => ({ id: w.id, code: w.code, full_name: w.full_name }))
        });
      }
      res.json(maskEntity(results, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to perform bulk matching");
    }
  });


  router.post("/requirements/:id/deployment-groups", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      req.body.manpower_requirement_id = id;
      const count = await prisma.deploymentGroup.count();
      req.body.code = `DG-${String(count + 1).padStart(4, '0')}`;
      const requirement = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!requirement) {
        return res.status(404).json({ error: "Manpower Requirement not found" });
      }
      const newGroup = await prisma.deploymentGroup.create({
        data: {
          code: req.body.code,
          manpower_requirement_id: requirement.id,
          name: req.body.name || `Deployment Group for ${requirement.code}`,
          client_id: requirement.client_id,
          contract_id: requirement.contract_id,
          project_id: requirement.project_id,
          site_location: req.body.site_location || requirement.site_location,
          supervisor_id: req.body.supervisor_id,
          coordinator_id: req.body.coordinator_id,
          shift_type: req.body.shift_type || requirement.shift_type,
          standard_hours_per_day: req.body.standard_hours_per_day ? parseFloat(req.body.standard_hours_per_day) : requirement.standard_hours_per_day,
          standard_days_per_week: req.body.standard_days_per_week ? parseInt(req.body.standard_days_per_week) : requirement.standard_days_per_week,
          start_date: req.body.start_date ? new Date(req.body.start_date) : new Date(),
          planned_end_date: req.body.planned_end_date ? new Date(req.body.planned_end_date) : null,
          status: req.body.status || "DRAFT",
          created_by: req.body.created_by || "Admin",
          notes: req.body.notes
        }
      });
      res.status(201).json(maskEntity(newGroup, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to create deployment group via alias");
    }
  });

  // --- DEPLOYMENT GROUP LIFECYCLE & ASSIGNMENTS ---

  router.post(["/deployment-groups/:id/workers/bulk-add", "/deployment-groups/:id/bulk-add", "/deployment-groups/:id/workers"], async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const worker_ids = req.body.worker_ids || req.body.workerIds;
      if (!Array.isArray(worker_ids)) return res.status(400).json({ error: "Invalid worker list" });

      const outcome = await withSerializableTransaction(async tx => {
        await lockCrewWorkers(tx, worker_ids);
        const dg = await tx.deploymentGroup.findUnique({
          where: { id: dgId },
          include: { manpower_requirement: { include: { lines: true } } }
        });
        if (!dg) throw makeHttpError(404, "Deployment group not found", "GROUP_NOT_FOUND");
        if (!dg.manpower_requirement.lines.length) throw makeHttpError(400, "Configure trade lines first.", "MISSING_TRADE");
        const actorName = (req as any).user?.name || (req as any).user?.email || role;
        for (const id of worker_ids) await checkCrewPlacement(tx, id, dg);
        const created = [];
        for (const workerId of worker_ids) {
          const uniqueSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
          const code = `ASG-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
          const worker = await tx.worker.findUnique({ where: { id: workerId } });
          const matchedLine = dg.manpower_requirement.lines.find(l => l.trade === worker?.trade) || dg.manpower_requirement.lines[0];
          await requireCrewEligibility(tx,workerId,req);
          const ksaRates = computeKsaWorkerRates(worker);

          const asg = await projectOperation(tx,'workerAssignment','create',{
            data: {
              code,
              manpower_requirement_id: dg.manpower_requirement_id,
              manpower_requirement_line_id: matchedLine.id,
              deployment_group_id: dg.id,
              client_id: dg.client_id || null,
              clientId: dg.client_id || null,
              contract_id: dg.contract_id || null,
              contractId: dg.contract_id || null,
              project_id: dg.project_id || null,
              projectId: dg.project_id || null,
              worker_id: workerId,
              status: "ACTIVE",
              start_date: new Date()
            }
          });

          const dgwCode = `DGW-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
          await tx.deploymentGroupWorker.create({
            data: {
              code: dgwCode,
              deployment_group_id: dg.id,
              worker_id: workerId,
              manpower_requirement_id: dg.manpower_requirement_id,
              manpower_requirement_line_id: matchedLine.id,
              worker_assignment_id: asg.id,
              trade: worker?.trade || "Labourer",
              job_title: worker?.job_title || worker?.trade || "Labourer",
              client_regular_rate: matchedLine.client_regular_rate || 0,
              client_overtime_rate: matchedLine.client_overtime_rate || 0,
              worker_regular_cost_rate: ksaRates.regularRate,
              worker_overtime_cost_rate: ksaRates.overtimeRate,
              burdenMultiplier: ksaRates.burdenMultiplier,
              burdenedHourlyCost: ksaRates.burdenedHourlyCost,
              start_date: new Date(),
              status: "ACTIVE",
              added_by: actorName
            }
          });

          const mobCode = `MOB-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
          await tx.mobilizationRecord.create({
            data: {
              code: mobCode,
              manpower_requirement_id: dg.manpower_requirement_id,
              deployment_group_id: dg.id,
              worker_assignment_id: asg.id,
              worker_id: workerId,
              transport_status: "PENDING",
              accommodation_status: "PENDING",
              site_access_status: "PENDING",
              gate_pass_status: "PENDING",
              safety_induction_status: "PENDING",
              medical_clearance_status: "PENDING",
              ppe_issue_status: "PENDING",
              planned_mobilization_date: new Date(),
              status: "PENDING"
            }
          });

          await recomputeRequirementLineCounters(tx, matchedLine.id);
          await syncWorkerDeploymentStatus(workerId, tx);
          created.push(asg);
        }
        return created.length;
      });
      res.json(maskEntity({ success: true, count: outcome }, role));
    } catch (e: any) {
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code, ...e.extra }));
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to bulk add workers");
    }
  });


  router.post("/deployment-groups/:id/workers/bulk-remove", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const { worker_ids } = req.body;
      if (!Array.isArray(worker_ids)) return res.status(400).json({ error: "Invalid worker list" });

      const outcome = await withSerializableTransaction(async tx => {
        await lockCrewWorkers(tx, [], worker_ids);
        const affected = await tx.deploymentGroupWorker.findMany({
          where: { deployment_group_id: dgId, worker_id: { in: worker_ids }, status: "ACTIVE" }
        });

        await tx.deploymentGroupWorker.updateMany({
          where: {
            deployment_group_id: dgId,
            worker_id: { in: worker_ids },
            status: "ACTIVE"
          },
          data: {
            status: "RELEASED",
            released_at: new Date(),
            release_reason: req.body?.reason || "Released from crew roster"
          }
        });

        await projectOperation(tx,'workerAssignment','updateMany',{
          where: {
            deployment_group_id: dgId,
            worker_id: { in: worker_ids },
            status: { in: ["ACTIVE", "MOBILIZED", "RESERVED", "DEPLOYED"] }
          },
          data: {
            status: "RELEASED",
            end_date: new Date()
          }
        });

        const lineIds = Array.from(new Set<string>(affected.map(a => a.manpower_requirement_line_id).filter(Boolean)));
        for (const lid of lineIds) {
          await recomputeRequirementLineCounters(tx, lid);
        }
        await syncWorkerDeploymentStatus(affected.map(a => a.worker_id), tx);
        return affected.length;
      });
      res.json({ success: true, count: outcome });
    } catch (e: any) {
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code, ...e.extra }));
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to bulk remove workers");
    }
  });


  router.post("/deployment-groups/:id/workers/:workerId/replace", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const originalWorkerId = req.params.workerId;
      const { replacement_worker_id, reason } = req.body;
      if (!replacement_worker_id) {
        return res.status(400).json({ error: "Replacement worker ID is required" });
      }

      const actorUser = (req as any).user;
      const actorName = actorUser?.name || actorUser?.email || role;

      await withSerializableTransaction(async (tx) => {
        await lockCrewWorkers(tx, [replacement_worker_id], [originalWorkerId]);
        const dg = await tx.deploymentGroup.findUnique({ where: { id: dgId } });
        if (!dg) {
          const err: any = new Error("Deployment group not found");
          err.httpStatus = 404;
          throw err;
        }
        if (["COMPLETED", "RELEASED", "CANCELLED"].includes(String(dg.status || "").toUpperCase())) {
          const err: any = new Error(`Cannot replace workers in ${dg.status} deployment group ${dg.code}.`);
          err.httpStatus = 400;
          throw err;
        }

        const originalDgw = await tx.deploymentGroupWorker.findFirst({
          where: {
            deployment_group_id: dgId,
            worker_id: originalWorkerId,
            status: "ACTIVE"
          }
        });
        if (!originalDgw) {
          const err: any = new Error("Original active worker not found in deployment group");
          err.httpStatus = 404;
          throw err;
        }

        const replacementWorker = await tx.worker.findUnique({ where: { id: replacement_worker_id } });
        if (!replacementWorker) {
          const err: any = new Error("Replacement worker not found");
          err.httpStatus = 404;
          throw err;
        }
        const existingActiveDgw = await tx.deploymentGroupWorker.findFirst({
          where: { worker_id: replacement_worker_id, status: "ACTIVE" }
        });
        if (existingActiveDgw) {
          const err: any = new Error("Replacement worker is already actively deployed in a deployment group.");
          err.httpStatus = 400;
          err.code = "WORKER_ALREADY_DEPLOYED";
          throw err;
        }

        await checkCrewPlacement(tx, replacement_worker_id, dg);
        const availability = await checkWorkerCrossModuleAvailability(tx, replacement_worker_id, {
          excludeDeploymentGroupId: dgId,
          targetProjectId: dg.project_id,
          startDate: dg.start_date,
          endDate: dg.planned_end_date || dg.start_date,
        });
        if (!availability.available) {
          const err: any = new Error(availability.details || "Replacement worker is not available.");
          err.httpStatus = 409;
          err.code = "WORKER_ALREADY_COMMITTED";
          throw err;
        }

        await requireCrewEligibility(tx,replacement_worker_id,req);

        const ksaRates = computeKsaWorkerRates(replacementWorker);

        await tx.deploymentGroupWorker.update({
          where: { id: originalDgw.id },
          data: {
            status: "REPLACED",
            released_at: new Date(),
            release_reason: reason || "Replaced by other worker",
            replaced_by_worker_id: replacement_worker_id
          }
        });

        if (originalDgw.worker_assignment_id) {
          await projectOperation(tx, 'workerAssignment', 'update', {
            where: { id: originalDgw.worker_assignment_id },
            data: { status: "RELEASED", end_date: new Date() }
          });
        }

        const newAssignment = await projectOperation(tx, 'workerAssignment', 'create', {
          data: {
            code: `ASN-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`,
            worker_id: replacement_worker_id,
            manpower_requirement_id: originalDgw.manpower_requirement_id,
            manpower_requirement_line_id: originalDgw.manpower_requirement_line_id,
            deployment_group_id: dgId,
            client_id: dg.client_id || null,
            clientId: dg.client_id || null,
            contract_id: dg.contract_id || null,
            contractId: dg.contract_id || null,
            project_id: dg.project_id || null,
            projectId: dg.project_id || null,
            start_date: new Date(),
            status: "ACTIVE"
          }
        });

        const dgwCode = `DGW-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;

        await tx.deploymentGroupWorker.create({
          data: {
            code: dgwCode,
            deployment_group_id: dgId,
            worker_id: replacement_worker_id,
            manpower_requirement_id: originalDgw.manpower_requirement_id,
            manpower_requirement_line_id: originalDgw.manpower_requirement_line_id,
            worker_assignment_id: newAssignment.id,
            trade: replacementWorker.trade || originalDgw.trade,
            job_title: replacementWorker.job_title || originalDgw.job_title,
            client_regular_rate: originalDgw.client_regular_rate,
            client_overtime_rate: originalDgw.client_overtime_rate,
            worker_regular_cost_rate: ksaRates.regularRate,
            worker_overtime_cost_rate: ksaRates.overtimeRate,
            burdenMultiplier: ksaRates.burdenMultiplier,
            burdenedHourlyCost: ksaRates.burdenedHourlyCost,
            start_date: new Date(),
            status: "ACTIVE",
            replacement_for_worker_id: originalWorkerId,
            added_by: actorName
          }
        });

        // Auto-create mobilization record for the incoming replacement worker
        await tx.mobilizationRecord.create({
          data: {
            code: `MOB-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`,
            manpower_requirement_id: originalDgw.manpower_requirement_id,
            deployment_group_id: dgId,
            worker_assignment_id: newAssignment.id,
            worker_id: replacement_worker_id,
            transport_status: "PENDING",
            accommodation_status: "PENDING",
            site_access_status: "PENDING",
            gate_pass_status: "PENDING",
            safety_induction_status: "PENDING",
            medical_clearance_status: "PENDING",
            ppe_issue_status: "PENDING",
            planned_mobilization_date: new Date(),
            status: "PENDING",
            notes: `Replacement mobilization for worker ${originalWorkerId}`
          }
        });

        await recomputeRequirementLineCounters(tx, originalDgw.manpower_requirement_line_id);
        await syncWorkerDeploymentStatus([originalWorkerId, replacement_worker_id], tx);
        await logAudit(
          "UPDATE",
          "DeploymentGroup",
          dgId,
          `Replaced worker ${originalWorkerId} with ${replacement_worker_id} (${replacementWorker.full_name || replacementWorker.code})${reason ? `: ${reason}` : ""}`,
          actorUser || role,
          tx
        );
      });

      res.json({ success: true, message: "Worker replaced successfully in deployment group" });
    } catch (e: any) {
      if (!e?.httpStatus && e?.status !== 429 && e?.status !== 503) { console.error(e); }
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code, ...e.extra }));
      sendServerError(res, req, e, "Failed to replace worker");
    }
  });

  // Transfer active worker atomically from one crew to another
  router.post("/deployment-groups/:id/workers/:workerId/transfer", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const fromDgId = req.params.id;
      const workerId = req.params.workerId;
      const { target_deployment_group_id, reason } = req.body;
      if (!target_deployment_group_id || target_deployment_group_id === fromDgId) {
        return res.status(400).json({ error: "A different target_deployment_group_id is required." });
      }

      const actorUser = (req as any).user;
      const actorName = actorUser?.name || actorUser?.email || role;
      const result = await withSerializableTransaction(async (tx) => {
        await lockCrewWorkers(tx, [workerId]);
        const currentDgw = await tx.deploymentGroupWorker.findFirst({
          where: { deployment_group_id: fromDgId, worker_id: workerId, status: "ACTIVE" },
          include: { worker: true }
        });
        if (!currentDgw) {
          const err: any = new Error("Active worker not found in source crew.");
          err.httpStatus = 404;
          throw err;
        }
        const targetDg = await tx.deploymentGroup.findUnique({
          where: { id: target_deployment_group_id },
          include: { manpower_requirement: { include: { lines: true } } }
        });
        if (!targetDg) {
          const err: any = new Error("Target deployment group not found.");
          err.httpStatus = 404;
          throw err;
        }
        if (["COMPLETED", "RELEASED", "CANCELLED"].includes(String(targetDg.status || "").toUpperCase())) {
          const err: any = new Error(`Cannot transfer worker into ${targetDg.status} deployment group ${targetDg.code}.`);
          err.httpStatus = 400;
          throw err;
        }
        await checkCrewPlacement(tx, workerId, targetDg, currentDgw);
        const matchedLine = targetDg.manpower_requirement.lines.find((l: any) => l.trade === currentDgw.worker?.trade) || targetDg.manpower_requirement.lines[0];
        if (!matchedLine) {
          const err: any = new Error("Target crew's requirement has no trade lines.");
          err.httpStatus = 400;
          throw err;
        }

        const availability = await checkWorkerCrossModuleAvailability(tx, workerId, {
          excludeDeploymentGroupId: fromDgId,
          targetProjectId: targetDg.project_id,
          startDate: targetDg.start_date,
          endDate: targetDg.planned_end_date || targetDg.start_date,
        });
        if (!availability.available) {
          const err: any = new Error(availability.details || "Worker is not available for transfer.");
          err.httpStatus = 409;
          err.code = "WORKER_ALREADY_COMMITTED";
          throw err;
        }

        await requireCrewEligibility(tx,workerId,req);

        const ksaRates = computeKsaWorkerRates(currentDgw.worker);

        await tx.deploymentGroupWorker.update({
          where: { id: currentDgw.id },
          data: { status: "TRANSFERRED", released_at: new Date(), release_reason: reason || `Transferred to ${targetDg.code}` }
        });
        if (currentDgw.worker_assignment_id) {
          await projectOperation(tx,'workerAssignment','update',{
            where: { id: currentDgw.worker_assignment_id },
            data: { status: "TRANSFERRED", end_date: new Date() }
          });
        }

        const uniqueSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
        const newAsg = await projectOperation(tx,'workerAssignment','create',{
          data: {
            code: `ASG-${Date.now().toString().slice(-6)}-${uniqueSuffix}`,
            manpower_requirement_id: targetDg.manpower_requirement_id,
            manpower_requirement_line_id: matchedLine.id,
            deployment_group_id: targetDg.id,
            client_id: targetDg.client_id || null,
            clientId: targetDg.client_id || null,
            contract_id: targetDg.contract_id || null,
            contractId: targetDg.contract_id || null,
            project_id: targetDg.project_id || null,
            projectId: targetDg.project_id || null,
            worker_id: workerId,
            status: "ACTIVE",
            start_date: new Date(),
            notes: reason || `Transferred from crew ${fromDgId}`
          }
        });
        const newDgw = await tx.deploymentGroupWorker.create({
          data: {
            code: `DGW-${Date.now().toString().slice(-6)}-${uniqueSuffix}`,
            deployment_group_id: targetDg.id,
            worker_id: workerId,
            manpower_requirement_id: targetDg.manpower_requirement_id,
            manpower_requirement_line_id: matchedLine.id,
            worker_assignment_id: newAsg.id,
            trade: currentDgw.worker?.trade || currentDgw.trade,
            job_title: currentDgw.worker?.job_title || currentDgw.job_title,
            client_regular_rate: matchedLine.client_regular_rate || 0,
            client_overtime_rate: matchedLine.client_overtime_rate || 0,
            worker_regular_cost_rate: ksaRates.regularRate,
            worker_overtime_cost_rate: ksaRates.overtimeRate,
            burdenMultiplier: ksaRates.burdenMultiplier,
            burdenedHourlyCost: ksaRates.burdenedHourlyCost,
            start_date: new Date(),
            status: "ACTIVE",
            added_by: actorName
          }
        });
        await tx.mobilizationRecord.create({
          data: {
            code: `MOB-${Date.now().toString().slice(-6)}-${uniqueSuffix}`,
            manpower_requirement_id: targetDg.manpower_requirement_id,
            deployment_group_id: targetDg.id,
            worker_assignment_id: newAsg.id,
            worker_id: workerId,
            transport_status: "PENDING",
            accommodation_status: "PENDING",
            site_access_status: "PENDING",
            gate_pass_status: "PENDING",
            safety_induction_status: "PENDING",
            medical_clearance_status: "PENDING",
            ppe_issue_status: "PENDING",
            planned_mobilization_date: new Date(),
            status: "PENDING",
            notes: `Site transfer to ${targetDg.code}`
          }
        });

        await recomputeRequirementLineCounters(tx, currentDgw.manpower_requirement_line_id);
        await recomputeRequirementLineCounters(tx, matchedLine.id);
        await syncWorkerDeploymentStatus(workerId, tx);
        await logAudit(
          "UPDATE",
          "DeploymentGroupWorker",
          newDgw.id,
          `Transferred worker ${currentDgw.worker?.full_name || workerId} from group ${fromDgId} to ${targetDg.code}${reason ? `: ${reason}` : ""}`,
          actorUser || role,
          tx
        );
        return { newAssignment: newAsg, newDeploymentGroupWorker: newDgw, targetGroupCode: targetDg.code };
      });

      res.json(maskEntity({ success: true, ...result }, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to transfer worker");
    }
  });


  const crewTransitions = {
    mobilize: { from: ["DRAFT","PLANNED","FORMED"], to: "PENDING_MOBILIZATION" },
    activate: { from: ["DRAFT","PLANNED","FORMED","PENDING_MOBILIZATION","PAUSED","SUSPENDED","READY"], to: "ACTIVE" },
    pause: { from: ["ACTIVE","MOBILIZED","ON_SITE","DISPATCHED"], to: "PAUSED" },
  };
  for (const [action, rule] of Object.entries(crewTransitions)) {
    const paths = ["/deployment-groups/:id/" + action];
    if (action === "activate") paths.push("/deployment-groups/:id/dispatch");
    router.post(paths, async (req, res) => {
      const user = (req as any).user;
      const role = user.role;
      if (!hasPermission(role,"manpower","edit")) return res.status(403).json({error:"Access denied"});
      try {
        const updated = await withSerializableTransaction(async tx => {
          const id = req.params.id;
          const claim = await tx.deploymentGroup.updateMany({
            where:{id,status:{in:rule.from},actual_end_date:null}, data:{status:rule.to}
          });
          if (!claim.count) throw makeHttpError(409,"Crew cannot make that transition. Refresh its current status.","INVALID_CREW_TRANSITION");
          const crew = await tx.deploymentGroup.findUniqueOrThrow({where:{id},include:{
            workers:{where:{status:"ACTIVE"},include:{worker_assignment:true}}
          }});
          const ids = crew.workers.map((m:any)=>m.worker_id);
          const override = req.body?.complianceOverride === true && hasPermission(role,"manpower","approve");
          if (action === "activate") {
            if (!ids.length || crew.workers.some((m:any)=>!m.worker_assignment ||
                m.worker_assignment.deployment_group_id !== id || m.worker_assignment.worker_id !== m.worker_id ||
                !["ACTIVE","DEPLOYED","MOBILIZED"].includes(m.worker_assignment.status)))
              throw makeHttpError(409,"Dispatch requires assigned active crew members.","CREW_ASSIGNMENT_REQUIRED");
            await lockCrewWorkers(tx,ids);
            const failedWorkers = [];
            for (const workerId of ids) {
              const gate = await dispatchEligibility(tx,"manpower",{workerId},new Date(),{actor:user,reason:override?req.body.complianceOverrideReason:undefined});
              if (gate.status === "BLOCKED") failedWorkers.push({workerId,blockers:gate.blockingReasons});
            }
            if (failedWorkers.length) throw makeHttpError(409,"Crew activation blocked by compliance checks.","COMPLIANCE_GATE_BLOCKED",{failedWorkers});
          }
          const next = await tx.deploymentGroup.update({where:{id},data:action === "activate" ?
            {activated_at:new Date(),activated_by:formatAuditUser(user)} : {status:rule.to}});
          await syncWorkerDeploymentStatus(ids,tx);
          await logAudit("UPDATE","DeploymentGroup",id,JSON.stringify({action,status:rule.to,override}),user,tx);
          return next;
        });
        res.json(maskEntity(updated,role));
      } catch (e:any) {
        if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code,...e.extra}));
        sendServerError(res, req, e, "Failed to change crew status.");
      }
    });
  }

  router.post("/deployment-groups/:id/release", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const actorUser = (req as any).user;
      const updated = await withSerializableTransaction(async (tx) => {
        const claim = await tx.deploymentGroup.updateMany({where:{id:dgId,actual_end_date:null,
          status:{in:["DRAFT","PLANNED","FORMED","READY","PENDING_MOBILIZATION","ACTIVE","MOBILIZED","ON_SITE","DISPATCHED","PAUSED","SUSPENDED"]}},
          data:{actual_end_date:new Date()}});
        if (!claim.count) throw makeHttpError(409,"Crew is closed or already released.","INVALID_CREW_TRANSITION");
        const activeDgws = await tx.deploymentGroupWorker.findMany({
          where: { deployment_group_id: dgId, status: "ACTIVE" }
        });
        await tx.deploymentGroupWorker.updateMany({
          where: { deployment_group_id: dgId, status: "ACTIVE" },
          data: { status: "RELEASED", released_at: new Date(), release_reason: "Crew released" }
        });
        await projectOperation(tx, 'workerAssignment', 'updateMany', {
          where: { deployment_group_id: dgId, status: { in: ["ACTIVE", "MOBILIZED", "RESERVED","DEPLOYED"] } },
          data: { status: "RELEASED", end_date: new Date() }
        });
        const dg = await tx.deploymentGroup.update({
          where: { id: dgId },
          data: { status: "RELEASED", actual_end_date: new Date() }
        });
        const lineIds: string[] = Array.from(new Set(activeDgws.map((a: any) => a.manpower_requirement_line_id).filter((id: any): id is string => Boolean(id))));
        for (const lid of lineIds) {
          await recomputeRequirementLineCounters(tx, lid);
        }
        await syncWorkerDeploymentStatus(activeDgws.map((a: any) => a.worker_id), tx);
        await logAudit(
          "UPDATE",
          "DeploymentGroup",
          dgId,
          `Released deployment group ${dg.code} (${activeDgws.length} worker(s) released)`,
          actorUser || role,
          tx
        );
        return dg;
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code}));
      if (!e?.httpStatus && e?.status !== 429 && e?.status !== 503) { console.error(e); }
      return safeManpowerError(req, res, e, "Failed to release deployment group");
    }
  });


  router.post(["/deployment-groups/:id/complete", "/deployment-groups/:id/demobilize"], async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const actorUser = (req as any).user;
      const actor = actorUser?.name || actorUser?.email || role;
      const updated = await withSerializableTransaction(async (tx) => {
        const claim = await tx.deploymentGroup.updateMany({where:{id:dgId,actual_end_date:null,
          status:{in:["DRAFT","PLANNED","FORMED","READY","PENDING_MOBILIZATION","ACTIVE","MOBILIZED","ON_SITE","DISPATCHED","PAUSED","SUSPENDED"]}},
          data:{actual_end_date:new Date()}});
        if (!claim.count) throw makeHttpError(409,"Crew is closed or already released.","INVALID_CREW_TRANSITION");
        const activeDgws = await tx.deploymentGroupWorker.findMany({
          where: { deployment_group_id: dgId, status: "ACTIVE" }
        });
        await tx.deploymentGroupWorker.updateMany({
          where: { deployment_group_id: dgId, status: "ACTIVE" },
          data: { status: "RELEASED", released_at: new Date(), release_reason: "Crew demobilized / completed" }
        });
        await projectOperation(tx, 'workerAssignment', 'updateMany', {
          where: { deployment_group_id: dgId, status: { in: ["ACTIVE", "MOBILIZED", "RESERVED","DEPLOYED"] } },
          data: { status: "COMPLETED", end_date: new Date() }
        });
        const dg = await tx.deploymentGroup.update({
          where: { id: dgId },
          data: {
            status: "COMPLETED",
            actual_end_date: new Date(),
            completed_at: new Date(),
            completed_by: actor
          }
        });
        const lineIds: string[] = Array.from(new Set(activeDgws.map((a: any) => a.manpower_requirement_line_id).filter((id: any): id is string => Boolean(id))));
        for (const lid of lineIds) {
          await recomputeRequirementLineCounters(tx, lid);
        }
        await syncWorkerDeploymentStatus(activeDgws.map((a: any) => a.worker_id), tx);
        await logAudit(
          "UPDATE",
          "DeploymentGroup",
          dgId,
          `Completed/demobilized deployment group ${dg.code} (${activeDgws.length} worker(s) released)`,
          actorUser || role,
          tx
        );
        return dg;
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e.httpStatus) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({error:e.message,code:e.code}));
      if (!e?.httpStatus && e?.status !== 429 && e?.status !== 503) { console.error(e); }
      return safeManpowerError(req, res, e, "Failed to complete deployment group");
    }
  });

  router.post('/deployment-groups/:id/generate-outputs',async(req,res)=>{
    const actor=(req as any).user;
    if(!hasPermission(actor?.role,'manpower','edit'))return res.status(403).json({error:'Access denied: manpower.edit permission is required to generate timesheet outputs',code:'FORBIDDEN_OUTPUT_GENERATION'});
    try{
      const result=await createManpowerTimesheet({groupId:req.params.id,periodStart:req.body?.period_start,periodEnd:req.body?.period_end,workerAttendance:req.body?.workers_attendance,fromOutputs:true},getAuthenticatedActor(req));
      res.status(result.statusCode).json(maskEntity({timesheet:result.timesheet,payrollRecords:result.timesheet.payroll_records||[],invoiceRecords:result.timesheet.invoice_records||[],idempotent:result.idempotent},actor.role));
    }catch(error:any){sendRouteError(res, req, error, error?.httpStatus, 'Failed to generate outputs', () => ({error:error.httpStatus?error.message:'Failed to generate outputs',code:error.code||'OUTPUT_GENERATION_FAILED'}));}
  });

  // --- OUTPUT READY TABLES ---

  router.get(["/outputs/payroll", "/outputs/payroll-ready"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { code: { contains: search } },
          { worker: { first_name: { contains: search } } },
          { worker: { last_name: { contains: search } } },
          { worker: { code: { contains: search } } },
          { deployment_group: { name: { contains: search } } },
          { deployment_group: { code: { contains: search } } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.payrollReadyRecord.findMany({
          where,
          orderBy: { period_start: 'desc' },
          include: { worker: true, deployment_group: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.payrollReadyRecord.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch payroll ready records");
    }
  });


  router.post("/outputs/payroll/process", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "edit")) {
      return res.status(403).json({ error: "Access denied: Payroll edit permission required." });
    }
    try {
      const { record_ids } = req.body;
      if (!Array.isArray(record_ids)) return res.status(400).json({ error: "Invalid record list" });

      const updated = await prisma.payrollReadyRecord.updateMany({
        where: { id: { in: record_ids }, status: "PENDING" },
        data: { status: "READY", processing_status: "READY" }
      });
      res.json({ success: true, updatedCount: updated.count, message: `${updated.count} payroll records queued as READY for HR WPS batch creation.` });
    } catch (e) {
      sendServerError(res, req, e, "Failed to process payroll ready records");
    }
  });


  router.get(["/outputs/invoice", "/outputs/invoice-ready"], async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 25));
      const search = (req.query.search as string || "").trim();

      const baseWhere = {
        OR: [
          { source_module: "MANPOWER" },
          { sourceModule: "manpower" }
        ]
      };

      const where: any = search ? {
        AND: [
          baseWhere,
          {
            OR: [
              { code: { contains: search } },
              { client: { name: { contains: search } } },
              { deployment_group: { name: { contains: search } } },
              { deployment_group: { code: { contains: search } } },
              { worker: { first_name: { contains: search } } },
              { worker: { last_name: { contains: search } } }
            ]
          }
        ]
      } : baseWhere;

      const [records, total] = await Promise.all([
        prisma.invoiceReadyRecord.findMany({
          where,
          orderBy: { period_start: 'desc' },
          include: { client: true, deployment_group: true, worker: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.invoiceReadyRecord.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch invoice ready records");
    }
  });


  router.post("/outputs/invoice/process", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { record_ids } = req.body;
      if (!Array.isArray(record_ids)) return res.status(400).json({ error: "Invalid record list" });

      const updated = await prisma.invoiceReadyRecord.updateMany({
        where: { id: { in: record_ids }, status: "PENDING" },
        data: { status: "READY" }
      });
      res.json({ success: true, updatedCount: updated.count, message: `${updated.count} invoice records queued as READY for Finance ZATCA billing.` });
    } catch (e) {
      sendServerError(res, req, e, "Failed to process invoice ready records");
    }
  });

  // --- LIVE GROSS MARGIN, UTILIZATION & BENCH ANALYTICS (WORKSPACE 6) ---
  router.get("/analytics/margin", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const maskFin = shouldMask(role, "finance_totals");
      const maskPay = shouldMask(role, "payroll_salaries");
      const maskMargin = maskFin || maskPay;

      const [timesheets, activeWorkers, activeDgws] = await Promise.all([
        prisma.groupTimesheet.findMany({
          where: { status: { in: ["APPROVED", "PROCESSED"] }, workers: { some: { worker: { personnelDomain: "MANPOWER_WORKER" } } } },
          include: {
            deployment_group: true,
            manpower_requirement: { include: { client: true, contract: true, project: { select: { id: true, billingModel: true } } } },
            workers: { where: { worker: { personnelDomain: "MANPOWER_WORKER" } }, include: { worker: true, deployment_group_worker: true } }
          },
          orderBy: { period_end: "desc" },
          take: 150
        }),
        prisma.worker.findMany({
          where: { personnelDomain: "MANPOWER_WORKER", status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] } }
        }),
        prisma.deploymentGroupWorker.findMany({
          where: { status: "ACTIVE", worker: { personnelDomain: "MANPOWER_WORKER" } },
          select: { worker_id: true }
        }),
      ]);

      const deployedWorkerIds = new Set(activeDgws.map(d => d.worker_id));
      const benchWorkers = activeWorkers.filter(w => !deployedWorkerIds.has(w.id));
      const monthlyBenchCost = roundHalala(
        benchWorkers.reduce((sum, w) => {
          const base = Number(w.base_salary || 0) > 0 ? Number(w.base_salary) : roundHalala(Number(w.hourly_rate || 0) * 176);
          const housing = w.allowanceEligible ? Number(w.housing_allowance || 0) : 0;
          const transport = w.allowanceEligible ? Number(w.transportation_allowance || 0) : 0;
          return sum + base + housing + transport;
        }, 0)
      );

      let totalBilledExVat = 0;
      let totalLaborCost = 0;
      let totalApprovedHours = 0;

      const byClient: Record<string, { clientName: string; hours: number; revenue: number; cost: number; margin: number; marginPct: number }> = {};
      const byCrew: Record<string, { crewId: string; crewCode: string; crewName: string; clientName: string; hours: number; revenue: number; cost: number; margin: number; marginPct: number }> = {};
      const byTrade: Record<string, { trade: string; hours: number; revenue: number; cost: number; margin: number; marginPct: number }> = {};

      for (const ts of timesheets) {
        const clientName = ts.manpower_requirement?.client?.name || "Direct Client";
        const crewKey = ts.deployment_group?.id || ts.manpower_requirement_id;
        const crewCode = ts.deployment_group?.code || ts.code;
        const crewName = ts.deployment_group?.name || ts.manpower_requirement?.request_title || "Crew";
        const projBillingModel = String((ts.manpower_requirement as any)?.project?.billingModel || "").toUpperCase();
        const isLumpSumOrBoq = ["LUMP_SUM_IPC", "UNIT_RATE_BOQ"].includes(projBillingModel);

        for (const w of ts.workers) {
          const reg = Number(w.approved_regular_hours || w.regular_hours || 0);
          const ot = Number(w.approved_overtime_hours || w.overtime_hours || 0);
          const hrs = roundHalala(reg + ot);
          if (hrs <= 0) continue;

          const cReg = Number(w.deployment_group_worker?.client_regular_rate || 0);
          const cOt = Number(w.deployment_group_worker?.client_overtime_rate || 0);
          // Wave M5: Do NOT count phantom T&M revenue on LUMP_SUM_IPC / UNIT_RATE_BOQ projects
          const lineRev = isLumpSumOrBoq ? 0 : roundHalala(reg * cReg + ot * cOt);

          const { regularRate, overtimeRate } = computeWorkerEffectiveRates(w.worker);
          const directWage = roundHalala(reg * regularRate + ot * overtimeRate);
          const proRataFactor = Math.min(1.5, hrs / 176);
          const allowanceEligible = w.worker?.allowanceEligible !== false;
          const housing = allowanceEligible ? Number(w.worker?.housing_allowance || 0) : 0;
          const transport = allowanceEligible ? Number(w.worker?.transportation_allowance || 0) : 0;
          const otherAllowances = allowanceEligible ? Number(w.worker?.other_allowances || 0) : 0;
          const gosi = calculateSaudiGosi({
            employmentType: w.worker?.employmentType,
            isSaudiNational: w.worker?.isSaudiNational,
            nationality: w.worker?.nationality,
            basicSalary: directWage,
            housingAllowance: roundHalala(housing * proRataFactor),
          });
          const eosbBase = roundHalala(
            (Number(w.worker?.base_salary || 0) > 0 ? Number(w.worker?.base_salary) : directWage) +
            housing +
            transport +
            otherAllowances
          );
          const eosb = calculateSaudiEosb({
            employmentType: w.worker?.employmentType,
            hireDate: w.worker?.hireDate || (w.worker as any)?.joinDate || w.worker?.createdAt,
            asOfDate: ts.period_end ? new Date(ts.period_end) : undefined,
            monthlyWageBase: eosbBase,
          });
          const lineCost = roundHalala(
            directWage +
            roundHalala((housing + transport + otherAllowances) * proRataFactor) +
            gosi.gosiEmployer +
            roundHalala(eosb.monthlyAccrualProvision * proRataFactor)
          );

          totalApprovedHours = roundHalala(totalApprovedHours + hrs);
          totalBilledExVat = roundHalala(totalBilledExVat + lineRev);
          totalLaborCost = roundHalala(totalLaborCost + lineCost);

          if (!byClient[clientName]) byClient[clientName] = { clientName, hours: 0, revenue: 0, cost: 0, margin: 0, marginPct: 0 };
          byClient[clientName].hours = roundHalala(byClient[clientName].hours + hrs);
          byClient[clientName].revenue = roundHalala(byClient[clientName].revenue + lineRev);
          byClient[clientName].cost = roundHalala(byClient[clientName].cost + lineCost);

          if (!byCrew[crewKey]) byCrew[crewKey] = { crewId: crewKey, crewCode, crewName, clientName, hours: 0, revenue: 0, cost: 0, margin: 0, marginPct: 0 };
          byCrew[crewKey].hours = roundHalala(byCrew[crewKey].hours + hrs);
          byCrew[crewKey].revenue = roundHalala(byCrew[crewKey].revenue + lineRev);
          byCrew[crewKey].cost = roundHalala(byCrew[crewKey].cost + lineCost);

          const trade = w.deployment_group_worker?.trade || w.worker?.trade || "General";
          if (!byTrade[trade]) byTrade[trade] = { trade, hours: 0, revenue: 0, cost: 0, margin: 0, marginPct: 0 };
          byTrade[trade].hours = roundHalala(byTrade[trade].hours + hrs);
          byTrade[trade].revenue = roundHalala(byTrade[trade].revenue + lineRev);
          byTrade[trade].cost = roundHalala(byTrade[trade].cost + lineCost);
        }
      }

      const finalizeRow = <T extends { revenue: number; cost: number; margin: number; marginPct: number }>(row: T) => {
        row.margin = roundHalala(row.revenue - row.cost);
        row.marginPct = row.revenue > 0 ? roundHalala((row.margin / row.revenue) * 100) : 0;
        return {
          ...row,
          revenue: maskFin ? "Restricted" : row.revenue,
          cost: maskPay ? "Restricted" : row.cost,
          margin: maskMargin ? "Restricted" : row.margin,
          marginPct: maskMargin ? "Restricted" : row.marginPct,
        };
      };

      const grossMarginAmount = roundHalala(totalBilledExVat - totalLaborCost);
      const grossMarginPct = totalBilledExVat > 0 ? roundHalala((grossMarginAmount / totalBilledExVat) * 100) : 0;
      const deploymentUtilizationPct = activeWorkers.length > 0
        ? roundHalala((deployedWorkerIds.size / activeWorkers.length) * 100)
        : 0;

      const nowMs = Date.now();
      const benchAging = benchWorkers
        .map((w) => {
          const refTime = new Date(w.updatedAt || w.createdAt).getTime();
          const daysOnBench = Math.max(0, Math.floor((nowMs - refTime) / (1000 * 60 * 60 * 24)));
          return {
            workerId: w.id,
            code: w.code,
            full_name: w.full_name,
            trade: w.trade || "General",
            nationality: w.nationality || "",
            sponsorshipType: (w as any).sponsorshipType || "OWN_SPONSORSHIP",
            daysOnBench,
          };
        })
        .sort((a, b) => b.daysOnBench - a.daysOnBench);

      res.json({
        estimateNotice: "Planning estimates from the latest 150 reviewed manpower timesheets, using legacy contribution assumptions. These are not approved payroll, statutory amounts or ledger expenses; effective policies are applied when payroll compiles.",
        summary: {
          activeWorkforce: activeWorkers.length,
          deployedWorkforce: deployedWorkerIds.size,
          benchWorkforce: benchWorkers.length,
          deploymentUtilizationPct,
          totalApprovedHours,
          totalBilledExVat: maskFin ? "Restricted" : totalBilledExVat,
          totalLaborCost: maskPay ? "Restricted" : totalLaborCost,
          grossMarginAmount: maskMargin ? "Restricted" : grossMarginAmount,
          grossMarginPct: maskMargin ? "Restricted" : grossMarginPct,
          monthlyBenchCost: maskPay ? "Restricted" : monthlyBenchCost,
        },
        byClient: Object.values(byClient).sort((a, b) => b.revenue - a.revenue).map(finalizeRow),
        byCrew: Object.values(byCrew).sort((a, b) => b.revenue - a.revenue).map(finalizeRow),
        byTrade: Object.values(byTrade).sort((a, b) => b.revenue - a.revenue).map(finalizeRow),
        benchAging,
      });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to calculate manpower margin analytics");
    }
  });

  // --- Wave M5: Compliance Gate, Availability Check & High-Velocity Bulk Endpoints ---

  router.get("/workers/:id/compliance-gate", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const result = await dispatchEligibility(prisma,"manpower",{workerId:req.params.id},new Date());
      res.json(result);
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to evaluate compliance gate");
    }
  });

  router.get("/workers/:id/availability", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const result = await checkWorkerCrossModuleAvailability(prisma, req.params.id, {
        excludeDeploymentGroupId: (req.query.excludeGroupId as string) || null,
        targetProjectId: (req.query.projectId as string) || null,
      });
      res.json(result);
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to check worker availability");
    }
  });

  router.post("/mobilizations/bulk-clear", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      const { mobilizationIds, field, value, deploy } = req.body || {};
      if (!Array.isArray(mobilizationIds) || mobilizationIds.length === 0) {
        return res.status(400).json({ error: "mobilizationIds array is required" });
      }
      const allowedFields = new Set([
        "transport_status",
        "accommodation_status",
        "site_access_status",
        "gate_pass_status",
        "safety_induction_status",
        "medical_clearance_status",
        "ppe_issue_status",
      ]);
      const mobs = await prisma.mobilizationRecord.findMany({
        where: { id: { in: mobilizationIds } },
        include: { worker_assignment: true },
      });
      const updatedIds: string[] = [];
      const blocked: Array<{ id: string; workerId: string; reasons: string[] }> = [];

      for (const mob of mobs) {
        const patch: any = {};
        if (field && allowedFields.has(field)) {
          patch[field] = normalizeCheckpointStatus(value || "CLEARED");
        }
        if (deploy) {
          const gate = await dispatchEligibility(prisma,"manpower",{workerId:mob.worker_id},new Date());
          if (gate.status === "BLOCKED") {
            blocked.push({ id: mob.id, workerId: mob.worker_id, reasons: gate.blockingReasons });
            continue;
          }
          patch.status = "DEPLOYED";
          patch.complianceGateStatus = "PASSED";
          patch.actual_mobilization_date = new Date();
          patch.completed_by = formatAuditUser(user);
          patch.completed_at = new Date();
        }
        const merged = { ...mob, ...patch };
        patch.readinessPct = computeMobilizationReadiness(merged).readinessPct;
        await prisma.mobilizationRecord.update({ where: { id: mob.id }, data: patch });
        if (deploy && mob.worker_assignment) {
          await projectOperation(prisma, "workerAssignment", "update", {
            where: { id: mob.worker_assignment.id },
            data: { status: "MOBILIZED" },
          }).catch(() => {});
          if (mob.worker_assignment.manpower_requirement_line_id) {
            await recomputeRequirementLineCounters(prisma, mob.worker_assignment.manpower_requirement_line_id);
          }
          await syncWorkerDeploymentStatus(mob.worker_id);
        }
        updatedIds.push(mob.id);
      }

      if (blocked.length > 0 && updatedIds.length === 0) {
        return res.status(409).json({
          error: `KSA Compliance Gate blocked deployment for ${blocked.length} worker(s).`,
          code: "WORKER_COMPLIANCE_BLOCKED",
          blocked,
        });
      }
      res.json({ success: true, updatedCount: updatedIds.length, blocked });
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to bulk update mobilizations");
    }
  });

  // --- Wave M6 & M7: Outsourced Labor AP, GOSI Remittance, Final Settlements, Camps, Worker 360° & Bilingual PDFs ---

  router.get("/vendor-accruals", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await listManpowerVendorAccruals({
        vendorId: req.query.vendorId as string | undefined,
        projectId: req.query.projectId as string | undefined,
      });
      res.json(maskEntity(items, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to list vendor accruals");
    }
  });

  router.post("/group-timesheets/:id/accrue-vendor-ap", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "create") && !hasPermission(role, "finance", "approve") && !["Admin", "System Admin", "MD / Executive Director"].includes(role)) {
      return res.status(403).json({ error: "Access denied: Finance clearance required to accrue outsourced manpower AP." });
    }
    try {
      const result = await accrueSubcontractedTimesheet(req.params.id, user || role);
      res.status(201).json(maskEntity(result, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to accrue vendor payable");
    }
  });

  router.get("/gosi-remittances", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "hr", "statutory")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await listGosiRemittances();
      res.json(maskEntity(items, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to list GOSI remittances");
    }
  });

  router.post("/gosi-remittances", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "approve") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: Finance/Payroll approval required to remit GOSI." });
    }
    try {
      const result = await createAndPayGosiRemittance(req.body, user || role);
      res.status(201).json(maskEntity(result, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to record GOSI remittance");
    }
  });

  router.get("/final-settlements", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "hr", "view") && !hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await listFinalSettlements(req.query.workerId as string | undefined);
      res.json(maskEntity(items, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to load final settlements");
    }
  });

  router.post("/final-settlements", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "create") && !hasPermission(role, "hr", "edit")) {
      return res.status(403).json({ error: "Access denied: HR/Payroll permission required to prepare final settlements." });
    }
    try {
      const created = await createFinalSettlement(req.body, user || role);
      res.status(201).json(maskEntity(created, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to prepare final settlement");
    }
  });

  router.post("/final-settlements/:id/approve", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "approve") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: Approval permission required." });
    }
    try {
      const approved = await approveFinalSettlement(req.params.id, user || role);
      res.json(maskEntity(approved, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to approve final settlement");
    }
  });

  router.post("/final-settlements/:id/pay", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "approve") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: Finance/Payroll disbursement approval required." });
    }
    try {
      const paid = await payFinalSettlement(req.params.id, req.body, user || role);
      res.json(maskEntity(paid, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to disburse final settlement");
    }
  });

  router.get("/camps", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const camps = await listCampsWithOccupancy();
      res.json(maskEntity(camps, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to fetch camps");
    }
  });

  router.post("/camps", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "create") && !hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const camp = await createCamp(req.body, user || role);
      res.status(201).json(camp);
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to create camp");
    }
  });

  router.post("/camps/:campId/rooms", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      const room = await addCampRoom(req.params.campId, req.body, user || role);
      res.status(201).json(room);
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to add camp room");
    }
  });

  router.post("/camps/rooms/:roomId/check-in", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      const asg = await checkInWorkerToCamp(req.params.roomId, req.body, user || role);
      res.status(201).json(asg);
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to check worker into camp");
    }
  });

  router.post("/camps/assignments/:assignmentId/check-out", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) return res.status(403).json({ error: "Access denied" });
    try {
      const updated = await checkOutWorkerFromCamp(req.params.assignmentId, user || role);
      res.json(updated);
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to check worker out of camp");
    }
  });

  router.post("/camps/allocate-cost", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "manpower", "approve") && !hasPermission(role, "finance", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const result = await postCampCostAllocationToProject(req.body, user || role);
      res.status(201).json(maskEntity(result, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to allocate camp cost");
    }
  });

  router.get("/workers/:id/profile-360", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const profile = await getWorker360Profile(req.params.id);
      res.json(maskEntity(profile, role));
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to load Worker 360 profile");
    }
  });

  router.get("/workers/:id/gate-pass-pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const { pdf, filename } = await renderWorkerGatePassBadgePdf(req.params.id);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
      res.send(pdf);
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to generate Gate Pass PDF");
    }
  });

  router.get("/workers/:id/deployment-letter-pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) return res.status(403).json({ error: "Access denied" });
    try {
      const { pdf, filename } = await renderDeploymentLetterPdf(req.params.id);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
      res.send(pdf);
    } catch (e: any) {
      return safeManpowerError(req, res, e, "Failed to generate Deployment Letter PDF");
    }
  });

  // (End of Manpower Routes)


  // --- Admin/User Endpoints ---

export default router;
