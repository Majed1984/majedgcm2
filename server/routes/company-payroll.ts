import { sendRouteError } from "../lib/http-runtime";
import { companyCompensation } from "../services/company-compensation";
import { statutoryCalculation, recordStatutoryClaim } from "../services/payroll-policy";
import { pagedList, listSearch } from "../lib/paged-list";
import express from "express";
import crypto from "node:crypto";
import { prisma, hasPermission, shouldMask, withSerializableTransaction, generateCode, logAudit, roundHalala, formatAuditUser, JWT_SECRET, isUniqueConstraintViolation } from "../utils";
import { calculateSaudiGosi, calculateSaudiEosb } from "../services/saudi-payroll-engine";
const router = express.Router();
const scope = { personnelDomain: "COMPANY_EMPLOYEE", employmentType: "EMPLOYEE", payroll_eligibility: true, status: { notIn: ["ARCHIVED", "TERMINATED", "INACTIVE", "EXITED"] } };
const fail = (message: string, code = "MONTHLY_PAYROLL_REVIEW_REQUIRED", httpStatus = 409) => Object.assign(new Error(message), { code, httpStatus });
function periodDates(period: unknown) {
  if (typeof period !== "string" || !/^(20\d{2})-(0[1-9]|1[0-2])$/.test(period)) throw fail("Choose a valid salary month (YYYY-MM).", "INVALID_PAYROLL_PERIOD", 400);
  const start = new Date(period + "-01T00:00:00.000Z");
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { period, start, end };
}
function employeeIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 1000 || raw.some(id => typeof id !== "string" || !id.trim())) throw fail("Select 1–1000 company employees.", "INVALID_EMPLOYEE_SELECTION", 400);
  return [...new Set(raw.map(id => id.trim()))].sort();
}
const amount = (v: unknown) => {
  const n = Number(v); if (!Number.isFinite(n) || n < 0) throw fail("Salary and adjustment amounts must be finite and non-negative.");
  return roundHalala(n);
};
async function preview(db: any, rawPeriod: unknown, rawIds: unknown) {
  const { period, start, end } = periodDates(rawPeriod); const ids = employeeIds(rawIds);
  const employees = await db.worker.findMany({ where: { ...scope, id: { in: ids } }, orderBy: { id: "asc" } });
  if (employees.length !== ids.length) throw fail("Selection includes an archived, ineligible, unreviewed, or non-company employee.", "INVALID_COMPANY_EMPLOYEE", 400);
  const rows: any[] = [];
  for (const employee of employees) {
    if (await db.companyPayrollSource.count({ where: { workerId: employee.id, activePeriod: period } })) throw fail(`${employee.code} already has a salary run for ${period}.`, "MONTHLY_PAYROLL_ALREADY_COMPILED");
    if (await db.groupTimesheetWorker.count({ where: { worker_id: employee.id, group_timesheet: { status: { in: ["APPROVED", "PROCESSED"] }, period_start: { lt: end }, period_end: { gte: start } } } })) throw fail(`${employee.code} has approved historical manpower hours overlapping this month. Reconcile that source before a monthly run.`, "OVERLAPPING_PAYROLL_SOURCE");
    if (await db.leaveRequest.count({ where: { workerId: employee.id, status: "PENDING", startDate: { lt: end }, endDate: { gte: start } } })) throw fail(`${employee.code} has pending leave in this salary month. Review it first.`);
    const compensation = await companyCompensation(db, employee, start, end);
    const basicSalary = amount(compensation.basicSalary); if (!basicSalary) throw fail(`${employee.code} has no monthly basic salary.`);
    if (employee.hireDate && employee.hireDate >= end) throw fail(`${employee.code} joins after the selected month.`);
    const housing = amount(compensation.housing), transport = amount(compensation.transport), other = amount(employee.other_allowances);
    const adjustments = await db.payrollAdjustment.findMany({ where: { workerId: employee.id, status: "PENDING", effectiveDate: { lt: end } }, orderBy: { id: "asc" } });
    let additions = 0, penaltyDeduction = 0, leaveSalary = 0;
    for (const adj of adjustments) {
      const value = amount(adj.amount);
      if (["DEDUCTION", "PENALTY"].includes(adj.adjustmentType)) penaltyDeduction = roundHalala(penaltyDeduction + value);
      else if (adj.adjustmentType === "BONUS") additions = roundHalala(additions + value);
      else if (adj.adjustmentType === "LEAVE_ENCASHMENT") leaveSalary = roundHalala(leaveSalary + value);
      else throw fail(`${employee.code}: ${adj.adjustmentType} requires HR/accounting review. Paid leave salary is not automatically added on top of a full monthly salary.`, "ADJUSTMENT_POLICY_REVIEW_REQUIRED");
    }
    const allowances = roundHalala(housing + transport + other + additions);
    const gosi = await statutoryCalculation(db, employee, start, new Date(end.getTime()-1), basicSalary, housing);
    const eosb = calculateSaudiEosb({ employmentType: employee.employmentType, hireDate: employee.hireDate || employee.createdAt, monthlyWageBase: basicSalary + housing + transport + other, asOfDate: new Date(end.getTime() - 1) });
    const gross = roundHalala(basicSalary + allowances + leaveSalary);
    if (gosi.gosiEmployee + penaltyDeduction > gross) throw fail(`${employee.code}: deductions exceed earnings.`);
    const loans = await db.workerLoan.findMany({ where: { workerId: employee.id, status: "ACTIVE", remainingBalance: { gt: 0 }, issuedDate: { lt: end } }, orderBy: [{ issuedDate: "asc" }, { id: "asc" }] });
    const recoveries: any[] = []; let loanDeduction = 0;
    for (const loan of loans) {
      const installment = roundHalala(Math.min(amount(loan.monthlyInstallment), amount(loan.remainingBalance), Math.max(0, gross - gosi.gosiEmployee - penaltyDeduction - loanDeduction)));
      if (installment) recoveries.push({ loanId: loan.id, loanCode: loan.code, installment });
      loanDeduction = roundHalala(loanDeduction + installment);
    }
    const deductions = roundHalala(gosi.gosiEmployee + penaltyDeduction + loanDeduction);
    rows.push({ workerId: employee.id, code: employee.code, name: employee.full_name, basicSalary, allowances, leaveSalary, ...gosi, eosbAccrual: eosb.monthlyAccrualProvision, penaltyDeduction, loanDeduction, deductions, netSalary: roundHalala(gross - deductions), recoveries, adjustments: adjustments.map((a: any) => ({ id: a.id, type: a.adjustmentType, amount: a.amount, reason: a.reason, effectiveDate: a.effectiveDate })), compensationSource: compensation.source, warnings: [...compensation.warnings, ...(employee.hireDate && employee.hireDate > start ? ["JOINER_REVIEW: full monthly salary shown; enter and review any required proration adjustment before compiling."] : [])], inputSnapshot: { employeeUpdatedAt: employee.updatedAt, loans: loans.map((l: any) => ({ id: l.id, updatedAt: l.updatedAt, remainingBalance: l.remainingBalance, recoveredAmount: l.recoveredAmount })) } });
  }
  const payload = { period, employeeIds: ids, rows, totalAmount: roundHalala(rows.reduce((sum, r) => sum + r.netSalary, 0)) };
  const previewToken = crypto.createHmac("sha256", JWT_SECRET).update(JSON.stringify(payload)).digest("hex");
  return { ...payload, previewToken };
}
router.use("/company-monthly", (req, res, next) => {
  const user = (req as any).user;
  if (!user?.id) return res.status(401).json({ error: "Authentication required" });
  if (!hasPermission(user.role, "payroll", "view") || shouldMask(user.role, "payroll_salaries") || (!hasPermission(user.role, "payroll", "create") && !hasPermission(user.role, "payroll", "approve"))) return res.status(403).json({ error: "Company payroll administration permission required" });
  next();
});
const handleError = (res: express.Response, e: any) => sendRouteError(res, res.req, e, e?.httpStatus || (isUniqueConstraintViolation(e) ? 409 : 500), "Company payroll operation failed", () => ({ error: e.httpStatus ? e.message : isUniqueConstraintViolation(e) ? "This salary period was compiled concurrently; refresh the preview." : "Company payroll operation failed", code: e.code || "COMPANY_PAYROLL_ERROR" }));
router.get("/company-monthly/employees", async (req, res) => {
  try { const search=listSearch(req); res.json(await pagedList(req,res,prisma.worker,{ where: {...scope,...(search?{OR:[{code:{contains:search}},{full_name:{contains:search}}]}:{})}, select: { id: true, code: true, full_name: true, base_salary: true, hireDate: true } },"code",true)); } catch (e) { handleError(res, e); }
});
router.post("/company-monthly/preview", async (req, res) => {
  try { res.json(await withSerializableTransaction(tx => preview(tx, req.body?.period, req.body?.employeeIds))); } catch (e) { handleError(res, e); }
});
router.post("/company-monthly", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "payroll", "create")) return res.status(403).json({ error: "Payroll creation permission required" });
  try {
    const reviewNote = typeof req.body?.reviewNote === "string" ? req.body.reviewNote.trim() : "";
    if (!reviewNote || req.body?.acknowledgeReview !== true) throw fail("Confirm HR has reviewed full-month salaries, joiners, absences and adjustments; supply a review note.", "SALARY_REVIEW_REQUIRED", 400);
    const batch = await withSerializableTransaction(async tx => {
      const result = await preview(tx, req.body?.period, req.body?.employeeIds);
      if (typeof req.body?.previewToken !== "string" || result.previewToken !== req.body.previewToken) throw fail("Salary inputs changed or preview is missing. Review a fresh preview before compiling.", "SALARY_PREVIEW_STALE");
      const created = await tx.payrollBatch.create({ data: { code: await generateCode("CompanyPayrollBatch", "payroll", undefined, tx), name: `Company salaries ${result.period}`, status: "DRAFT", createdBy: formatAuditUser(actor), totalAmount: result.totalAmount, totalGosiEmployee: roundHalala(result.rows.reduce((s,r) => s+r.gosiEmployee,0)), totalGosiEmployer: roundHalala(result.rows.reduce((s,r) => s+r.gosiEmployer,0)), totalEosbAccrual: roundHalala(result.rows.reduce((s,r) => s+r.eosbAccrual,0)) } });
      for (const row of result.rows) {
        await recordStatutoryClaim(tx, created.id, row.claim);
        await tx.companyPayrollSource.create({ data: { payrollBatchId: created.id, workerId: row.workerId, period: result.period, activePeriod: result.period, reviewNote, snapshot: JSON.stringify(row) } });
        await tx.payslip.create({ data: { code: await generateCode("CompanyPayslip", "payroll", undefined, tx), batchId: created.id, workerId: row.workerId, employmentType: "EMPLOYEE", regularHours: 0, overtimeHours: 0, basicSalary: row.basicSalary, overtimeSalary: 0, allowances: row.allowances, leaveSalary: row.leaveSalary, gosiBase: row.gosiBase, gosiEmployee: row.gosiEmployee, gosiEmployer: row.gosiEmployer, eosbAccrual: row.eosbAccrual, penaltyDeduction: row.penaltyDeduction, loanDeduction: row.loanDeduction, deductions: row.deductions, netSalary: row.netSalary, status: "PENDING", statutorySnapshot: JSON.stringify(row.policySnapshot) } });
        for (const recovery of row.recoveries) {
          const loan = await tx.workerLoan.findUniqueOrThrow({ where: { id: recovery.loanId } });
          const remaining = roundHalala(loan.remainingBalance - recovery.installment);
          await tx.workerLoan.update({ where: { id: loan.id }, data: { remainingBalance: remaining, recoveredAmount: roundHalala(loan.recoveredAmount + recovery.installment), status: remaining > 0 ? "ACTIVE" : "RECOVERED" } });
        }
        const ids = row.adjustments.map((a: any) => a.id);
        const claimed = await tx.payrollAdjustment.updateMany({ where: { id: { in: ids }, status: "PENDING", payrollBatchId: null }, data: { status: "APPLIED", payrollBatchId: created.id } });
        if (claimed.count !== ids.length) throw fail("An adjustment was consumed concurrently. Refresh salary preview.");
      }
      await logAudit("CREATE", "PayrollBatch", created.id, `Company monthly salary ${result.period}; ${result.rows.length} employees; HR review: ${reviewNote}`, actor, tx);
      return created;
    });
    res.status(201).json(batch);
  } catch (e) { handleError(res, e); }
});
export default router;
