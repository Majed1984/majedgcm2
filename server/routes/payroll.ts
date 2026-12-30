import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {restrictedDeletes} from '../services/restricted-deletes';
import {paymentIdentity,validSaudiIban} from "../services/payroll-identity";
import { postingBank } from "../services/posting-bank";
import companyPayrollRouter from "./company-payroll";
import { format } from "date-fns";
import crypto from "crypto";
import express from "express";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type, withSerializableTransaction, isUniqueConstraintViolation, roundHalala, formatAuditUser, getSystemSettings, isSameActor, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generatePayslipHtml } from "../lib/templates/payslipPdfTemplate";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { statutoryCalculation, recordStatutoryClaim, policyError } from "../services/payroll-policy";
import { calculateSaudiGosi, calculateSaudiEosb } from "../services/saudi-payroll-engine";
import { computeKsaWorkerRates, computeJoinerProrationFactor } from "../modules/manpower/manpower-economics.service";
import { accountingPeriod, accountingYear } from "../lib/accounting-date";

const router = express.Router();
router.use(companyPayrollRouter);

  // Purpose-scoped source lookup: Finance need not enter the manpower workspace.
  router.get("/sources", async (req, res) => {
    const role = (req as any).user?.role;
    if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) return res.status(403).json({ error: "Payroll salary clearance required" });
    try {
      const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
      const rows = await prisma.groupTimesheet.findMany({
        where: { status: "APPROVED", payroll_batch_source: { is: null } },
        select: { id: true, code: true, status: true, period_start: true, period_end: true, worker_count: true, total_approved_regular_hours: true, total_approved_overtime_hours: true },
        orderBy: [{ period_start: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      });
      const { items } = applyPaginationHeaders(res, rows, pagination.limit);
      res.json(items);
    } catch (err) { sendServerError(res, req, err, "Unable to load approved payroll sources"); }
  });

  // Wave C4: Pre-Run Payroll Readiness Checklist (Timesheets, Leaves, Adjustments, Loans, Missing IBANs)
  router.get("/readiness", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view payroll readiness." });
    }
    try {
      const eligibleWorkerWhere = {
        status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] },
        payroll_eligibility: true,
      };
      const [
        approvedTimesheetsPending,
        pendingLeaveRequests,
        pendingAdjustmentsCount,
        activeLoansCount,
        activeWorkersCount,
        missingIbanCount,
        missingIbanSample,
      ] = await Promise.all([
        prisma.groupTimesheet.count({
          where: {
            status: "APPROVED",
            payroll_batch_source: { is: null },
          },
        }),
        prisma.leaveRequest.count({ where: { status: "PENDING" } }),
        prisma.payrollAdjustment.count({ where: { status: "PENDING" } }),
        prisma.workerLoan.count({ where: { status: "ACTIVE", remainingBalance: { gt: 0 } } }),
        prisma.worker.count({ where: eligibleWorkerWhere }),
        prisma.worker.count({
          where: {
            ...eligibleWorkerWhere,
            OR: [{ iban: null }, { iban: "" }],
          },
        }),
        prisma.worker.findMany({
          where: {
            ...eligibleWorkerWhere,
            OR: [{ iban: null }, { iban: "" }],
          },
          select: { id: true, code: true, full_name: true, iban: true, bank_name: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 10,
        }),
      ]);

      res.json({
        approvedTimesheetsPending,
        pendingLeaveRequests,
        pendingAdjustmentsCount,
        activeLoansCount,
        activeWorkersCount,
        activeWorkersMissingIban: missingIbanCount,
        missingIbanWorkers: shouldMask(role, "payroll_salaries") ? [] : missingIbanSample,
        readyForRun: pendingLeaveRequests === 0 && missingIbanCount === 0,
      });
    } catch (e: any) {
      sendServerError(res, req, e, "Failed to compute payroll readiness checklist");
    }
  });

  router.get(["/payslips/:id/pdf", "/items/:id/pdf"], async (req, res) => {
    const actor = (req as any).user;
    const role = actor?.role as string;
    const hasPayrollClearance = hasPermission(role, "payroll", "view") && !shouldMask(role, "payroll_salaries");
    try {
      const payslip = await prisma.payslip.findUnique({
        where: { id: req.params.id },
        include: { worker: true, batch: true }
      });
      const isSelfOwner = Boolean(actor?.id && payslip?.worker?.userId && payslip.worker.userId === actor.id);
      if (!hasPayrollClearance && !isSelfOwner) {
        return res.status(403).json({ error: "Access denied. Requires salary/payroll clearance or payslip ownership to export payslip PDF." });
      }
      if (!payslip) return res.status(404).json({ error: "Payslip not found" });

      const html = generatePayslipHtml({ payslip });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_PAYSLIP_${payslip.code || payslip.id}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate payslip PDF:", e);
      return sendServerError(res, req, e, "Failed to generate payslip PDF");
    }
  });

  function reviewVersion(slips: {id:string; worker:{updatedAt:Date}}[]) {
    return slips.map(p => p.id + ":" + p.worker.updatedAt.toISOString()).sort().join("|");
  }

  router.get("/batches", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view")) {
      return res.status(403).json({ error: "Access denied." });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const rows = await prisma.payrollBatch.findMany({
      include: {
        companySources: !shouldMask(role, "payroll_salaries") ? { select: { workerId: true, period: true, activePeriod: true, reviewNote: true } } : false,
        payslips: { include: { worker: true } },
        sources: {
          include: {
            groupTimesheet: {
              select: {
                id: true,
                code: true,
                status: true,
                period_start: true,
                period_end: true,
              },
            },
          },
          orderBy: { consumedAt: "asc" },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...paginationPrismaArgs(pagination),
    });
    const { items } = applyPaginationHeaders(res, rows, pagination.limit);
    // Server-side recursive masking of sensitive wages, overtime rates, and allowances for restricted roles
    const isRestricted = shouldMask(role, "payroll_salaries");
    const processedItems = items.map(batch => {
      const masked = maskEntity(batch, role);
      // PayrollBatch.totalAmount is governed by payroll_salaries clearance (not finance_totals)
      masked.totalAmount = isRestricted ? "Restricted" : batch.totalAmount;
      if (!isRestricted && hasPermission(role,"payroll","approve") && batch.status === "APPROVED" &&
          (!batch.approvedByUserId || batch.payslips.some(p => p.paymentIdentityHash !== paymentIdentity(p.worker)))) {
        masked.paymentReviewVersion = reviewVersion(batch.payslips);
      }
      return masked;
    });
    res.json(processedItems);
  });

  function parseStrictApprovedHours(
    value: unknown,
    fieldName: string
  ): { ok: true; hours: number } | { ok: false; reason: string } {
    if (value === null || value === undefined) {
      return { ok: false, reason: `${fieldName} is missing (null/undefined)` };
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, reason: `${fieldName} must be a finite number` };
    }
    if (value < 0) {
      return { ok: false, reason: `${fieldName} cannot be negative (${value})` };
    }
    return { ok: true, hours: value };
  }

  function parseNonNegativeRate(
    value: unknown,
    fieldName: string
  ): { ok: true; amount: number } | { ok: false; reason: string } {
    if (value === null || value === undefined || value === "") {
      return { ok: true, amount: 0 };
    }
    const parsed = Number(typeof value === "object" && value !== null && "toString" in value ? (value as any).toString() : value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { ok: false, reason: `${fieldName} must be a finite non-negative number` };
    }
    return { ok: true, amount: parsed };
  }

  async function generateUniqueCodeInTx(
    tx: any,
    model: "payrollBatch" | "payslip",
    prefix: string,
    year: number,
    startingSeq: number
  ): Promise<{ code: string; nextSeq: number }> {
    let seq = startingSeq;
    for (let attempt = 0; attempt < 25; attempt++) {
      const candidate =
        attempt < 5
          ? `${prefix}-${year}-${String(seq).padStart(6, "0")}`
          : `${prefix}-${year}-${String(seq).padStart(6, "0")}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      const existing = await tx[model].findUnique({ where: { code: candidate }, select: { id: true } });
      if (!existing) {
        return { code: candidate, nextSeq: seq + 1 };
      }
      seq += 1;
    }
    return {
      code: `${prefix}-${year}-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
      nextSeq: seq + 1,
    };
  }

  interface TimesheetRejectionDetail {
    id: string;
    code?: string;
    status?: string;
    lineId?: string;
    reason:
      | "NOT_FOUND"
      | "ALREADY_CONSUMED"
      | "ALREADY_PROCESSED"
      | "READY_RECORD_ALREADY_PROCESSED"
      | "NOT_APPROVED"
      | "NO_WORKER_LINES"
      | "MISSING_WORKER"
      | "NO_ELIGIBLE_WORKER_LINES"
      | "INVALID_APPROVED_HOURS"
      | "INVALID_WORKER_RATE"
      | "MONTHLY_SALARY_ALREADY_CLAIMED";
    message: string;
    existingBatchId?: string | null;
    existingBatchCode?: string | null;
  }

  const CONSUMPTION_CONFLICT_REASONS = new Set<TimesheetRejectionDetail["reason"]>([
    "ALREADY_CONSUMED",
    "ALREADY_PROCESSED",
    "READY_RECORD_ALREADY_PROCESSED",
  ]);

  router.post("/batches", async (req, res) => {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "payroll", "create")) {
      return res.status(403).json({ error: "Access denied: requires payroll creation permission." });
    }

    const rawName = req.body?.name;
    if (rawName !== undefined && rawName !== null && typeof rawName !== "string") {
      return res.status(400).json({
        error: "Invalid payroll batch name.",
        code: "INVALID_BATCH_NAME",
      });
    }
    const batchName =
      typeof rawName === "string" && rawName.trim().length > 0
        ? rawName.trim()
        : `Payroll Batch - ${format(new Date(), "MMM yyyy")}`;

    const rawTimesheetIds = req.body?.timesheetIds;
    let isExplicitSelection = false;
    let explicitTimesheetIds: string[] = [];

    if (rawTimesheetIds !== undefined && rawTimesheetIds !== null) {
      if (!Array.isArray(rawTimesheetIds)) {
        return res.status(400).json({
          error: "timesheetIds must be an array of approved GroupTimesheet IDs.",
          code: "INVALID_TIMESHEET_IDS",
        });
      }
      if (rawTimesheetIds.length === 0) {
        return res.status(400).json({
          error: "Explicit timesheetIds selection cannot be empty. Provide at least one approved timesheet.",
          code: "EMPTY_TIMESHEET_SELECTION",
        });
      }
      const deduped = new Set<string>();
      for (const item of rawTimesheetIds) {
        if (typeof item !== "string" || item.trim().length === 0) {
          return res.status(400).json({
            error: "Every entry in timesheetIds must be a non-empty string.",
            code: "INVALID_TIMESHEET_IDS",
          });
        }
        deduped.add(item.trim());
      }
      isExplicitSelection = true;
      explicitTimesheetIds = Array.from(deduped).sort();
    }

    const actorLabel = formatAuditUser(actor || role);
    const isPostgres =
      (process.env.DATABASE_URL || "").toLowerCase().startsWith("postgres://") ||
      (process.env.DATABASE_URL || "").toLowerCase().startsWith("postgresql://");

    try {
      const compiled = await withSerializableTransaction(async (tx) => {
        // 1. Lock and load candidate source timesheets inside the transaction.
        let timesheets: any[] = [];
        const rejectionDetails: TimesheetRejectionDetail[] = [];

        if (isExplicitSelection) {
          // Lock requested rows in deterministic ID order on PostgreSQL to serialize
          // identical and overlapping concurrent requests without deadlocks.
          if (isPostgres) {
            for (const tsId of explicitTimesheetIds) {
              await tx.$executeRaw`SELECT "id" FROM "GroupTimesheet" WHERE "id" = ${tsId} FOR UPDATE`;
              const nonFiniteLines = await tx.$queryRaw<
                Array<{ lineId: string; timesheetId: string; timesheetCode: string; timesheetStatus: string }>
              >`
                SELECT gtw."id" AS "lineId", gt."id" AS "timesheetId", gt."code" AS "timesheetCode", gt."status" AS "timesheetStatus"
                FROM "GroupTimesheetWorker" gtw
                JOIN "GroupTimesheet" gt ON gt."id" = gtw."group_timesheet_id"
                WHERE gtw."group_timesheet_id" = ${tsId}
                  AND (
                    gtw."approved_regular_hours" IS NULL
                    OR gtw."approved_overtime_hours" IS NULL
                    OR gtw."approved_regular_hours" IN ('NaN'::double precision, 'Infinity'::double precision, '-Infinity'::double precision)
                    OR gtw."approved_overtime_hours" IN ('NaN'::double precision, 'Infinity'::double precision, '-Infinity'::double precision)
                  )
              `;
              for (const bad of nonFiniteLines) {
                rejectionDetails.push({
                  id: bad.timesheetId,
                  code: bad.timesheetCode,
                  status: bad.timesheetStatus,
                  lineId: bad.lineId,
                  reason: "INVALID_APPROVED_HOURS",
                  message: `Timesheet ${bad.timesheetCode} line '${bad.lineId}': approved hours contain non-finite or missing numeric values.`,
                });
              }
            }
            if (rejectionDetails.length > 0) {
              const err: any = new Error(
                `Payroll compilation rejected: ${rejectionDetails.map((d) => d.message).join(" ")}`
              );
              err.httpStatus = 400;
              err.code = "INVALID_APPROVED_HOURS";
              err.payload = {
                error: err.message,
                code: "INVALID_APPROVED_HOURS",
                invalidTimesheets: rejectionDetails,
              };
              throw err;
            }
          }

          const foundTimesheets = await tx.groupTimesheet.findMany({
            where: { id: { in: explicitTimesheetIds } },
            include: {
              payroll_batch_source: {
                include: {
                  payrollBatch: { select: { id: true, code: true } },
                },
              },
              payroll_records: {
                select: {
                  id: true,
                  status: true,
                  processing_status: true,
                  payroll_batch_id: true,
                },
              },
              workers: {
                include: { worker: true },
                orderBy: { id: "asc" },
              },
            },
            orderBy: { id: "asc" },
          });

          const foundById = new Map<string, any>(foundTimesheets.map((ts: any) => [ts.id, ts]));
          for (const requestedId of explicitTimesheetIds) {
            const ts = foundById.get(requestedId);
            if (!ts) {
              rejectionDetails.push({
                id: requestedId,
                reason: "NOT_FOUND",
                message: `Timesheet '${requestedId}' was not found.`,
              });
              continue;
            }
            timesheets.push(ts);
          }
        } else {
          // Automatic selection: ONLY unconsumed APPROVED timesheets; never PROCESSED.
          if (isPostgres) {
            await tx.$executeRaw`SELECT "id" FROM "GroupTimesheet" WHERE "status" = 'APPROVED' ORDER BY "id" ASC FOR UPDATE`;
            const nonFiniteAuto = await tx.$queryRaw<
              Array<{ lineId: string; timesheetId: string; timesheetCode: string; timesheetStatus: string }>
            >`
              SELECT gtw."id" AS "lineId", gt."id" AS "timesheetId", gt."code" AS "timesheetCode", gt."status" AS "timesheetStatus"
              FROM "GroupTimesheetWorker" gtw
              JOIN "GroupTimesheet" gt ON gt."id" = gtw."group_timesheet_id"
              LEFT JOIN "PayrollBatchSource" pbs ON pbs."groupTimesheetId" = gt."id"
              WHERE gt."status" = 'APPROVED'
                AND pbs."id" IS NULL
                AND (
                  gtw."approved_regular_hours" IS NULL
                  OR gtw."approved_overtime_hours" IS NULL
                  OR gtw."approved_regular_hours" IN ('NaN'::double precision, 'Infinity'::double precision, '-Infinity'::double precision)
                  OR gtw."approved_overtime_hours" IN ('NaN'::double precision, 'Infinity'::double precision, '-Infinity'::double precision)
                )
            `;
            if (nonFiniteAuto.length > 0) {
              for (const bad of nonFiniteAuto) {
                rejectionDetails.push({
                  id: bad.timesheetId,
                  code: bad.timesheetCode,
                  status: bad.timesheetStatus,
                  lineId: bad.lineId,
                  reason: "INVALID_APPROVED_HOURS",
                  message: `Timesheet ${bad.timesheetCode} line '${bad.lineId}': approved hours contain non-finite or missing numeric values.`,
                });
              }
              const err: any = new Error(
                `Payroll compilation rejected: ${rejectionDetails.map((d) => d.message).join(" ")}`
              );
              err.httpStatus = 400;
              err.code = "INVALID_APPROVED_HOURS";
              err.payload = {
                error: err.message,
                code: "INVALID_APPROVED_HOURS",
                invalidTimesheets: rejectionDetails,
              };
              throw err;
            }
          }

          timesheets = await tx.groupTimesheet.findMany({
            where: {
              status: "APPROVED",
              payroll_batch_source: { is: null },
              NOT: {
                payroll_records: {
                  some: {
                    OR: [
                      { status: "PROCESSED" },
                      { processing_status: "PROCESSED" },
                      { payroll_batch_id: { not: null } },
                    ],
                  },
                },
              },
            },
            include: {
              payroll_batch_source: {
                include: {
                  payrollBatch: { select: { id: true, code: true } },
                },
              },
              payroll_records: {
                select: {
                  id: true,
                  status: true,
                  processing_status: true,
                  payroll_batch_id: true,
                },
              },
              workers: {
                include: { worker: true },
                orderBy: { id: "asc" },
              },
            },
            orderBy: { id: "asc" },
            take: 50,
          });
        }

        // 2. Validate every source timesheet and every worker line strictly.
        const eligibleTimesheets: Array<{
          ts: any;
          validLines: Array<{
            line: any;
            worker: any;
            approvedRegularHours: number;
            approvedOvertimeHours: number;
          }>;
          totalRegularHours: number;
          totalOvertimeHours: number;
          workerCount: number;
        }> = [];

        for (const ts of timesheets) {
          // Check durable source-to-batch ownership first
          if (ts.payroll_batch_source) {
            rejectionDetails.push({
              id: ts.id,
              code: ts.code,
              status: ts.status,
              reason: "ALREADY_CONSUMED",
              existingBatchId: ts.payroll_batch_source.payrollBatchId,
              existingBatchCode: ts.payroll_batch_source.payrollBatch?.code || null,
              message: `Timesheet ${ts.code} was already consumed by payroll batch ${ts.payroll_batch_source.payrollBatch?.code || ts.payroll_batch_source.payrollBatchId}.`,
            });
            continue;
          }

          if (ts.status === "PROCESSED") {
            rejectionDetails.push({
              id: ts.id,
              code: ts.code,
              status: ts.status,
              reason: "ALREADY_PROCESSED",
              message: `Timesheet ${ts.code} has already been processed into payroll.`,
            });
            continue;
          }

          const processedReadyRec = (ts.payroll_records || []).find(
            (pr: any) =>
              pr.payroll_batch_id !== null ||
              pr.status === "PROCESSED" ||
              pr.processing_status === "PROCESSED"
          );
          if (processedReadyRec) {
            rejectionDetails.push({
              id: ts.id,
              code: ts.code,
              status: ts.status,
              reason: "READY_RECORD_ALREADY_PROCESSED",
              existingBatchId: processedReadyRec.payroll_batch_id || null,
              message: `Timesheet ${ts.code} has payroll-ready processing records already marked as PROCESSED.`,
            });
            continue;
          }

          // Strict approval gate: default 0 on approved_*_hours cannot distinguish unreviewed
          // from approved zero, so only APPROVED timesheets may be compiled.
          if (ts.status !== "APPROVED") {
            rejectionDetails.push({
              id: ts.id,
              code: ts.code,
              status: ts.status,
              reason: "NOT_APPROVED",
              message: `Timesheet ${ts.code} has status '${ts.status}'; only APPROVED timesheets may be compiled.`,
            });
            continue;
          }

          const rawLines: any[] = Array.isArray(ts.workers) ? ts.workers : [];
          if (rawLines.length === 0) {
            if (isExplicitSelection) {
              rejectionDetails.push({
                id: ts.id,
                code: ts.code,
                status: ts.status,
                reason: "NO_WORKER_LINES",
                message: `Timesheet ${ts.code} has no worker lines to compile.`,
              });
            }
            continue;
          }

          const validLines: Array<{
            line: any;
            worker: any;
            approvedRegularHours: number;
            approvedOvertimeHours: number;
          }> = [];
          let tsHasLineError = false;

          for (const line of rawLines) {
            if (!line.worker_id || !line.worker) {
              tsHasLineError = true;
              rejectionDetails.push({
                id: ts.id,
                code: ts.code,
                status: ts.status,
                lineId: line.id,
                reason: "MISSING_WORKER",
                message: `Timesheet ${ts.code} line '${line.id}' references a missing worker.`,
              });
              continue;
            }

            const startMonth = accountingPeriod(ts.period_start);
            const endMonth = accountingPeriod(ts.period_end);
            if (await tx.companyPayrollSource.count({ where: { workerId: line.worker_id, activePeriod: { not: null }, period: { gte: startMonth, lte: endMonth } } })) {
              tsHasLineError = true;
              rejectionDetails.push({ id: ts.id, code: ts.code, status: ts.status, lineId: line.id, reason: "MONTHLY_SALARY_ALREADY_CLAIMED", message: `Worker ${line.worker.code} already has a company salary run for this period.` });
              continue;
            }
            // Validate approved hours strictly without ever substituting raw regular_hours/overtime_hours
            const regCheck = parseStrictApprovedHours(line.approved_regular_hours, "approved_regular_hours");
            if ("reason" in regCheck) {
              tsHasLineError = true;
              rejectionDetails.push({
                id: ts.id,
                code: ts.code,
                status: ts.status,
                lineId: line.id,
                reason: "INVALID_APPROVED_HOURS",
                message: `Timesheet ${ts.code} line '${line.id}': ${regCheck.reason}.`,
              });
              continue;
            }

            const otCheck = parseStrictApprovedHours(line.approved_overtime_hours, "approved_overtime_hours");
            if ("reason" in otCheck) {
              tsHasLineError = true;
              rejectionDetails.push({
                id: ts.id,
                code: ts.code,
                status: ts.status,
                lineId: line.id,
                reason: "INVALID_APPROVED_HOURS",
                message: `Timesheet ${ts.code} line '${line.id}': ${otCheck.reason}.`,
              });
              continue;
            }

            // Exclude workers explicitly marked payroll_eligibility = false or VENDOR_SUBCONTRACTED (paid via AP VendorBill, not GCM WPS)
            if (line.worker.payroll_eligibility === false || (line.worker as any).sponsorshipType === "VENDOR_SUBCONTRACTED") {
              continue;
            }

            // Validate worker pay rates and allowances are finite and non-negative
            const hourlyRateCheck = parseNonNegativeRate(line.worker.hourly_rate, "hourly_rate");
            const otRateCheck = parseNonNegativeRate(line.worker.overtime_rate, "overtime_rate");
            const housingCheck = parseNonNegativeRate(line.worker.housing_allowance, "housing_allowance");
            const transportCheck = parseNonNegativeRate(line.worker.transportation_allowance, "transportation_allowance");
            const otherAllowCheck = parseNonNegativeRate(line.worker.other_allowances, "other_allowances");
            const firstBadRate = [hourlyRateCheck, otRateCheck, housingCheck, transportCheck, otherAllowCheck].find(
              (c): c is { ok: false; reason: string } => "reason" in c
            );
            if (firstBadRate) {
              tsHasLineError = true;
              rejectionDetails.push({
                id: ts.id,
                code: ts.code,
                status: ts.status,
                lineId: line.id,
                reason: "INVALID_WORKER_RATE",
                message: `Timesheet ${ts.code} worker '${line.worker.code}': ${firstBadRate.reason}.`,
              });
              continue;
            }

            validLines.push({
              line,
              worker: line.worker,
              approvedRegularHours: regCheck.hours,
              approvedOvertimeHours: otCheck.hours,
            });
          }

          if (tsHasLineError) {
            continue;
          }

          if (validLines.length === 0) {
            if (isExplicitSelection) {
              rejectionDetails.push({
                id: ts.id,
                code: ts.code,
                status: ts.status,
                reason: "NO_ELIGIBLE_WORKER_LINES",
                message: `Timesheet ${ts.code} has no payroll-eligible worker lines.`,
              });
            }
            continue;
          }

          const totalRegularHours = roundHalala(
            validLines.reduce((sum, item) => sum + item.approvedRegularHours, 0)
          );
          const totalOvertimeHours = roundHalala(
            validLines.reduce((sum, item) => sum + item.approvedOvertimeHours, 0)
          );
          const distinctWorkers = new Set(validLines.map((item) => item.worker.id));

          eligibleTimesheets.push({
            ts,
            validLines,
            totalRegularHours,
            totalOvertimeHours,
            workerCount: distinctWorkers.size,
          });
        }

        // Fail closed on any rejection in explicit mode, or any corrupt approved-hours/rate error in automatic mode.
        if (rejectionDetails.length > 0) {
          const allConsumptionConflicts = rejectionDetails.every((d) =>
            CONSUMPTION_CONFLICT_REASONS.has(d.reason)
          );
          const hasInvalidHours = rejectionDetails.some((d) => d.reason === "INVALID_APPROVED_HOURS");
          const httpStatus = allConsumptionConflicts ? 409 : 400;
          const code = allConsumptionConflicts
            ? "TIMESHEET_ALREADY_CONSUMED"
            : hasInvalidHours
              ? "INVALID_APPROVED_HOURS"
              : "INVALID_TIMESHEET_SELECTION";
          const firstConflict = rejectionDetails[0];
          const err: any = new Error(
            allConsumptionConflicts
              ? `Selected timesheet(s) have already been consumed into payroll: ${rejectionDetails.map((d) => d.code || d.id).join(", ")}.`
              : `Payroll compilation rejected: ${rejectionDetails.map((d) => d.message).join(" ")}`
          );
          err.httpStatus = httpStatus;
          err.code = code;
          err.payload = {
            error: err.message,
            code,
            ...(firstConflict?.existingBatchId ? { existingBatchId: firstConflict.existingBatchId } : {}),
            ...(firstConflict?.existingBatchCode ? { existingBatchCode: firstConflict.existingBatchCode } : {}),
            invalidTimesheets: rejectionDetails,
          };
          throw err;
        }

        // Never fabricate workers or attendance hours when no eligible approved work exists.
        if (eligibleTimesheets.length === 0) {
          const err: any = new Error(
            "No eligible unconsumed APPROVED timesheets with valid approved worker hours were found for payroll compilation."
          );
          err.httpStatus = 400;
          err.code = "NO_ELIGIBLE_APPROVED_WORK";
          throw err;
        }

        // 3. Aggregate strictly validated approved hours by worker (explicit 0 stays 0).
        const memberTimesheets: Record<
          string,
          { member: any; regularHours: number; overtimeHours: number; holidayHours: number; periodStart: Date; periodEnd: Date }
        > = {};

        for (const entry of eligibleTimesheets) {
          for (const item of entry.validLines) {
            const workerId = item.worker.id;
            if (!memberTimesheets[workerId]) {
              memberTimesheets[workerId] = {
                member: item.worker,
                periodStart: new Date(entry.ts.period_start), periodEnd: new Date(entry.ts.period_end),
                regularHours: 0,
                overtimeHours: 0,
                holidayHours: 0,
              };
            }
            memberTimesheets[workerId].periodStart = new Date(Math.min(memberTimesheets[workerId].periodStart.getTime(), new Date(entry.ts.period_start).getTime()));
            memberTimesheets[workerId].periodEnd = new Date(Math.max(memberTimesheets[workerId].periodEnd.getTime(), new Date(entry.ts.period_end).getTime()));
            memberTimesheets[workerId].regularHours += item.approvedRegularHours;
            memberTimesheets[workerId].overtimeHours += item.approvedOvertimeHours;
            memberTimesheets[workerId].holidayHours += Math.max(0, Number((item.line as any)?.approved_holiday_hours ?? (item.line as any)?.holiday_hours ?? 0));
          }
        }

        const workerEntries = Object.entries(memberTimesheets);
        if (workerEntries.length === 0) {
          const err: any = new Error(
            "No eligible worker lines were found across the selected approved timesheets."
          );
          err.httpStatus = 400;
          err.code = "NO_ELIGIBLE_APPROVED_WORK";
          throw err;
        }

        // 4. Compute statutory Saudi GOSI, EOSB, Employee vs Freelancer allowances, active loans & pending adjustments.
        let totalAmount = 0;
        let totalGosiEmployee = 0;
        let totalGosiEmployer = 0;
        let totalEosbAccrual = 0;

        const payslipDataList: Array<{
          workerId: string;
          employmentType: string;
          regularHours: number;
          overtimeHours: number;
          holidayHours: number;
          basicSalary: number;
          overtimeSalary: number;
          holidaySalary: number;
          allowances: number;
          leaveSalary: number;
          gosiBase: number;
          gosiEmployee: number;
          gosiEmployer: number;
          eosbAccrual: number;
          loanDeduction: number;
          penaltyDeduction: number;
          deductions: number;
          netSalary: number;
          workerName: string;
          loanUpdates: Array<{ loanId: string; installment: number; nextRemaining: number; nextRecovered: number }>;
          adjustmentIds: string[];
          policySnapshot: any; statutoryClaim: any;
        }> = [];

        const policySettings = await getSystemSettings(tx);
        const deductionCapPct = Number.isFinite(Number(policySettings.payrollDeductionCapPct))
          ? Math.max(0, Math.min(100, Number(policySettings.payrollDeductionCapPct)))
          : 50;
        const prorateAllowancesWithHours = policySettings.payrollProrateAllowancesWithHours !== false;
        const prorateJoinersByDays = policySettings.payrollProrateJoinersByDays !== false;

        for (const [workerId, data] of workerEntries) {
          const workerName = data.member?.full_name || "Unknown Worker";
          const employmentType = String(data.member?.employmentType || "EMPLOYEE").trim().toUpperCase();
          const allowanceEligible = data.member?.allowanceEligible !== false;
          const isFreelancer = employmentType === "FREELANCER" || employmentType === "CONTRACTOR";

          // Wave M4 / 5d: Single canonical overtime divisor from policy settings
          const rawHourlyRate = Number(data.member?.hourly_rate?.toString() || "0") || 0;
          const rawBaseSalary = Number(data.member?.base_salary?.toString() || "0") || 0;
          const ksaRates = computeKsaWorkerRates(data.member, policySettings, data.periodEnd);
          const effectiveHourlyRate = ksaRates.regularRate;
          const overtimeRate = ksaRates.overtimeRate;
          const holidayRate = ksaRates.holidayRate;

          const regHours = roundHalala(data.regularHours);
          const otHours = roundHalala(data.overtimeHours);
          const holHours = roundHalala(data.holidayHours);
          const joinerFactor = computeJoinerProrationFactor(
            data.member?.hireDate || data.member?.joinDate,
            data.periodStart,
            data.periodEnd,
            prorateJoinersByDays
          );
          const basic =
            rawHourlyRate === 0 && rawBaseSalary > 0 && regHours >= 176
              ? roundHalala(rawBaseSalary * joinerFactor)
              : roundHalala(regHours * effectiveHourlyRate);
          const ot = roundHalala(otHours * overtimeRate);
          const holPay = roundHalala(holHours * holidayRate);

          const rawHousing = Number(data.member?.housing_allowance?.toString() || "0") || 0;
          const rawTransport = Number(data.member?.transportation_allowance?.toString() || "0") || 0;
          const rawOther = Number(data.member?.other_allowances?.toString() || "0") || 0;
          const hoursProrationFactor =
            prorateAllowancesWithHours && regHours < 176 ? Math.max(0, Math.min(1, regHours / 176)) : 1.0;
          const allowanceFactor = Math.min(hoursProrationFactor, joinerFactor);
          const baseAllowances =
            !allowanceEligible
              ? 0
              : roundHalala((rawHousing + rawTransport + rawOther) * allowanceFactor);
          const gosiHousing = !allowanceEligible ? 0 : roundHalala(rawHousing * allowanceFactor);

          const gosi = await statutoryCalculation(tx, { ...data.member, employmentType }, data.periodStart, data.periodEnd, basic, gosiHousing);

          // Monthly EOSB provision (Saudi Labor Law Art. 84/85)
          const eosb = calculateSaudiEosb({
            employmentType,
            hireDate: data.member?.hireDate || data.member?.createdAt,
            asOfDate: data.periodEnd,
            monthlyWageBase: roundHalala(basic + baseAllowances),
          });

          // Pending payroll adjustments effective on or before max(periodEnd, today) so future-month deductions are never consumed prematurely
          const adjustmentCutoff = new Date(Math.max(data.periodEnd.getTime(), Date.now()));
          const pendingAdjustments = await tx.payrollAdjustment.findMany({
            where: {
              workerId,
              status: "PENDING",
              payrollBatchId: null,
              effectiveDate: { lte: adjustmentCutoff },
            },
            orderBy: { createdAt: "asc" },
          });

          let leaveSalary = 0;
          let bonusAdditions = 0;
          let penaltyDeduction = 0;
          const appliedAdjustmentIds: string[] = [];

          for (const adj of pendingAdjustments) {
            const adjAmt = roundHalala(Math.max(0, Number(adj.amount || 0)));
            if (adjAmt <= 0) continue;
            const adjType = String(adj.adjustmentType || "").toUpperCase();
            if (adjType === "PENALTY" || adjType === "DEDUCTION") {
              penaltyDeduction = roundHalala(penaltyDeduction + adjAmt);
            } else if (adjType === "LEAVE_SALARY" || adjType === "LEAVE_ENCASHMENT") {
              leaveSalary = roundHalala(leaveSalary + adjAmt);
            } else {
              bonusAdditions = roundHalala(bonusAdditions + adjAmt);
            }
            appliedAdjustmentIds.push(adj.id);
          }

          const allowances = roundHalala(baseAllowances + bonusAdditions);
          const grossEarnings = roundHalala(basic + ot + holPay + allowances + leaveSalary);

          // Automatic active WorkerLoan installment recovery (bounded so net never goes negative)
          const activeLoans = await tx.workerLoan.findMany({
            where: { workerId, status: "ACTIVE", remainingBalance: { gt: 0 } },
            orderBy: { createdAt: "asc" },
          });

          // 5d: Configurable deduction cap (default 50% of gross wages per KSA Labor Law Art. 93)
          const maxTotalDeductions = roundHalala(grossEarnings * (deductionCapPct / 100));
          const maxNonStatutoryDeductions = Math.max(0, roundHalala(maxTotalDeductions - gosi.gosiEmployee));
          if (penaltyDeduction > maxNonStatutoryDeductions) {
            penaltyDeduction = maxNonStatutoryDeductions;
          }

          let loanDeduction = 0;
          const loanUpdates: Array<{ loanId: string; installment: number; nextRemaining: number; nextRecovered: number }> = [];
          const availableAfterStatutory = Math.max(0, roundHalala(Math.min(
            grossEarnings - gosi.gosiEmployee - penaltyDeduction,
            maxNonStatutoryDeductions - penaltyDeduction
          )));

          for (const loan of activeLoans) {
            const headroom = roundHalala(Math.max(0, availableAfterStatutory - loanDeduction));
            if (headroom <= 0) break;
            const plannedInstallment = Math.min(
              roundHalala(Number(loan.monthlyInstallment || 0)),
              roundHalala(Number(loan.remainingBalance || 0))
            );
            const actualRecovery = roundHalala(Math.min(plannedInstallment, headroom));
            if (actualRecovery <= 0) continue;
            loanDeduction = roundHalala(loanDeduction + actualRecovery);
            loanUpdates.push({
              loanId: loan.id,
              installment: actualRecovery,
              nextRecovered: roundHalala(Number(loan.recoveredAmount || 0) + actualRecovery),
              nextRemaining: roundHalala(Math.max(0, Number(loan.remainingBalance || 0) - actualRecovery)),
            });
          }

          if (gosi.gosiEmployee + loanDeduction + penaltyDeduction > grossEarnings) throw policyError(`${workerName}: deductions exceed earnings; review the statutory wage and adjustments.`);
          const totalDeductions = roundHalala(gosi.gosiEmployee + loanDeduction + penaltyDeduction);
          const net = roundHalala(Math.max(0, grossEarnings - totalDeductions));

          totalAmount = roundHalala(totalAmount + net);
          totalGosiEmployee = roundHalala(totalGosiEmployee + gosi.gosiEmployee);
          totalGosiEmployer = roundHalala(totalGosiEmployer + gosi.gosiEmployer);
          totalEosbAccrual = roundHalala(totalEosbAccrual + eosb.monthlyAccrualProvision);

          payslipDataList.push({
            workerId,
            employmentType,
            regularHours: regHours,
            overtimeHours: otHours,
            holidayHours: holHours,
            basicSalary: basic,
            overtimeSalary: ot,
            holidaySalary: holPay,
            allowances,
            leaveSalary,
            gosiBase: gosi.gosiBase,
            gosiEmployee: gosi.gosiEmployee,
            gosiEmployer: gosi.gosiEmployer,
            eosbAccrual: eosb.monthlyAccrualProvision,
            loanDeduction,
            penaltyDeduction,
            deductions: totalDeductions,
            netSalary: net,
            workerName,
            loanUpdates,
            adjustmentIds: appliedAdjustmentIds,
            policySnapshot: gosi.policySnapshot, statutoryClaim: gosi.claim,
          });
        }

        // 5. Atomically claim all eligible APPROVED GroupTimesheets inside the transaction.
        const eligibleTimesheetIds = eligibleTimesheets.map((e) => e.ts.id);
        const claimRes = await tx.groupTimesheet.updateMany({
          where: {
            id: { in: eligibleTimesheetIds },
            status: "APPROVED",
          },
          data: { status: "PROCESSED", payrollStatus: "COMPILED" },
        });

        if (claimRes.count !== eligibleTimesheetIds.length) {
          const err: any = new Error(
            "One or more selected timesheets were concurrently consumed by another payroll compilation."
          );
          err.httpStatus = 409;
          err.code = "TIMESHEET_ALREADY_CONSUMED";
          throw err;
        }

        // 6. Create PayrollBatch with collision-safe code inside the transaction.
        const year = accountingYear();
        const baseBatchCount = await tx.payrollBatch.count();
        const { code: batchCode } = await generateUniqueCodeInTx(
          tx,
          "payrollBatch",
          "PAY",
          year,
          baseBatchCount + 1
        );

        const batch = await tx.payrollBatch.create({
          data: {
            code: batchCode,
            name: batchName,
            status: "DRAFT",
            totalAmount,
            totalGosiEmployee,
            totalGosiEmployer,
            totalEosbAccrual,
            createdBy: actorLabel,
            createdByUserId: actor?.id || null,
          },
        });

        // 7. Persist durable 1-to-1 source-to-batch provenance rows (enforced by UNIQUE(groupTimesheetId)).
        const createdSources: any[] = [];
        for (const entry of eligibleTimesheets) {
          const src = await tx.payrollBatchSource.create({
            data: {
              payrollBatchId: batch.id,
              groupTimesheetId: entry.ts.id,
              totalRegularHours: entry.totalRegularHours,
              totalOvertimeHours: entry.totalOvertimeHours,
              workerCount: entry.workerCount,
              consumedBy: actorLabel,
            },
          });
          createdSources.push(src);
        }

        // 8. Create Payslips inside the transaction.
        let nextPayslipSeq = (await tx.payslip.count()) + 1;
        const createdPayslips: any[] = [];
        for (const ps of payslipDataList) {
          await recordStatutoryClaim(tx, batch.id, ps.statutoryClaim);
          const generated = await generateUniqueCodeInTx(
            tx,
            "payslip",
            "SLP",
            year,
            nextPayslipSeq
          );
          nextPayslipSeq = generated.nextSeq;

          const createdSlip = await tx.payslip.create({
            data: {
              code: generated.code,
              batchId: batch.id,
              workerId: ps.workerId,
              employmentType: ps.employmentType,
              regularHours: ps.regularHours,
              overtimeHours: ps.overtimeHours,
              holidayHours: ps.holidayHours,
              basicSalary: ps.basicSalary,
              overtimeSalary: ps.overtimeSalary,
              holidaySalary: ps.holidaySalary,
              allowances: ps.allowances,
              leaveSalary: ps.leaveSalary,
              statutorySnapshot: JSON.stringify(ps.policySnapshot),
              gosiBase: ps.gosiBase,
              gosiEmployee: ps.gosiEmployee,
              gosiEmployer: ps.gosiEmployer,
              eosbAccrual: ps.eosbAccrual,
              loanDeduction: ps.loanDeduction,
              penaltyDeduction: ps.penaltyDeduction,
              deductions: ps.deductions,
              netSalary: ps.netSalary,
              status: "PENDING",
            },
          });
          createdPayslips.push(createdSlip);

          // Update recovered loan balances atomically inside tx & persist exact PayrollLoanRecovery provenance
          for (const lu of ps.loanUpdates) {
            await tx.workerLoan.update({
              where: { id: lu.loanId },
              data: {
                recoveredAmount: lu.nextRecovered,
                remainingBalance: lu.nextRemaining,
                status: lu.nextRemaining <= 0 ? "RECOVERED" : "ACTIVE",
              },
            });
            await (tx as any).payrollLoanRecovery.create({
              data: {
                payrollBatchId: batch.id,
                payslipId: createdSlip.id,
                workerLoanId: lu.loanId,
                workerId: ps.workerId,
                amount: lu.installment,
                status: "APPLIED",
              },
            });
          }

          // Mark pending payroll adjustments as APPLIED to this batch
          if (ps.adjustmentIds.length > 0) {
            await tx.payrollAdjustment.updateMany({
              where: { id: { in: ps.adjustmentIds } },
              data: {
                status: "APPLIED",
                payrollBatchId: batch.id,
              },
            });
          }
        }

        // 9. Update corresponding PayrollReadyRecords with PROCESSED state and batch provenance.
        await tx.payrollReadyRecord.updateMany({
          where: {
            group_timesheet_id: { in: eligibleTimesheetIds },
            payroll_batch_id: null,
          },
          data: {
            status: "PROCESSED",
            processing_status: "PROCESSED",
            payroll_batch_id: batch.id,
          },
        });

        // 10. Write authenticated audit record inside the same transaction.
        const sourceCodes = eligibleTimesheets.map((e) => e.ts.code).join(", ");
        await logAudit(
          "CREATE",
          "PayrollBatch",
          batch.id,
          `Compiled payroll batch ${batch.code} from ${eligibleTimesheets.length} approved timesheet(s) [${sourceCodes}] for ${payslipDataList.length} crew member(s), total: SAR ${totalAmount.toFixed(2)}`,
          actor || role,
          tx
        );

        return {
          ...batch,
          payslips: createdPayslips,
          sources: createdSources,
          sourceTimesheetIds: eligibleTimesheetIds,
        };
      });

      return res.json(compiled);
    } catch (e: any) {
      if (e?.httpStatus && e.httpStatus >= 400 && e.httpStatus < 500) {
        return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => (e.payload || {
            error: e.message || "Payroll compilation rejected.",
            ...(e.code ? { code: e.code } : {}),
          }));
      }

      if (isUniqueConstraintViolation(e)) {
        const msg = String(e?.message || "");
        const targets = Array.isArray(e?.meta?.target) ? e.meta.target.map(String) : [];
        const isSourceConflict =
          targets.includes("groupTimesheetId") ||
          msg.includes("PayrollBatchSource_groupTimesheetId_key") ||
          msg.includes("groupTimesheetId");
        if (isSourceConflict) {
          return res.status(409).json({
            error: "One or more selected timesheets have already been consumed by another payroll batch.",
            code: "TIMESHEET_ALREADY_CONSUMED",
          });
        }
      }

      if (e?.status !== 429 && e?.status !== 503) {
        console.error(e);
      }
      return sendServerError(res, req, e, "Failed to compile payroll batch.");
    }
  });


  const PRIVILEGED_PAYROLL_STATUSES = new Set(["APPROVED", "PAID", "REJECTED"]);

  router.put("/batches/:id", async (req, res) => {
    const actor = (req as any).user;
    const role = actor?.role as string;
    const canEdit = hasPermission(role, "payroll", "edit");
    const canApprove = hasPermission(role, "payroll", "approve");
    if (!canEdit && !canApprove) {
      return res.status(403).json({ error: "Access denied." });
    }

    const rawStatus = req.body?.status;
    if (rawStatus !== undefined && rawStatus !== null && typeof rawStatus !== "string") {
      return res.status(400).json({ error: "Invalid status value." });
    }
    const requestedStatus =
      typeof rawStatus === "string" && rawStatus.trim() !== ""
        ? rawStatus.trim().toUpperCase()
        : undefined;

    const rawName = req.body?.name;
    if (rawName !== undefined && rawName !== null && typeof rawName !== "string") {
      return res.status(400).json({ error: "Invalid batch name value." });
    }
    const requestedName =
      typeof rawName === "string" && rawName.trim() !== ""
        ? rawName.trim()
        : undefined;

    const rawPaymentMethod = req.body?.paymentMethod;
    if (rawPaymentMethod !== undefined && rawPaymentMethod !== null && typeof rawPaymentMethod !== "string") {
      return res.status(400).json({ error: "Invalid paymentMethod value." });
    }
    const normalizedPaymentMethod =
      typeof rawPaymentMethod === "string" && rawPaymentMethod.trim() !== ""
        ? rawPaymentMethod.trim()
        : "WPS";

    // Pre-DB fail-closed authorization checks before any mutation or state transition:
    // 1. Approval, rejection, and payment disbursement transitions strictly require payroll.approve.
    if (requestedStatus && PRIVILEGED_PAYROLL_STATUSES.has(requestedStatus) && !canApprove) {
      return res.status(403).json({
        error: `Access denied: payroll approval permission is required to transition a batch to ${requestedStatus}.`
      });
    }

    // 2. Ordinary metadata edits (such as renaming a draft batch) strictly require payroll.edit.
    if (requestedName && !canEdit) {
      return res.status(403).json({
        error: "Access denied: payroll edit permission is required to modify batch details."
      });
    }

    const batchId = req.params.id;
    const isPostgres =
      (process.env.DATABASE_URL || "").toLowerCase().startsWith("postgres://") ||
      (process.env.DATABASE_URL || "").toLowerCase().startsWith("postgresql://");

    try {
      const txResult = await withSerializableTransaction(async (tx) => {
        // On PostgreSQL, acquire a row-level exclusive lock before inspecting batch state
        // so concurrent approval/disbursement requests serialize at the database level.
        if (isPostgres) {
          await tx.$executeRaw`SELECT "id" FROM "PayrollBatch" WHERE "id" = ${batchId} FOR UPDATE`;
        }

        const batch = await tx.payrollBatch.findUnique({
          where: { id: batchId },
          include: { payslips: {include:{worker:{select:{
            id:true,iban:true,iqama_number:true,full_name:true,first_name:true,last_name:true,updatedAt:true,
          }}}}, companySources: true }
        });
        if (!batch) {
          const err: any = new Error("Payroll batch not found.");
          err.httpStatus = 404;
          err.code = "PAYROLL_BATCH_NOT_FOUND";
          throw err;
        }

        if (batch.companySources.length && batch.status === "REJECTED" && requestedStatus && requestedStatus !== "REJECTED") throw Object.assign(new Error("Rejected company salary runs cannot be reopened. Create a fresh reviewed run for the released month."), { httpStatus: 409, code: "SALARY_RUN_RECOMPILE_REQUIRED" });
        const parseApproverUserIds = (raw: string | null | undefined, currentApprovedBy?: string | null): string[] => {
          const out = new Set<string>();
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) {
                for (const id of parsed) {
                  if (typeof id === "string" && id.trim()) out.add(id.trim());
                }
              }
            } catch {
              // ignore malformed legacy value
            }
          }
          if (currentApprovedBy && currentApprovedBy.trim()) out.add(currentApprovedBy.trim());
          return Array.from(out);
        };

        const matchesAuditActor = (
          audit: { actorId?: string | null; details?: string | null } | null | undefined
        ): boolean => {
          if (!audit) return false;
          if (audit.actorId && actor?.id && audit.actorId === actor.id) return true;
          if (audit.details && isSameActor(audit.details, actor, role)) return true;
          return false;
        };

        let lastEditorAudit: { actorId: string | null; details: string | null } | null = null;
        if (!batch.createdByUserId) {
          lastEditorAudit = await tx.auditLog.findFirst({
            where: {
              entity: "PayrollBatch",
              entityId: batch.id,
              action: { in: ["CREATE", "UPDATE", "create", "update"] },
            },
            orderBy: { createdAt: "desc" },
            select: { actorId: true, details: true },
          });
        }

        // Wave M4 + Group 1b: Universal Segregation of Duties (SoD) for BOTH Company AND Manpower payroll batches
        const isCreatorApproving =
          (batch.companySources.length > 0 && isSameActor(batch.createdBy, actor, role)) ||
          Boolean((batch as any).createdByUserId && actor?.id && (batch as any).createdByUserId === actor.id) ||
          (!batch.createdByUserId && matchesAuditActor(lastEditorAudit));
        if (requestedStatus === "APPROVED" && isCreatorApproving) {
          throw Object.assign(
            new Error("Segregation of Duties violation: a different authorized approver must approve this payroll batch."),
            { httpStatus: 403, code: "SELF_APPROVAL_DENIED" }
          );
        }
        const isPrivilegedTarget = Boolean(
          requestedStatus && PRIVILEGED_PAYROLL_STATUSES.has(requestedStatus)
        );
        const isApprovedOrPaidBatch = batch.status === "APPROVED" || batch.status === "PAID";
        const isPrivilegedReversal =
          isApprovedOrPaidBatch && requestedStatus !== undefined && requestedStatus !== batch.status;

        // Modifying or reverting an already APPROVED/PAID batch requires payroll.approve.
        if ((isPrivilegedTarget || isApprovedOrPaidBatch) && !canApprove) {
          const err: any = new Error(
            "Access denied: payroll approval permission is required for approval, disbursement, or post-approval changes."
          );
          err.httpStatus = 403;
          err.code = "FORBIDDEN";
          throw err;
        }

        // Ordinary edits (non-privileged status updates or draft metadata edits) require payroll.edit.
        const isOrdinaryEdit = !isPrivilegedTarget && !isPrivilegedReversal;
        if (isOrdinaryEdit && !canEdit) {
          const err: any = new Error(
            "Access denied: payroll edit permission is required to edit a draft payroll batch."
          );
          err.httpStatus = 403;
          err.code = "FORBIDDEN";
          throw err;
        }

        // Reject duplicate or concurrent disbursement attempts cleanly with zero mutations.
        if (requestedStatus === "PAID" && batch.status === "PAID") {
          const err: any = new Error("Payroll batch has already been paid and disbursed.");
          err.httpStatus = 409;
          err.code = "PAYROLL_BATCH_ALREADY_PAID";
          err.payload = {
            error: "Payroll batch has already been paid and disbursed.",
            code: "PAYROLL_BATCH_ALREADY_PAID",
            batchId: batch.id,
            batchCode: batch.code,
            status: batch.status,
          };
          throw err;
        }

        if (requestedStatus && !checkTransition("PayrollBatch", batch.status, requestedStatus)) {
          const err: any = new Error("Invalid status transition");
          err.httpStatus = 400;
          err.code = "INVALID_STATUS_TRANSITION";
          throw err;
        }

        // Wave M4: Require Stage 1 Accrual GL before payment for company batches AND any manpower batch with GOSI/EOSB/Loan subledger impacts
        const hasStatutoryOrLoanImpact = (batch.payslips || []).some(
          (p: any) =>
            Number(p.gosiEmployee || 0) > 0 ||
            Number(p.gosiEmployer || 0) > 0 ||
            Number(p.eosbAccrual || 0) > 0 ||
            Number(p.loanDeduction || 0) > 0
        );
        if (requestedStatus === "PAID" && !batch.accrualJournalEntryId && (batch.companySources.length > 0 || hasStatutoryOrLoanImpact)) {
          throw Object.assign(
            new Error(
              "Post Stage 1 Payroll Accrual GL (/accrue) before recording payment so GOSI (2070), EOSB (2080), and Employee Loan Recovery (1250) liabilities reconcile cleanly."
            ),
            {
              httpStatus: 409,
              code: batch.companySources.length > 0 ? "COMPANY_PAYROLL_ACCRUAL_REQUIRED" : "PAYROLL_ACCRUAL_REQUIRED",
            }
          );
        }
        const isDisbursement = requestedStatus === "PAID" && batch.status === "APPROVED";
        if (isDisbursement && roundHalala(batch.totalAmount) < 0) {
          const err: any = new Error("Cannot disburse a payroll batch with a negative total amount.");
          err.httpStatus = 400;
          err.code = "INVALID_PAYROLL_AMOUNT";
          throw err;
        }

        const allApproverIds = parseApproverUserIds((batch as any).approverUserIds, batch.approvedByUserId);
        if (isDisbursement) {
          if (!actor?.id || !hasPermission(role,"payroll","pay") || allApproverIds.includes(actor.id) ||
              actor.id === batch.createdByUserId || (!batch.createdByUserId && (isSameActor(batch.createdBy,actor,role) || matchesAuditActor(lastEditorAudit))))
            throw Object.assign(new Error("A separate authorized payer must release payroll."),{httpStatus:403,code:"PAYROLL_INDEPENDENT_PAYER"});
          if (!batch.approvedByUserId || batch.payslips.some(p=>p.paymentIdentityHash !== paymentIdentity(p.worker)))
            throw Object.assign(new Error("Payment details changed after approval. Re-review payroll."),{httpStatus:409,code:"PAYMENT_DETAILS_CHANGED"});
        }
        const bank = isDisbursement ? await postingBank(tx, req.body.bankAccountId) : null;
        const updateData: { paidByUserId?:string; paymentBankAccountId?: string; status?: string; name?: string; approvedByUserId?: string | null; approverUserIds?: string; approvedAt?: Date } = {};
        if (isDisbursement) updateData.paidByUserId=actor.id;
        if (bank && roundHalala(batch.totalAmount) > 0) updateData.paymentBankAccountId = bank.id;
        if (requestedStatus) updateData.status = requestedStatus;
        if (actor?.id && requestedStatus !== batch.status && ["REJECTED", "DRAFT"].includes(requestedStatus || "")) {
          updateData.approverUserIds = JSON.stringify([...new Set([...allApproverIds, actor.id])]);
        }
        const recheck = requestedStatus === "APPROVED" && batch.status === "APPROVED" && req.body.paymentReviewVersion !== undefined;
        if (recheck && (shouldMask(role,"payroll_salaries") ||
            req.body.paymentReviewVersion !== reviewVersion(batch.payslips) ||
            (batch.approvedByUserId && batch.payslips.every(p=>p.paymentIdentityHash === paymentIdentity(p.worker))))) {
          throw Object.assign(new Error("Review is no longer current. Refresh the batch."), {httpStatus:409});
        }
        if (requestedStatus === "APPROVED" && (batch.status !== "APPROVED" || recheck)) {
          for (const slip of batch.payslips) {
            await tx.payslip.update({where:{id:slip.id},data:{paymentIdentityHash:paymentIdentity(slip.worker)}});
          }
          const nextApprovers = Array.from(new Set([...allApproverIds, ...(actor?.id ? [actor.id] : [])]));
          updateData.approvedByUserId = actor?.id || null;
          updateData.approverUserIds = JSON.stringify(nextApprovers);
          updateData.approvedAt = new Date();
        }
        if (requestedName) updateData.name = requestedName;

        if (Object.keys(updateData).length > 0) {
          // Conditional status compare-and-swap inside the transaction prevents race conditions
          // across both SQLite and PostgreSQL.
          const claim = await tx.payrollBatch.updateMany({
            where: {
              id: batch.id,
              status: batch.status,
            },
            data: updateData,
          });

          if (claim.count !== 1) {
            const current = await tx.payrollBatch.findUnique({ where: { id: batch.id } });
            if (requestedStatus === "PAID" && current?.status === "PAID") {
              const err: any = new Error("Payroll batch has already been paid and disbursed.");
              err.httpStatus = 409;
              err.code = "PAYROLL_BATCH_ALREADY_PAID";
              err.payload = {
                error: "Payroll batch has already been paid and disbursed.",
                code: "PAYROLL_BATCH_ALREADY_PAID",
                batchId: current.id,
                batchCode: current.code,
                status: current.status,
              };
              throw err;
            }
            const err: any = new Error("Payroll batch was concurrently modified. Please retry.");
            err.httpStatus = 409;
            err.code = "PAYROLL_BATCH_CONCURRENT_MODIFICATION";
            throw err;
          }
        }

        if ((requestedStatus === "APPROVED" && batch.status !== "APPROVED") || isDisbursement) {
          await tx.payslip.updateMany({
            where: { batchId: batch.id },
            data: {
              status: isDisbursement ? "PAID" : "PENDING",
              paymentMethod: normalizedPaymentMethod,
            },
          });
        }

        // Release compiled timesheet sources, worker loan deductions & payroll adjustments on REJECTED
        if ((requestedStatus === "REJECTED" || requestedStatus === "DRAFT") && (batch as any).accrualJournalEntryId) {
          const err: any = new Error(
            `Cannot revert or reject Payroll Batch ${batch.code}: Stage 1 Payroll Accrual GL has already been posted. Reverse the accrual journal entry first.`
          );
          err.httpStatus = 409;
          err.code = "PAYROLL_ACCRUAL_ALREADY_POSTED";
          throw err;
        }

        if (requestedStatus === "REJECTED" && batch.status !== "REJECTED") {
          const sources = await tx.payrollBatchSource.findMany({
            where: { payrollBatchId: batch.id },
            select: { groupTimesheetId: true },
          });
          const tsIds = sources.map((s) => s.groupTimesheetId);
          if (tsIds.length > 0) {
            await restrictedDeletes.batchSources(tx,batch.id);
            await tx.groupTimesheet.updateMany({
              where: { id: { in: tsIds }, status: "PROCESSED" },
              data: { status: "APPROVED", payrollStatus: "PENDING" },
            });
            await tx.payrollReadyRecord.updateMany({
              where: {
                OR: [
                  { payroll_batch_id: batch.id },
                  { group_timesheet_id: { in: tsIds }, status: "PROCESSED" },
                ],
              },
              data: { status: "PENDING", processing_status: "PENDING", payroll_batch_id: null },
            });
          }

          // Restore pending payroll adjustments previously consumed by this rejected batch
          await tx.payrollAdjustment.updateMany({
            where: { payrollBatchId: batch.id },
            data: { status: "PENDING", payrollBatchId: null },
          });

          // Company salary snapshots identify the exact loans recovered by this batch.
          const monthlyWorkerIds = new Set(batch.companySources.map(source => source.workerId));
          for (const source of batch.companySources) {
            if (!source.activePeriod) continue;
            const snapshot = JSON.parse(source.snapshot);
            for (const recovery of snapshot.recoveries || []) {
              const loan = await tx.workerLoan.findUniqueOrThrow({ where: { id: recovery.loanId } });
              const recovered = roundHalala(loan.recoveredAmount - recovery.installment);
              const remaining = roundHalala(loan.remainingBalance + recovery.installment);
              if (recovered < 0 || remaining > roundHalala(loan.principalAmount)) throw Object.assign(new Error("Loan history changed; accounting review is required before rejection."), { httpStatus: 409 });
              await tx.workerLoan.update({ where: { id: loan.id }, data: { recoveredAmount: recovered, remainingBalance: remaining, status: loan.status === "PAUSED" ? "PAUSED" : "ACTIVE" } });
            }
          }
          await tx.companyPayrollSource.updateMany({ where: { payrollBatchId: batch.id }, data: { activePeriod: null } });
          await tx.statutoryPayrollClaim.updateMany({ where: { payrollBatchId: batch.id, active: true }, data: { active: false } });
          // Wave M4: Exact per-loan provenance rollback via PayrollLoanRecovery (eliminates heuristic multi-loan corruption)
          const recordedRecoveries = await (tx as any).payrollLoanRecovery.findMany({
            where: { payrollBatchId: batch.id, status: "APPLIED" },
          });
          if (recordedRecoveries.length > 0) {
            for (const rec of recordedRecoveries) {
              const ln = await tx.workerLoan.findUnique({ where: { id: rec.workerLoanId } });
              if (ln) {
                const nextRecovered = roundHalala(Math.max(0, Number(ln.recoveredAmount || 0) - Number(rec.amount || 0)));
                const nextRemaining = roundHalala(Math.min(Number(ln.principalAmount || 0), Number(ln.remainingBalance || 0) + Number(rec.amount || 0)));
                await tx.workerLoan.update({
                  where: { id: ln.id },
                  data: {
                    recoveredAmount: nextRecovered,
                    remainingBalance: nextRemaining,
                    status: nextRemaining > 0 ? "ACTIVE" : "RECOVERED",
                  },
                });
              }
              await (tx as any).payrollLoanRecovery.update({
                where: { id: rec.id },
                data: { status: "REVERSED", reversedAt: new Date() },
              });
            }
          } else {
            // Legacy fallback only for pre-M34 batches lacking PayrollLoanRecovery rows
            for (const ps of batch.payslips || []) {
              if (monthlyWorkerIds.has(ps.workerId)) continue;
              let toRestore = roundHalala(Number((ps as any).loanDeduction || 0));
              if (toRestore <= 0) continue;
              const workerLoans = await tx.workerLoan.findMany({
                where: { workerId: ps.workerId, recoveredAmount: { gt: 0 } },
                orderBy: { updatedAt: "desc" },
              });
              for (const ln of workerLoans) {
                if (toRestore <= 0) break;
                const restoreHere = roundHalala(Math.min(toRestore, Number(ln.recoveredAmount || 0)));
                if (restoreHere <= 0) continue;
                const nextRecovered = roundHalala(Math.max(0, Number(ln.recoveredAmount || 0) - restoreHere));
                const nextRemaining = roundHalala(Math.min(Number(ln.principalAmount || 0), Number(ln.remainingBalance || 0) + restoreHere));
                await tx.workerLoan.update({
                  where: { id: ln.id },
                  data: {
                    recoveredAmount: nextRecovered,
                    remainingBalance: nextRemaining,
                    status: nextRemaining > 0 ? "ACTIVE" : "RECOVERED",
                  },
                });
                toRestore = roundHalala(toRestore - restoreHere);
              }
            }
          }
        }

        if (isDisbursement) {
          const paidSources = await tx.payrollBatchSource.findMany({
            where: { payrollBatchId: batch.id },
            select: { groupTimesheetId: true },
          });
          if (paidSources.length > 0) {
            await tx.groupTimesheet.updateMany({
              where: { id: { in: paidSources.map((s) => s.groupTimesheetId) } },
              data: { payrollStatus: "PAID" },
            });
          }
        }

        // Automated SOCPA / IFRS General Ledger Double-Entry Posting for Paid Payroll Batch.
        // Participates strictly in the same transaction (`tx`); any failure rolls back the entire payment.
        let journalEntry: any = null;
        if (isDisbursement && roundHalala(batch.totalAmount) > 0) {
          journalEntry = await AccountingAutomationService.postPayrollDisbursed({
            bankLedgerId: bank?.glAccountId,
            batch: {
              id: batch.id,
              code: batch.code,
              name: requestedName || batch.name,
              totalAmount: batch.totalAmount,
              accrualJournalEntryId: (batch as any).accrualJournalEntryId || null,
            },
            performedBy: actor || role,
            txClient: tx,
          });
          if (journalEntry?.id) {
            await tx.payrollBatch.update({
              where: { id: batch.id },
              data: { paymentJournalEntryId: journalEntry.id },
            });
          }
          if (bank) {
            await tx.bankAccount.update({ where: { id: bank.id },
              data: { currentBalance: { decrement: roundHalala(batch.totalAmount) } } });
          }
        }

        const updatedBatch =
          Object.keys(updateData).length > 0
            ? await tx.payrollBatch.findUnique({ where: { id: batch.id } })
            : batch;

        const auditDetails = recheck
          ? `Reapproved employee payment details for ${batch.code}. Prior approver: ${batch.approvedByUserId || "unrecorded"}`
          : isDisbursement
          ? `Disbursed payroll batch ${batch.code} (status: PAID, method: ${normalizedPaymentMethod}${bank ? ", bank: " + bank.code : ""}${journalEntry ? `, GL Journal: ${journalEntry.code}, amount: SAR ${roundHalala(batch.totalAmount).toFixed(2)}` : ""})`
          : requestedStatus
            ? `Updated payroll batch ${batch.code} status to ${requestedStatus}`
            : `Updated payroll batch ${batch.code}`;

        await logAudit(
          requestedStatus === "APPROVED" ? "APPROVE" : requestedStatus === "PAID" ? "PAY" :
            requestedStatus === "REJECTED" ? "REJECT" : requestedStatus === "DRAFT" && batch.status !== "DRAFT" ? "REOPEN" : "UPDATE",
          "PayrollBatch",
          batch.id,
          auditDetails,
          actor || role,
          tx
        );

        return {
          updatedBatch: updatedBatch || batch,
          journalEntry,
        };
      });

      return res.json({
        ...txResult.updatedBatch,
        ...(txResult.journalEntry
          ? {
              journalEntryId: txResult.journalEntry.id,
              journalEntryCode: txResult.journalEntry.code,
            }
          : {}),
      });
    } catch (e: any) {
      if (e?.httpStatus && e.httpStatus >= 400 && e.httpStatus < 500) {
        return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => (e.payload || {
            error: e.message || "Request rejected.",
            ...(e.code ? { code: e.code } : {}),
          }));
      }

      if (isUniqueConstraintViolation(e)) {
        const msg = String(e?.message || "");
        const targets = Array.isArray(e?.meta?.target) ? e.meta.target.map(String) : [];
        const isPayrollJournalConflict =
          targets.includes("referenceType") ||
          targets.includes("referenceId") ||
          msg.includes("JournalEntry_referenceType_referenceId_key") ||
          msg.includes("referenceType");
        if (isPayrollJournalConflict) {
          return res.status(409).json({
            error: "Payroll batch has already been paid and disbursed.",
            code: "PAYROLL_BATCH_ALREADY_PAID",
            batchId: req.params.id,
          });
        }
      }

      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      if (e?.code === "GL_ACCOUNT_MISSING") {
        // Stable configuration signal for disbursement recovery, never a provider code.
        return res.status(500).json({ error: "Failed to update payroll batch.", code: "GL_ACCOUNT_MISSING", requestId: res.getHeader("X-Request-ID") });
      }
      return sendServerError(res, req, e, "Failed to update payroll batch.");
    }
  });

  // --- Stage 1 Payroll Accrual GL Posting (Dr 5010 / Cr 2060 Accrued Salaries, Cr 2070 GOSI, Cr 2080 EOSB, Cr 1250 Loans) ---
  router.post("/batches/:id/accrue", async (req, res) => {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "payroll", "approve")) {
      return res.status(403).json({
        error: "Access denied: payroll approval permission is required to post payroll accrual GL.",
      });
    }

    const batchId = req.params.id;
    try {
      const result = await withSerializableTransaction(async (tx) => {
        const batch = await tx.payrollBatch.findUnique({
          where: { id: batchId },
          include: {
            payslips: true,
            sources: { include: { groupTimesheet: { select: { period_end: true } } } },
            companySources: { select: { period: true } },
          },
        });
        if (!batch) {
          const err: any = new Error("Payroll batch not found.");
          err.httpStatus = 404;
          err.code = "PAYROLL_BATCH_NOT_FOUND";
          throw err;
        }
        if (batch.status !== "APPROVED") {
          const err: any = new Error(
            `Payroll accrual requires an APPROVED payroll batch (current status: ${batch.status}).`
          );
          err.httpStatus = 400;
          err.code = "INVALID_STATUS_FOR_ACCRUAL";
          throw err;
        }
        if (batch.accrualJournalEntryId) {
          const err: any = new Error(`Payroll batch ${batch.code} already has a posted accrual journal.`);
          err.httpStatus = 409;
          err.code = "PAYROLL_ACCRUAL_ALREADY_POSTED";
          throw err;
        }

        const rawPeriodEnd =
          (batch as any).periodEnd ||
          (batch.sources && batch.sources.length > 0
            ? batch.sources
                .map((s: any) => s.groupTimesheet?.period_end)
                .filter(Boolean)
                .sort((a: Date, b: Date) => new Date(b).getTime() - new Date(a).getTime())[0]
            : undefined) ||
          (batch.companySources &&
          batch.companySources.length > 0 &&
          /^\d{4}-\d{2}$/.test(String(batch.companySources[0].period || ""))
            ? (() => {
                const [y, m] = String(batch.companySources[0].period).split("-").map(Number);
                return new Date(Date.UTC(y, m, 0, 12, 0, 0));
              })()
            : undefined);
        const parsedPeriodEnd = rawPeriodEnd ? new Date(rawPeriodEnd) : new Date();
        const accrualEntryDate =
          !Number.isNaN(parsedPeriodEnd.getTime()) &&
          parsedPeriodEnd.getUTCFullYear() >= 2000 &&
          parsedPeriodEnd.getUTCFullYear() <= 2100
            ? parsedPeriodEnd
            : new Date();

        const journalEntry = await AccountingAutomationService.postPayrollAccrual({
          batch: {
            id: batch.id,
            code: batch.code,
            name: batch.name,
            totalAmount: batch.totalAmount,
            totalGosiEmployee: batch.totalGosiEmployee,
            totalGosiEmployer: batch.totalGosiEmployer,
            totalEosbAccrual: batch.totalEosbAccrual,
          },
          payslips: batch.payslips,
          performedBy: actor || role,
          entryDate: accrualEntryDate,
          txClient: tx,
        });

        const updatedBatch = await tx.payrollBatch.update({
          where: { id: batch.id },
          data: { accrualJournalEntryId: journalEntry.id },
        });

        return { batch: updatedBatch, journalEntry };
      });

      return res.status(201).json({
        ...result.batch,
        accrualJournalEntryId: result.journalEntry.id,
        accrualJournalEntryCode: result.journalEntry.code,
        journalEntry: result.journalEntry,
      });
    } catch (e: any) {
      if (e?.httpStatus && e.httpStatus >= 400 && e.httpStatus < 500) {
        return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({
          error: e.message,
          ...(e.code ? { code: e.code } : {}),
        }));
      }
      console.error("[Payroll] Accrual GL posting failed:", e);
      return sendServerError(res, req, e, "Failed to post payroll accrual GL.");
    }
  });

  // --- Saudi Wage Protection System (WPS / MHRSD SIF) Payroll Export ---

  router.get(["/batches/:id/export-sif", "/batches/:id/sif"], async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) {
        return res.status(403).json({ error: "Access denied: Role cannot export official WPS files." });
      }

      const batch = await prisma.payrollBatch.findUnique({
        where: { id: req.params.id },
        include: {
          payslips: {
            include: { worker: true }
          }
        }
      });

      if (!batch) {
        return res.status(404).json({ error: "Payroll batch not found." });
      }
      if (!["APPROVED", "PAID"].includes(batch.status)) {
        return res.status(400).json({
          error: `Official WPS SIF export requires an APPROVED or PAID payroll batch (current status: ${batch.status}).`,
          code: "WPS_EXPORT_REQUIRES_APPROVED_BATCH"
        });
      }

      const now = new Date();
      const fileDate = format(now, "yyyy-MM-dd");
      const fileTime = format(now, "HH:mm:ss");

      const settings = await getSystemSettings();
      const employerCr = (settings.crNumber || "").trim();
      if (!/^\d{10}$/.test(employerCr)) {
        return res.status(422).json({
          error: "Invalid or missing Employer Commercial Registration (CR) in System Settings. Saudi WPS SIF requires a valid 10-digit CR.",
          code: "WPS_INVALID_EMPLOYER_CR",
        });
      }
      const requestedBank = String(req.query.employerBankCode || (settings as any).employerBankCode || "RIBL").trim().toUpperCase();
      const bankCode = /^[A-Z0-9]{4,8}$/.test(requestedBank) ? requestedBank : "RIBL";
      const employeeCount = batch.payslips.length;

      // Helper to detect Saudi bank routing codes from IBAN
      const detectBankCode = (iban?: string | null): string => {
        if (!iban) return "";
        const cleanIban = iban.toUpperCase().replace(/\s+/g, "");
        if (cleanIban.length >= 6) {
          const bankId = cleanIban.substring(4, 6);
          switch (bankId) {
            case "80": return "RJHI"; // Al Rajhi Bank
            case "15": return "ALBI"; // Bank AlBilad
            case "60": return "BJAZ"; // Bank AlJazira
            case "10": return "NCBK"; // Saudi National Bank (SNB / NCB)
            case "20": return "RIBL"; // Riyad Bank
            case "05": return "ALIN"; // Alinma Bank
            case "45":
            case "50": return "SABB"; // Saudi Awwal Bank (SAB / SABB)
            case "55":
            case "65": return "BSFR"; // Banque Saudi Fransi
            case "30": return "ARNB"; // Arab National Bank
          }
        }
        return "";
      };

      // Strict Saudi WPS bank validation (no fabricated dummy IBAN or Iqama values)
      const validationErrors: string[] = [];
      let reconciledTotal = 0;
      const amountErrors: string[] = [];

      // Employee Records (SDR): Iqama/ID, Name, Bank Code, IBAN, Basic Salary, Housing, Other Earnings, Deductions
      const employeeRecords = batch.payslips.map(ps => {
        const worker = ps.worker;
        const empName = String(worker?.full_name || `${worker?.first_name || "Employee"} ${worker?.last_name || ""}`)
          .replace(/[|\r\n\t\x00-\x1F\x7F]+/g, " ").trim().slice(0, 70) || "EMPLOYEE";
        const rawId = (worker?.iqama_number || "").trim();
        const rawIban = (worker?.iban || "").toUpperCase().replace(/\s+/g, "");

        if (!/^[12]\d{9}$/.test(rawId)) {
          validationErrors.push(`${empName} (${worker?.code || ps.workerId}): invalid or missing 10-digit Saudi Iqama/National ID.`);
        }
        if (!ps.paymentIdentityHash || ps.paymentIdentityHash!==paymentIdentity(worker))
          validationErrors.push("Missing or changed approved payment identity for "+ps.code+".");
        if (!validSaudiIban(rawIban)) {
          validationErrors.push(`${empName} (${worker?.code || ps.workerId}): invalid or missing 24-character Saudi IBAN (must match SA + 22 digits).`);
        }

        const empBankCode = detectBankCode(rawIban);
        if (!empBankCode) validationErrors.push("Unrecognized bank for "+ps.code+".");
        const basicNum = roundHalala(Number(ps.basicSalary || 0));
        const totalAllowancesNum = roundHalala(Number(ps.allowances || 0));
        // Housing allowance is already included inside payslip.allowances during compilation; never double-count!
        const housingNum = roundHalala(Math.min(Number(worker?.housing_allowance || 0), totalAllowancesNum));
        const nonHousingAllowances = roundHalala(Math.max(0, totalAllowancesNum - housingNum));
        const otherEarningsNum = roundHalala(
          Number(ps.overtimeSalary || 0) +
            Number(ps.holidaySalary || 0) +
            nonHousingAllowances +
            Number(ps.leaveSalary || 0)
        );
        const deductionsNum = roundHalala(Number(ps.deductions || 0));
        const rowNet = roundHalala(basicNum + housingNum + otherEarningsNum - deductionsNum);
        const amounts = [ps.basicSalary, ps.overtimeSalary, ps.holidaySalary || 0, ps.allowances, ps.leaveSalary, ps.deductions, ps.netSalary];
        if (amounts.some(value => !Number.isFinite(Number(value)) || Number(value) < 0) ||
            rowNet < 0 || Math.abs(rowNet - roundHalala(Number(ps.netSalary))) >= 0.005) {
          amountErrors.push(`Payslip ${ps.code} does not reconcile to its stored net salary.`);
        }
        reconciledTotal = roundHalala(reconciledTotal + rowNet);

        return `SDR|${rawId}|${empName}|${empBankCode}|${rawIban}|${basicNum.toFixed(2)}|${housingNum.toFixed(2)}|${otherEarningsNum.toFixed(2)}|${deductionsNum.toFixed(2)}`;
      });

      if (validationErrors.length > 0) {
        return res.status(422).json({
          error: "WPS SIF validation failed: one or more employees have missing or invalid Saudi IBAN / Iqama records.",
          code: "WPS_SIF_VALIDATION_FAILED",
          validationErrors,
        });
      }

      if (!employeeCount || !Number.isFinite(batch.totalAmount) || batch.totalAmount < 0 ||
          Math.abs(reconciledTotal - roundHalala(batch.totalAmount)) >= 0.005) {
        amountErrors.push("Employee totals do not reconcile to the approved batch amount.");
      }
      if (amountErrors.length) return res.status(422).json({
        error: "WPS export blocked: approved payroll amounts require reconciliation.",
        code: "WPS_PAYROLL_AMOUNT_MISMATCH", validationErrors: amountErrors,
      });
      const totalSalaries = reconciledTotal.toFixed(2);
      // Header Record (SCR): Employer CR, Bank, Creation Date, Creation Time, Total Net Amount, Employee Count, Currency
      const headerRecord = `SCR|${employerCr}|${bankCode}|${fileDate}|${fileTime}|${totalSalaries}|${employeeCount}|SAR`;

      const sifContent = [headerRecord, ...employeeRecords].join("\n");

      await logAudit(
        "EXPORT",
        "PayrollBatch",
        batch.id,
        `Exported official MHRSD Wage Protection System (WPS / SIF) file for batch ${batch.code} (${employeeCount} workers, SR ${Number(totalSalaries).toLocaleString()})`,
        role
      );

      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_WPS_BATCH_${batch.code}.sif"`);
      return res.send(sifContent);
    } catch (e: any) {
      console.error("WPS SIF export failed:", e);
      sendServerError(res, req, e, "Failed to generate WPS SIF export file");
    }
  });

export default router;
