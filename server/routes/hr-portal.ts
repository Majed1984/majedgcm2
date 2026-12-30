import { sendRouteError, sendServerError } from "../lib/http-runtime";
import { sickPay } from "../services/payroll-calendar";
import { getSystemSettings } from "../utils";
import { pagedList, listSearch } from "../lib/paged-list";
import { payrollPoliciesRouter } from "./payroll-policies";
import { statutoryCalculation, statutoryForecast } from "../services/payroll-policy";
import express from "express";
import bcrypt from "bcryptjs";
import {
  prisma,
  generateCode,
  hasPermission,
  shouldMask,
  maskEntity,
  logAudit,
  roundHalala,
  withSerializableTransaction,
  ROLES,
  revokeUserSession,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders,
} from "../utils";
import { normalizeRole } from "../../src/lib/erp-engines";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { postJournalEntry } from "../services/journal-posting";
import { postingBank } from "../services/posting-bank";
import { validSaudiIban } from "../services/payroll-identity";
import { accountingPeriod } from "../lib/accounting-date";
import {
  calculateSaudiGosi,
  calculateSaudiEosb,
  calculateLeaveSalary,
  isSaudiWorker,
} from "../services/saudi-payroll-engine";
import { dispatchMultiChannelNotification } from "../services/notification-delivery.service";
import {
  assertNormalizedEmailAvailableInTx,
  findEmailIdentityConflicts,
  validateCanonicalEmail,
} from "../lib/email-identity";

const router = express.Router();

// Fail closed even when this router is mounted without the global API guard.
router.use((req, res, next) => {
  if (!(req as any).user?.id) return res.status(401).json({ error: "Authentication required" });
  next();
});

router.use(payrollPoliciesRouter);

const COMPANY_EMPLOYEE = "COMPANY_EMPLOYEE";
const MANPOWER_WORKER = "MANPOWER_WORKER";
const companyScope = { personnelDomain: COMPANY_EMPLOYEE };
const activeCompanyScope = { ...companyScope, status: { not: "ARCHIVED" } };

function hrError(message: string, httpStatus = 400) {
  return Object.assign(new Error(message), { httpStatus });
}
async function companyEmployee(db: any, id: string, include?: any) {
  const employee = await db.worker.findFirst({ where: { id, ...companyScope }, ...(include ? { include } : {}) });
  if (!employee) throw hrError("Company employee not found. Review unclassified personnel before HR actions.", 404);
  if (employee.status === "ARCHIVED") throw hrError("Employee is archived; new HR actions are disabled.", 409);
  return employee;
}
function employeeInput(body: any, creating: boolean) {
  const data: any = {};
  for (const key of ["first_name", "last_name", "nationality", "passport_number", "iqama_number", "gender", "trade", "job_title", "phone", "emergency_contact_name", "emergency_contact_phone", "bank_name", "iban", "notes"]) {
    if (body[key] !== undefined) data[key] = body[key] === null ? null : String(body[key]).trim();
  }
  if (creating && (!data.first_name || !data.last_name)) throw hrError("First and last name are required.");
  for (const key of ["first_name", "last_name"]) if (key in data && !data[key]) throw hrError("First and last name cannot be empty.");
  if (data.iban !== undefined && data.iban !== null) {
    const normalizedIban = String(data.iban).toUpperCase().replace(/\s+/g, "");
    if (normalizedIban === "") {
      data.iban = null;
    } else {
      if (!validSaudiIban(normalizedIban)) {
        throw hrError("Invalid Saudi IBAN: must be 24 characters (SA + 22 digits) passing ISO 7064 mod-97 validation.", 400);
      }
      data.iban = normalizedIban;
    }
  }
  if (body.email !== undefined) {
    if (!body.email) data.email = null;
    else {
      const checked = validateCanonicalEmail(body.email);
      if (!checked.valid) throw hrError(checked.error || "Invalid email.");
      data.email = checked.normalizedEmail;
    }
  }
  for (const key of ["hireDate", "date_of_birth", "passport_expiry", "iqama_expiry"]) {
    if (body[key] !== undefined) {
      data[key] = body[key] ? new Date(body[key]) : null;
      if (data[key] && Number.isNaN(data[key].getTime())) throw hrError(`Invalid ${key}.`);
    }
  }
  for (const key of ["base_salary", "housing_allowance", "transportation_allowance", "other_allowances", "annualLeaveBalance"]) {
    if (body[key] !== undefined) {
      const value = Number(body[key]);
      if (!Number.isFinite(value) || value < 0) throw hrError(`${key} must be a finite non-negative number.`);
      data[key] = roundHalala(value);
    }
  }
  for (const key of ["isSaudiNational", "allowanceEligible", "payroll_eligibility"]) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== "boolean") throw hrError(`${key} must be a boolean.`);
      data[key] = body[key];
    }
  }
  // Domains and links can only change through their audited dedicated workflows.
  for (const key of ["personnelDomain", "userId", "status"]) {
    if (body[key] !== undefined) throw hrError(`${key} cannot be set through employee profile editing.`);
  }
  return data;
}

// 5d: Explicit allow-list DTO projection for GET/PATCH /hr/employees with payroll_salaries clearance
function toEmployeeDto(emp: any, canViewSalaries: boolean) {
  if (!emp) return emp;
  const base: Record<string, any> = {
    id: emp.id,
    code: emp.code,
    first_name: emp.first_name,
    last_name: emp.last_name,
    full_name: emp.full_name,
    email: emp.email,
    phone: emp.phone,
    nationality: emp.nationality,
    isSaudiNational: emp.isSaudiNational,
    iqama_number: emp.iqama_number,
    iqama_expiry: emp.iqama_expiry,
    department: emp.department,
    jobTitle: emp.job_title,
    job_title: emp.job_title,
    billing_eligibility: emp.billing_eligibility,
    trade: emp.trade,
    employmentType: emp.employmentType,
    personnelDomain: emp.personnelDomain,
    joinDate: emp.joinDate,
    status: emp.status,
    gosiCohort: emp.gosiCohort,
    gosiReviewReference: emp.gosiReviewReference,
    createdAt: emp.createdAt,
    updatedAt: emp.updatedAt,
  };
  if (canViewSalaries) {
    base.base_salary = emp.base_salary;
    base.housing_allowance = emp.housing_allowance;
    base.transportation_allowance = emp.transportation_allowance;
    base.other_allowances = emp.other_allowances;
    base.allowanceEligible = emp.allowanceEligible;
    base.iban = emp.iban;
    base.bank_name = emp.bank_name;
    base.pendingIban = emp.pendingIban;
    base.pendingIbanRequestedById = emp.pendingIbanRequestedById;
    base.pendingIbanBankName = emp.pendingIbanBankName;
    base.gosiRegisteredWage = emp.gosiRegisteredWage;
  }
  return base;
}

router.get("/employees", async (req, res) => {
  const role = (req as any).user.role as string;
  if (!hasPermission(role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  try {
    const canViewSalaries = !shouldMask(role, "payroll_salaries");
    const search = listSearch(req);
    const paged: any = await pagedList(req, res, prisma.worker, { where: { ...companyScope, ...(search ? { OR: [{ code: { contains: search } }, { full_name: { contains: search } }, { email: { contains: search } }] } : {}) } }, "code", true);
    if (Array.isArray(paged)) {
      return res.json(paged.map((employee: any) => toEmployeeDto(employee, canViewSalaries)));
    }
    if (paged && Array.isArray(paged.items)) {
      return res.json({ ...paged, items: paged.items.map((employee: any) => toEmployeeDto(employee, canViewSalaries)) });
    }
    res.json(paged);
  } catch (err) { sendServerError(res, req, err, "Failed to list company employees"); }
});
router.post("/employees", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  try {
    const input = employeeInput(req.body, true);
    const employee = await withSerializableTransaction(async (tx) => {
      const created = await tx.worker.create({ data: {
        ...input, code: await generateCode("CompanyEmployee", "hr", undefined, tx),
        full_name: `${input.first_name} ${input.last_name}`,
        personnelDomain: COMPANY_EMPLOYEE, employmentType: "EMPLOYEE", status: "ACTIVE",
        billing_eligibility: false, hourly_rate: 0, overtime_rate: 0,
      } });
      await logAudit("CREATE", "Worker", created.id, `Registered company employee ${created.code}`, actor, tx);
      return created;
    });
    res.status(201).json(toEmployeeDto(employee, !shouldMask(actor.role, "payroll_salaries")));
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Failed to register employee", () => ({ error: e.message || "Failed to register employee" })); }
});
router.patch("/employees/:id", async (req, res) => {
  const actor = (req as any).user;
  const role = actor.role as string;
  if (!hasPermission(role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  try {
    const input = employeeInput(req.body, false);
    const canViewSalaries = !shouldMask(role, "payroll_salaries");
    const salaryKeys = ["base_salary", "housing_allowance", "transportation_allowance", "other_allowances", "iban", "bank_name", "gosiRegisteredWage"];
    if (!canViewSalaries && salaryKeys.some((k) => input[k] !== undefined)) {
      return res.status(403).json({
        error: "Payroll salary clearance is required to edit compensation or bank IBAN fields.",
        code: "PAYROLL_SALARY_CLEARANCE_REQUIRED",
      });
    }
    const updated = await withSerializableTransaction(async (tx) => {
      const employee = await companyEmployee(tx, req.params.id);
      const updatePayload: Record<string, any> = {
        ...input,
        full_name: `${input.first_name ?? employee.first_name} ${input.last_name ?? employee.last_name}`,
      };
      const fieldDiffs: string[] = [];
      let ibanApprovalPending = false;

      const currentIban = employee.iban ? String(employee.iban).toUpperCase().replace(/\s+/g, "") : null;
      if ((input.iban !== undefined && input.iban !== currentIban) ||
          (input.bank_name !== undefined && input.bank_name !== employee.bank_name)) {
        if (!actor?.id) throw Object.assign(new Error("Requester required"), { httpStatus: 403 });
        if (input.iban === undefined) input.iban = currentIban;
        delete updatePayload.bank_name;
        // Require independent second approver before modifying live IBAN
        delete updatePayload.iban;
        updatePayload.pendingIban = input.iban;
        updatePayload.pendingIbanBankName = input.bank_name !== undefined ? input.bank_name : employee.bank_name;
        updatePayload.pendingIbanRequestedById = actor.id;
        updatePayload.pendingIbanRequestedAt = new Date();
        ibanApprovalPending = true;
        fieldDiffs.push(`iban: "${currentIban ?? ""}" -> pending "${input.iban ?? ""}"`);
      }

      const sensitiveFields: Array<{ key: string; numeric?: boolean }> = [
        { key: "iqama_number" },
        { key: "base_salary", numeric: true },
        { key: "housing_allowance", numeric: true },
        { key: "transportation_allowance", numeric: true },
        { key: "other_allowances", numeric: true },
      ];
      for (const { key, numeric } of sensitiveFields) {
        if (input[key] !== undefined) {
          const beforeVal = numeric ? Number(employee[key] ?? 0) : (employee[key] ?? "");
          const afterVal = numeric ? Number(input[key] ?? 0) : (input[key] ?? "");
          if (beforeVal !== afterVal) {
            fieldDiffs.push(`${key}: "${beforeVal}" -> "${afterVal}"`);
          }
        }
      }

      const changed = await tx.worker.update({ where: { id: employee.id }, data: updatePayload });
      const auditSummary = fieldDiffs.length > 0
        ? `Updated company employee ${employee.code}; changes: ${fieldDiffs.join(", ")}`
        : `Updated company employee ${employee.code}`;
      await logAudit("UPDATE", "Worker", employee.id, auditSummary, actor, tx);
      return ibanApprovalPending ? { ...changed, ibanApprovalPending: true } : changed;
    });
    res.json({ ...toEmployeeDto(updated, !shouldMask(actor.role, "payroll_salaries")), ibanApprovalPending: !!(updated as any).ibanApprovalPending });
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Failed to update employee", () => ({ error: e.message || "Failed to update employee" })); }
});

router.post(["/employees/:id/iban-approval", "/workers/:id/iban-approval"], async (req, res) => {
  const manpower = req.path.startsWith("/workers/");
  const actor = (req as any).user;
  const role = actor?.role as string;
  if (
    !hasPermission(role, "hr", "manage") &&
    !hasPermission(role, "payroll", "approve") &&
    !hasPermission(role, "finance", "approve")
  ) {
    return res.status(403).json({ error: "Access denied: HR manage, payroll approve, or finance approve permission required." });
  }
  const decision = String(req.body?.decision || "").trim().toUpperCase();
  if (decision !== "APPROVED" && decision !== "REJECTED") {
    return res.status(400).json({ error: "decision must be APPROVED or REJECTED." });
  }
  const reason = req.body?.reason ? String(req.body.reason).trim() : "";
  try {
    const result = await withSerializableTransaction(async (tx) => {
      const employee = manpower
        ? await tx.worker.findFirst({ where: { id: req.params.id, personnelDomain: MANPOWER_WORKER } })
        : await companyEmployee(tx, req.params.id);
      if (!employee) throw Object.assign(new Error("Worker not found"), { httpStatus: 404 });
      if (!employee.pendingIbanRequestedById) {
        throw Object.assign(new Error("No pending IBAN change found for this employee."), { httpStatus: 409, code: "NO_PENDING_IBAN_CHANGE" });
      }
      if (!actor?.id || employee.pendingIbanRequestedById === actor.id) {
        throw Object.assign(
          new Error("Segregation of Duties violation: a different authorized approver must review IBAN changes."),
          { httpStatus: 403, code: "IBAN_SELF_APPROVAL_DENIED" }
        );
      }
      const beforeIban = employee.iban ?? "";
      const targetIban = employee.pendingIban ?? null;
      if (decision === "APPROVED") {
        if (targetIban && !validSaudiIban(targetIban)) {
          throw hrError("Pending IBAN failed ISO 7064 mod-97 validation.", 400);
        }
        const updated = await tx.worker.update({
          where: { id: employee.id },
          data: {
            iban: targetIban,
            ...(employee.pendingIbanBankName !== undefined && employee.pendingIbanBankName !== null
              ? { bank_name: employee.pendingIbanBankName }
              : {}),
            pendingIban: null,
            pendingIbanBankName: null,
            pendingIbanRequestedById: null,
            pendingIbanRequestedAt: null,
          },
        });
        await logAudit(
          "APPROVE",
          "Worker",
          employee.id,
          `Approved IBAN change for ${employee.code}; iban: "${beforeIban}" -> "${targetIban ?? ""}"${reason ? `; reason: ${reason}` : ""}`,
          actor,
          tx
        );
        return updated;
      } else {
        const updated = await tx.worker.update({
          where: { id: employee.id },
          data: {
            pendingIban: null,
            pendingIbanBankName: null,
            pendingIbanRequestedById: null,
            pendingIbanRequestedAt: null,
          },
        });
        await logAudit(
          "REJECT",
          "Worker",
          employee.id,
          `Rejected IBAN change for ${employee.code}; iban remained "${beforeIban}" (rejected "${targetIban ?? ""}")${reason ? `; reason: ${reason}` : ""}`,
          actor,
          tx
        );
        return updated;
      }
    });
    res.json(toEmployeeDto(result, !shouldMask(actor.role, "payroll_salaries")));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to review IBAN change", () => ({ error: e.httpStatus ? e.message : "Failed to review IBAN change", ...(e.code ? { code: e.code } : {}) }));
  }
});
router.delete("/employees/:id", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  try {
    const result = await withSerializableTransaction(async (tx) => {
      const employee = await companyEmployee(tx, req.params.id);
      const activeAssignments = await tx.workerAssignment.count({ where: { worker_id: employee.id, status: { notIn: ["COMPLETED", "CANCELLED", "RELEASED", "DEMOBILIZED", "REPLACED", "TRANSFERRED"] } } });
      const activeMemberships = await tx.deploymentGroupWorker.count({ where: { worker_id: employee.id, status: { notIn: ["RELEASED", "REMOVED", "COMPLETED", "CANCELLED", "REPLACED", "TRANSFERRED"] } } });
      if (activeAssignments || activeMemberships) throw hrError("Release active assignments/deployments before archiving this employee.", 409);
      let account = null;
      if (employee.userId) {
        account = await tx.user.findUnique({ where: { id: employee.userId } });
        if (account && !["Viewer", "Supervisor"].includes(account.role)) throw hrError("Unlink the privileged user account in Administration before archiving.", 409);
        if (account) await tx.user.update({ where: { id: account.id }, data: { isActive: false } });
      }
      const archived = await tx.worker.update({ where: { id: employee.id }, data: { status: "ARCHIVED", payroll_eligibility: false, billing_eligibility: false, userId: null } });
      await logAudit("UPDATE", "Worker", employee.id, `Archived company employee ${employee.code}; historical payroll and financial records retained`, actor, tx);
      return { employee: archived, account };
    });
    if (result.account) revokeUserSession(result.account.id, result.account.email);
    res.json({ archived: true, employee: result.employee });
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Failed to archive employee", () => ({ error: e.message || "Failed to archive employee" })); }
});
router.get("/personnel-review", async (req, res) => {
  if (!hasPermission((req as any).user.role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  try {
    const search=listSearch(req);
    res.json(await pagedList(req,res,prisma.worker,{ where: { personnelDomain:null, ...(search ? { OR:[{code:{contains:search}},{full_name:{contains:search}},{email:{contains:search}}] } : {}) } },"code",true));
  } catch (err) { sendServerError(res, req, err, "Failed to load personnel classification review"); }
});
router.post("/personnel-review/:id/classify", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  const domain = req.body?.personnelDomain;
  const reason = String(req.body?.reason || "").trim();
  if (!reason) return res.status(400).json({ error: "A classification review reason is required." });
  if (![COMPANY_EMPLOYEE, MANPOWER_WORKER].includes(domain)) return res.status(400).json({ error: "Choose COMPANY_EMPLOYEE or MANPOWER_WORKER explicitly." });
  try {
    const reviewed = await withSerializableTransaction(async (tx) => {
      const worker = await tx.worker.findUnique({ where: { id: req.params.id } });
      if (!worker) throw hrError("Personnel record not found.", 404);
      if (worker.personnelDomain !== null) throw hrError("Personnel has already been classified; reassignment is not allowed here.", 409);
      if (domain === COMPANY_EMPLOYEE) {
        const assignments = await tx.workerAssignment.count({ where: { worker_id: worker.id, status: { notIn: ["COMPLETED", "CANCELLED", "RELEASED", "DEMOBILIZED", "REPLACED", "TRANSFERRED"] } } });
        const memberships = await tx.deploymentGroupWorker.count({ where: { worker_id: worker.id, status: { notIn: ["RELEASED", "REMOVED", "COMPLETED", "CANCELLED", "REPLACED", "TRANSFERRED"] } } });
        if (assignments || memberships) throw hrError("Release active manpower operations before classifying as a company employee.", 409);
      } else {
        const [contracts, leaves, loans, adjustments] = await Promise.all([
          tx.employeeContract.count({ where: { workerId: worker.id, status: "ACTIVE" } }),
          tx.leaveRequest.count({ where: { workerId: worker.id, status: "PENDING" } }),
          tx.workerLoan.count({ where: { workerId: worker.id, status: { in: ["ACTIVE", "PAUSED"] } } }),
          tx.payrollAdjustment.count({ where: { workerId: worker.id, status: "PENDING" } }),
        ]);
        if (worker.userId || contracts || leaves || loans || adjustments) throw hrError("Resolve active company HR obligations and portal links before manpower classification.", 409);
      }
      const changed = await tx.worker.updateMany({ where: { id: worker.id, personnelDomain: null }, data: { personnelDomain: domain } });
      if (changed.count !== 1) throw hrError("Personnel was classified concurrently; reload the review.", 409);
      await logAudit("UPDATE", "Worker", worker.id, `HR reviewed personnel classification: UNCLASSIFIED -> ${domain}; reason: ${reason}; historical records retained`, actor, tx);
      return tx.worker.findUnique({ where: { id: worker.id } });
    });
    res.json(reviewed);
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Failed to classify personnel", () => ({ error: e.message || "Failed to classify personnel" })); }
});

router.get("/workers", async (req, res) => {
  const role = (req as any).user.role;
  if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "hr", "statutory")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    res.json(await pagedList(req,res,prisma.worker,{
      where: { ...activeCompanyScope, ...(listSearch(req) ? { OR:[{code:{contains:listSearch(req)}},{full_name:{contains:listSearch(req)}}] } : {}) },
      select: { id: true, code: true, full_name: true, employmentType: true, userId: true, annualLeaveBalance: true },
      orderBy: { code: "asc" },
    },"code",true));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to list HR workers", () => ({ error: e.httpStatus ? e.message : "Failed to list HR workers" }));
  }
});

// ============================================================================
// 1. EMPLOYEE SELF-SERVICE PORTAL (PROFILE, IQAMA, CONTRACT, PAYSLIPS, LEAVES, EOSB)
// ============================================================================
router.get("/portal/me", async (req, res) => {
  try {
    const user = (req as any).user;
    if (!user?.id) {
      return res.status(401).json({ error: "Authentication required" });
    }

    // Ownership uses the explicitly provisioned identity link, never an email coincidence.
    let worker = await prisma.worker.findFirst({
      where: {
        userId: user.id, ...activeCompanyScope,
      },
      include: {
        hrContracts: { orderBy: { startDate: "desc" } },
        leaveRequests: { orderBy: { createdAt: "desc" }, take: 20 },
        loans: { orderBy: { createdAt: "desc" }, take: 20 },
        Payslip: {
          include: { batch: { select: { code: true, name: true, status: true, createdAt: true } } },
          orderBy: { createdAt: "desc" },
          take: 24,
        },
        payrollAdjustments: { orderBy: { createdAt: "desc" }, take: 20 },
      },
    });

    // If Admin/HR with unmasked payroll clearance inspects the portal with ?workerId=..., allow viewing that employee dossier
    const requestedWorkerId = req.query.workerId ? String(req.query.workerId) : null;
    const canInspectAnyWorker =
      hasPermission(user.role, "hr", "manage");

    let inspectingOtherWorker = false;
    if (requestedWorkerId) {
      const isOwnRequest = Boolean(worker && worker.id === requestedWorkerId);
      if (!isOwnRequest) {
        if (!canInspectAnyWorker) {
          return res.status(403).json({
            error: "Access denied: HR/Payroll salary clearance is required to inspect another employee's portal dossier.",
          });
        }
        inspectingOtherWorker = true;
        worker = await prisma.worker.findFirst({
          where: { id: requestedWorkerId, ...activeCompanyScope },
          include: {
            hrContracts: { orderBy: { startDate: "desc" } },
            leaveRequests: { orderBy: { createdAt: "desc" }, take: 20 },
            loans: { orderBy: { createdAt: "desc" }, take: 20 },
            Payslip: {
              include: { batch: { select: { code: true, name: true, status: true, createdAt: true } } },
              orderBy: { createdAt: "desc" },
              take: 24,
            },
            payrollAdjustments: { orderBy: { createdAt: "desc" }, take: 20 },
          },
        });
      }
    }

    if (!worker) {
      return res.json({
        linked: false,
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        message: "Your user account is not yet linked to an Employee HR record. Ask HR/Admin to link your Worker profile.",
      });
    }

    const monthlyWage = roundHalala(
      Number(worker.base_salary || 0) +
        Number(worker.housing_allowance || 0) +
        Number(worker.transportation_allowance || 0) +
        Number(worker.other_allowances || 0)
    );
    const effectiveMonthlyWage = monthlyWage > 0 ? monthlyWage : roundHalala(Number(worker.hourly_rate || 0) * 176);

    const gosi = await statutoryForecast(prisma, worker, new Date(), Number(worker.base_salary || 0) || roundHalala(Number(worker.hourly_rate || 0) * 176), Number(worker.housing_allowance || 0));

    const eosb = calculateSaudiEosb({
      employmentType: worker.employmentType,
      hireDate: worker.hireDate || worker.createdAt,
      monthlyWageBase: effectiveMonthlyWage,
    });

    const iqamaDaysRemaining = worker.iqama_expiry
      ? Math.ceil((new Date(worker.iqama_expiry).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      : null;

    const dossierPayload = {
      linked: true,
      worker,
      iqamaDaysRemaining,
      gosi,
      eosb,
    };
    res.json(inspectingOtherWorker ? maskEntity(dossierPayload, user.role) : dossierPayload);
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to load Employee Portal dossier", () => ({ error: "Failed to load Employee Portal dossier", message: e.message }));
  }
});

// Provision / Link Employee Portal User Account (resolves email conflict & dispatches activation notification)
router.post("/portal/provision-account", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied: Admin or HR/Payroll permission required." });
    }

    const { workerId, email, password, portalRole } = req.body;
    if (!workerId || !email) {
      return res.status(400).json({ error: "workerId and email are required." });
    }

    // Strict role validation & privilege-escalation guard
    const rawPortalRole = String(portalRole || "Viewer").trim();
    const canonicalPortalRole = normalizeRole(rawPortalRole);
    const isExactCanonicalRole = (ROLES as readonly string[]).includes(rawPortalRole) || rawPortalRole === canonicalPortalRole;
    if (!isExactCanonicalRole || !(ROLES as readonly string[]).includes(canonicalPortalRole)) {
      return res.status(400).json({
        error: `Invalid portalRole '${rawPortalRole}'. Allowed employee portal roles: Viewer, Supervisor.`,
      });
    }
    const SAFE_EMPLOYEE_PORTAL_ROLES = new Set(["Viewer", "Supervisor"]);
    if (!SAFE_EMPLOYEE_PORTAL_ROLES.has(canonicalPortalRole)) {
      return res.status(403).json({
        error: `Privilege escalation blocked: HR/Payroll may only provision Viewer or Supervisor portal accounts (requested '${canonicalPortalRole}').`,
      });
    }

    const emailCheck = validateCanonicalEmail(String(email));
    if (!emailCheck.valid) {
      return res.status(400).json({ error: emailCheck.error || "Invalid email address." });
    }

    const rawPassword = String(password || "");
    if (rawPassword.length < 8) {
      return res.status(400).json({ error: "Initial password must be at least 8 characters." });
    }
    const passwordHash = await bcrypt.hash(rawPassword, 10);

    const provisioned = await withSerializableTransaction(async (tx) => {
      const worker = await companyEmployee(tx, String(workerId));
      if (!worker) {
        const err: any = new Error("Worker record not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (worker.userId) {
        const err: any = new Error(`Worker ${worker.code} already has a linked portal account.`);
        err.httpStatus = 409;
        throw err;
      }

      await assertNormalizedEmailAvailableInTx(tx, emailCheck.normalizedEmail);

      const createdUser = await tx.user.create({
        data: {
          email: emailCheck.normalizedEmail,
          name: worker.full_name,
          role: canonicalPortalRole,
          passwordHash,
          isActive: true,
        },
        select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
      });

      const updatedWorker = await tx.worker.update({
        where: { id: worker.id },
        data: { userId: createdUser.id, email: emailCheck.normalizedEmail },
      });

      await logAudit("CREATE", "User", createdUser.id, `Provisioned Employee Portal account ${createdUser.email} linked to Worker ${worker.code}`, actor || role, tx);
      return { user: createdUser, worker: updatedWorker };
    });

    const notificationResult = await dispatchMultiChannelNotification({
      role: provisioned.user.role,
      userId: provisioned.user.id,
      email: provisioned.user.email,
      phone: provisioned.worker.phone,
      title: "GCM Smart ERP — Employee Portal Account Activated",
      message: `Hello ${provisioned.user.name}, your Employee Self-Service Portal login (${provisioned.user.email}) is now active.`,
      entity: "Worker",
      entityId: provisioned.worker.id,
    });

    res.status(201).json({
      ...provisioned,
      notification: notificationResult,
    });
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus || e?.statusCode, "Failed to provision employee portal account", () => ({ error: e.message || "Failed to provision employee portal account" }));
  }
});

router.post("/portal/revoke-account", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "hr", "manage")) return res.status(403).json({ error: "Access denied" });
  if (!req.body?.workerId) return res.status(400).json({ error: "workerId is required." });
  try {
    const revoked = await withSerializableTransaction(async (tx) => {
      const worker = await companyEmployee(tx, String(req.body.workerId));
      if (!worker) throw Object.assign(new Error("Worker not found."), { httpStatus: 404 });
      if (!worker.userId) throw Object.assign(new Error("Worker has no linked portal account."), { httpStatus: 409 });
      const account = await tx.user.findUnique({ where: { id: worker.userId } });
      if (!account || !["Viewer", "Supervisor"].includes(account.role)) {
        throw Object.assign(new Error("Only employee portal accounts can be revoked here. Manage privileged accounts in Administration."), { httpStatus: 403 });
      }
      await tx.user.update({ where: { id: account.id }, data: { isActive: false } });
      await tx.worker.update({ where: { id: worker.id }, data: { userId: null } });
      await logAudit("UPDATE", "User", account.id, `Revoked Employee Portal account linked to Worker ${worker.code}`, actor, tx);
      return { id: account.id, email: account.email };
    });
    revokeUserSession(revoked.id, revoked.email);
    res.json({ revoked: true });
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to revoke portal account", () => ({ error: e.message || "Failed to revoke portal account" }));
  }
});

router.get("/email-conflicts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const report = await findEmailIdentityConflicts(prisma);
    res.json({
      count: report.totalConflictGroups,
      totalAffectedUsers: report.totalAffectedUsers,
      conflicts: report.conflicts,
    });
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to check email identity conflicts", () => ({ error: "Failed to check email identity conflicts", message: e.message }));
  }
});

// ============================================================================
// 2. LEAVE REQUESTS & VACATION SALARY WORKFLOW
// ============================================================================
router.get("/leaves", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    const isHrOrAdmin = hasPermission(role, "hr", "manage");

    const where: any = { worker: companyScope };
    if (!isHrOrAdmin) {
      const ownWorker = await prisma.worker.findFirst({ where: { userId: user.id, ...activeCompanyScope } });
      if (!ownWorker) return res.json([]);
      where.workerId = ownWorker.id;
    }

    const leaves = await pagedList(req,res,prisma.leaveRequest,{
      where,
      include: { worker: { select: { id: true, code: true, full_name: true, trade: true, annualLeaveBalance: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(leaves, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to list leave requests", () => ({ error: "Failed to list leave requests", message: e.message }));
  }
});

router.post("/leaves", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    const { workerId, leaveType, startDate, endDate, reason } = req.body;

    let resolvedWorkerId = workerId ? String(workerId) : null;
    if (!resolvedWorkerId) {
      const ownWorker = await prisma.worker.findFirst({ where: { userId: user.id, ...activeCompanyScope } });
      resolvedWorkerId = ownWorker?.id || null;
    }
    if (!resolvedWorkerId || !startDate || !endDate) {
      return res.status(400).json({ error: "workerId (or linked portal worker), startDate, and endDate are required." });
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
      return res.status(400).json({ error: "Invalid leave date range (endDate must be on or after startDate)." });
    }
    // Leave is recorded as inclusive UTC calendar days, not fractional shifts.
    start.setUTCHours(0, 0, 0, 0);
    end.setUTCHours(0, 0, 0, 0);
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1);
    const type = String(leaveType || "ANNUAL").trim().toUpperCase();
    if (!["ANNUAL", "SICK", "EMERGENCY", "UNPAID"].includes(type)) {
      return res.status(400).json({ error: "Invalid leaveType. Allowed: ANNUAL, SICK, EMERGENCY, UNPAID." });
    }

    const worker = await companyEmployee(prisma, resolvedWorkerId);
    if (!worker) return res.status(404).json({ error: "Worker not found." });

    // Prevent IDOR: non-HR/Admin callers may only submit leave requests for their own linked worker profile
    const isSelfWorker = Boolean(
      worker.userId && worker.userId === user?.id
    );
    const canSubmitForOthers =
      hasPermission(role, "hr", "manage");
    if (!isSelfWorker && !canSubmitForOthers) {
      return res.status(403).json({
        error: "Access denied: you may only submit leave requests for your own employee profile.",
      });
    }

    const monthlyTotal = roundHalala(
      Number(worker.base_salary || 0) +
        Number(worker.housing_allowance || 0) +
        Number(worker.transportation_allowance || 0) +
        Number(worker.other_allowances || 0)
    ) || roundHalala(Number(worker.hourly_rate || 0) * 176);

    const estimate = calculateLeaveSalary(monthlyTotal, days, type);
    const leave = await withSerializableTransaction(async (tx) => {
      // Serialize all leave mutations for this employee, including unpaid leave.
      const locked = await tx.worker.updateMany({ where: { id: worker.id, ...activeCompanyScope }, data: { updatedAt: new Date() } });
      if (!locked.count) throw Object.assign(new Error('Active company employee not found.'), { httpStatus: 404 });
      const overlap = await tx.leaveRequest.findFirst({ where: {
        workerId: worker.id, status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: new Date(end.getTime() + 86400000 - 1) }, endDate: { gte: start },
      }, select: { id: true } });
      if (overlap) throw Object.assign(new Error('Leave dates overlap an existing pending or approved request.'), { httpStatus: 409 });
      const plan = type === "SICK" ? await sickPay(tx, worker.id, start, days, monthlyTotal, await getSystemSettings(tx), false) : null;
      const paidSalary = plan?.paid ?? estimate;
      const created = await tx.leaveRequest.create({
        data: {
          code: await generateCode('LeaveRequest', 'hr', undefined, tx), workerId: worker.id,
          leaveType: type, startDate: start, endDate: end, days, paidSalary,
          reason: reason ? String(reason).trim() : null, status: 'PENDING',
        },
        include: { worker: { select: { code: true, full_name: true, annualLeaveBalance: true } } },
      });
      await logAudit('CREATE', 'LeaveRequest', created.id, `Submitted ${type} leave request ${created.code} for ${worker.full_name} (${days} days, est. salary SAR ${paidSalary.toFixed(2)})`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(leave, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to submit leave request", () => ({ error: e.httpStatus && e.httpStatus < 500 ? e.message : "Failed to submit leave request" }));
  }
});

router.put("/leaves/:id/review", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied: HR/Payroll or Admin approval required." });
    }

    const decision = String(req.body?.status || "").trim().toUpperCase();
    if (!["APPROVED", "REJECTED"].includes(decision)) {
      return res.status(400).json({ error: "Decision status must be APPROVED or REJECTED." });
    }

    const updated = await withSerializableTransaction(async (tx) => {
      const leave = await tx.leaveRequest.findFirst({ where: { id: req.params.id, worker: activeCompanyScope }, include: { worker: true } });
      if (!leave) {
        const err: any = new Error("Leave request not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (leave.status !== "PENDING") {
        const err: any = new Error(`Leave request ${leave.code} has already been ${leave.status}.`);
        err.httpStatus = 409;
        throw err;
      }
      if (leave.worker?.userId && user?.id && leave.worker.userId === user.id) {
        const err: any = new Error("Segregation of Duties violation: employees cannot review or approve their own leave request.");
        err.httpStatus = 403;
        err.code = "SOD_VIOLATION";
        throw err;
      }

      if (decision === 'APPROVED') {
        const locked = await tx.worker.updateMany({ where: { id: leave.workerId, ...activeCompanyScope }, data: { updatedAt: new Date() } });
        if (!locked.count) throw Object.assign(new Error('Active company employee not found.'), { httpStatus: 404 });
        const firstDay = new Date(leave.startDate); firstDay.setUTCHours(0, 0, 0, 0);
        const lastDay = new Date(leave.endDate); lastDay.setUTCHours(23, 59, 59, 999);
        const overlap = await tx.leaveRequest.findFirst({ where: {
          id: { not: leave.id }, workerId: leave.workerId, status: 'APPROVED',
          startDate: { lte: lastDay }, endDate: { gte: firstDay },
        }, select: { id: true } });
        if (overlap) throw Object.assign(new Error('Leave dates overlap an approved request. Reject or correct this request before approval.'), { httpStatus: 409 });
      }

      if (decision === "APPROVED" && leave.leaveType === "ANNUAL") {
        if (leave.worker.annualLeaveBalance < leave.days) {
          const err: any = new Error(`Insufficient annual leave balance (${leave.worker.annualLeaveBalance} days available, ${leave.days} days requested).`);
          err.httpStatus = 400;
          throw err;
        }
        await tx.worker.update({
          where: { id: leave.workerId },
          data: { annualLeaveBalance: roundHalala(leave.worker.annualLeaveBalance - leave.days) },
        });
      }

      const wage = Number(leave.worker.base_salary || 0) + Number(leave.worker.housing_allowance || 0)
        + Number(leave.worker.transportation_allowance || 0) + Number(leave.worker.other_allowances || 0);
      const plan = decision === "APPROVED" && leave.leaveType === "SICK"
        ? await sickPay(tx, leave.workerId, leave.startDate, leave.days, wage || Number(leave.worker.hourly_rate || 0)*176, await getSystemSettings(tx), true)
        : null;
      const resLeave = await tx.leaveRequest.update({
        where: { id: leave.id },
        data: {
          status: decision,
          ...(plan ? { paidSalary: plan.paid } : {}),
          reviewedBy: user?.name || user?.email || role,
          reviewedAt: new Date(),
          reviewNotes: req.body?.reviewNotes ? String(req.body.reviewNotes).trim() : null,
        },
        include: { worker: { select: { code: true, full_name: true, annualLeaveBalance: true } } },
      });

      let payrollAdjustmentCreated: any = null;
      const payrollAdjustmentsCreated: any[] = [];
      let attendanceSyncedDays = 0;

      if (decision === "APPROVED") {
        // Wave C4: Auto-create PayrollAdjustment for Unpaid Leave deduction or Paid Vacation Salary
        const workerBase = Number(leave.worker.base_salary || 0);
        const workerHourly = Number(leave.worker.hourly_rate || 0);
        const dailyWage = workerBase > 0 ? roundHalala(workerBase / 30) : roundHalala(workerHourly * 8);

        if (plan) {
          for (const item of plan.deductions) {
            payrollAdjustmentsCreated.push(await tx.payrollAdjustment.create({ data: {
              code: await generateCode("PayrollAdjustment", "hr", undefined, tx), workerId: leave.workerId,
              adjustmentType: "DEDUCTION", amount: item.amount, status: "PENDING", effectiveDate: item.date,
              reason: `Sick leave ${leave.code} for ${item.date.toISOString().slice(0,7)}`
            } }));
          }
          payrollAdjustmentCreated = payrollAdjustmentsCreated[0] ?? null;
        } else if (leave.leaveType === "UNPAID" && dailyWage > 0 && leave.days > 0) {
          // Allocate future/cross-month unpaid leave to its salary month, not approval day.
          let cursor = new Date(leave.startDate); cursor.setUTCHours(0, 0, 0, 0);
          const last = new Date(leave.endDate); last.setUTCHours(0, 0, 0, 0);
          while (cursor <= last) {
            const nextMonth = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
            const segmentEnd = new Date(Math.min(last.getTime(), nextMonth.getTime() - 86400000));
            const segmentDays = Math.round((segmentEnd.getTime() - cursor.getTime()) / 86400000) + 1;
            const adjustment = await tx.payrollAdjustment.create({ data: {
              code: await generateCode("PayrollAdjustment", "hr", undefined, tx), workerId: leave.workerId,
              adjustmentType: "DEDUCTION", amount: roundHalala(dailyWage * segmentDays),
              reason: `Approved Unpaid Leave (${leave.code}: ${segmentDays} days in ${cursor.toISOString().slice(0, 7)})`,
              status: "PENDING", effectiveDate: cursor,
            } });
            payrollAdjustmentsCreated.push(adjustment);
            cursor = nextMonth;
          }
          payrollAdjustmentCreated = payrollAdjustmentsCreated[0] || null;
        } else if (
          leave.leaveType === "ANNUAL" &&
          req.body?.encashLeaveSalary === true &&
          Number(leave.paidSalary || 0) > 0
        ) {
          // Only post extra LEAVE_SALARY payout when explicitly requested as advance/encashment (normal paid leave continues regular monthly salary without double-paying)
          const adjCode = await generateCode("PayrollAdjustment", "hr", undefined, tx);
          payrollAdjustmentCreated = await tx.payrollAdjustment.create({
            data: {
              code: adjCode,
              workerId: leave.workerId,
              adjustmentType: "LEAVE_SALARY",
              amount: roundHalala(Number(leave.paidSalary)),
              effectiveDate: leave.startDate,
              reason: `Approved Annual Vacation Encashment (${leave.code}: ${leave.days} day${leave.days > 1 ? "s" : ""})`,
              status: "PENDING",
            },
          });
        }

        // Wave C4: Auto-sync Attendance(ON_LEAVE) across active crew assignment dates (capped at 31 days)
        const activeAssign = await tx.workerAssignment.findFirst({
          where: {
            worker_id: leave.workerId,
            status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] },
            deployment_group_id: { not: null },
          },
          orderBy: { createdAt: "desc" },
        });

        if (activeAssign && activeAssign.deployment_group_id) {
          const start = new Date(leave.startDate);
          const end = new Date(leave.endDate);
          start.setUTCHours(0, 0, 0, 0);
          end.setUTCHours(0, 0, 0, 0);
          const maxDays = Math.min(31, Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1));

          for (let dIdx = 0; dIdx < maxDays; dIdx++) {
            const workDate = new Date(start.getTime() + dIdx * 86400000);
            const dayEnd = new Date(workDate.getTime() + 86399999);
            const existingAtt = await tx.attendance.findFirst({
              where: {
                worker_id: leave.workerId,
                deployment_group_id: activeAssign.deployment_group_id,
                work_date: { gte: workDate, lte: dayEnd },
              },
              select: { id: true },
            });
            if (!existingAtt) {
              const attCode = `ATT-LV-${Date.now().toString().slice(-5)}-${dIdx}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
              await tx.attendance.create({
                data: {
                  code: attCode,
                  manpower_requirement_id: activeAssign.manpower_requirement_id,
                  deployment_group_id: activeAssign.deployment_group_id,
                  worker_assignment_id: activeAssign.id,
                  worker_id: leave.workerId,
                  work_date: workDate,
                  attendance_status: "ON_LEAVE",
                  regular_hours: 0,
                  overtime_hours: 0,
                  absence_type: leave.leaveType,
                  supervisor_notes: `Auto-logged from approved Leave ${leave.code}`,
                  created_by: user?.email || role,
                },
              });
              attendanceSyncedDays += 1;
            }
          }
        }
      }

      await logAudit("UPDATE", "LeaveRequest", leave.id, `${decision} Leave Request ${leave.code} (${leave.days} days, SAR ${resLeave.paidSalary.toFixed(2)})${payrollAdjustmentCreated ? ` — PayrollAdj ${payrollAdjustmentCreated.code}` : ""}${attendanceSyncedDays > 0 ? ` — ${attendanceSyncedDays} ON_LEAVE attendance day(s)` : ""}`, user || role, tx);
      return { ...resLeave, payrollAdjustment: payrollAdjustmentCreated, payrollAdjustments: payrollAdjustmentsCreated.length ? payrollAdjustmentsCreated : payrollAdjustmentCreated ? [payrollAdjustmentCreated] : [], attendanceSyncedDays };
    });

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to review leave request", () => ({ error: e.httpStatus < 500 ? e.message : "Failed to review leave request", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 3. EMPLOYEE LOANS, ADVANCES & PAYROLL ADJUSTMENTS (PENALTIES / DEDUCTIONS / BONUSES)
// ============================================================================
router.get("/loans", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "statutory")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const loans = await pagedList(req,res,prisma.workerLoan,{
      where: { worker: companyScope },
      include: { worker: { select: { id: true, code: true, full_name: true, trade: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(loans, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to list worker loans", () => ({ error: "Failed to list worker loans", message: e.message }));
  }
});

router.post("/loans", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "hr", "statutory")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { workerId, loanType, principalAmount, monthlyInstallment, reason } = req.body;
    const principal = roundHalala(Number(principalAmount || 0));
    const installment = roundHalala(Number(monthlyInstallment || principal));
    if (!workerId || !Number.isFinite(principal) || !Number.isFinite(installment) || principal <= 0 || installment <= 0) {
      return res.status(400).json({ error: "workerId, positive principalAmount, and positive monthlyInstallment are required." });
    }

    const entryDate = req.body?.entryDate ? new Date(req.body.entryDate) : new Date();
    if (Number.isNaN(entryDate.getTime())) {
      return res.status(400).json({ error: "Invalid entryDate provided." });
    }

    const code = await generateCode("WorkerLoan", "hr");
    const jvCode = await AccountingAutomationService.generateJvCode("JV-LOAN");

    const result = await withSerializableTransaction(async (tx) => {
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const worker = await companyEmployee(tx, String(workerId));
      if (!worker) {
        const err: any = new Error("Worker not found.");
        err.httpStatus = 404;
        throw err;
      }

      const resolvedBankAccountId = req.body?.bankAccountId ? String(req.body.bankAccountId).trim() : null;
      let bank: any = null;
      if (resolvedBankAccountId) {
        const rawBank = await tx.bankAccount.findUnique({
          where: { id: resolvedBankAccountId },
          include: { glAccount: true },
        });
        if (!rawBank || !rawBank.isActive) {
          const err: any = new Error("Selected bank account does not exist or is inactive.");
          err.httpStatus = 400;
          err.code = "INVALID_BANK_ACCOUNT";
          throw err;
        }
        bank = rawBank.glAccountId ? await postingBank(tx, resolvedBankAccountId) : rawBank;
      }

      const loan = await tx.workerLoan.create({
        data: {
          code,
          workerId: worker.id,
          loanType: String(loanType || "ADVANCE").toUpperCase() === "LOAN" ? "LOAN" : "ADVANCE",
          principalAmount: principal,
          monthlyInstallment: Math.min(principal, installment),
          recoveredAmount: 0,
          remainingBalance: principal,
          status: "ACTIVE",
          reason: reason ? String(reason).trim() : null,
        },
        include: { worker: { select: { code: true, full_name: true } } },
      });

      // Post Loan/Advance Disbursement GL: Dr 1250 Employee Loans & Advances / Cr Bank GL (or 1010)
      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const loanAcc = await tx.account.findUnique({ where: { code: "1250" } });
      const cashAcc = bank?.glAccount ?? (await tx.account.findUnique({ where: { code: "1010" } }));
      if ((loanAcc && !loanAcc.isActive) || (cashAcc && !cashAcc.isActive)) {
        const err: any = new Error("INACTIVE_GL_ACCOUNT: Required loan disbursement GL account is inactive.");
        err.httpStatus = 409;
        err.code = "INACTIVE_GL_ACCOUNT";
        throw err;
      }
      let journalEntry = null;
      if (loanAcc && cashAcc) {
        journalEntry = await postJournalEntry(tx, {
          code: jvCode,
          entryDate,
          description: `Employee ${loan.loanType} ${loan.code} issued to ${worker.full_name}`,
          referenceType: "WORKER_LOAN",
          referenceId: loan.id,
          lines: [
            { accountId: loanAcc.id, debit: principal, credit: 0, description: `Debit Employee Loans Receivable (1250) for ${loan.code}` },
            { accountId: cashAcc.id, debit: 0, credit: principal, description: `Credit Cash & Bank (${cashAcc.code}) for ${loan.code}` },
          ],
          actor: user || role,
        });
      }

      if (bank) {
        await tx.bankAccount.update({
          where: { id: bank.id },
          data: { currentBalance: { decrement: principal } },
        });
      }

      await logAudit("CREATE", "WorkerLoan", loan.id, `Issued ${loan.loanType} ${loan.code} to ${worker.full_name} for SAR ${principal.toFixed(2)} (installment SAR ${loan.monthlyInstallment.toFixed(2)}/mo)`, user || role, tx);
      return { ...loan, journalEntry };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Failed to issue worker loan/advance", () => ({ error: e.message || "Failed to issue worker loan/advance", ...(e.code ? { code: e.code } : {}) }));
  }
});

// Wave C4: Pause, Resume, or Early-Settle an Employee Loan / Advance
router.put("/loans/:id", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "hr", "statutory")) {
      return res.status(403).json({ error: "Access denied: HR/Payroll or Finance permission required." });
    }

    const action = String(req.body?.action || req.body?.status || "").trim().toUpperCase();
    if (!["PAUSE", "PAUSED", "RESUME", "ACTIVE", "SETTLE", "RECOVERED"].includes(action)) {
      return res.status(400).json({ error: "action must be PAUSE, RESUME, or SETTLE." });
    }

    const updated = await withSerializableTransaction(async (tx) => {
      const loan = await tx.workerLoan.findFirst({ where: { id: req.params.id, worker: activeCompanyScope }, include: { worker: true } });
      if (!loan) {
        const err: any = new Error("Worker loan not found.");
        err.httpStatus = 404;
        throw err;
      }

      if (action === "PAUSE" || action === "PAUSED") {
        const resLoan = await tx.workerLoan.update({ where: { id: loan.id }, data: { status: "PAUSED" } });
        await logAudit("UPDATE", "WorkerLoan", loan.id, `Paused payroll recovery on loan ${loan.code}`, user || role, tx);
        return resLoan;
      }

      if (action === "RESUME" || action === "ACTIVE") {
        const resLoan = await tx.workerLoan.update({
          where: { id: loan.id },
          data: { status: loan.remainingBalance > 0 ? "ACTIVE" : "RECOVERED" },
        });
        await logAudit("UPDATE", "WorkerLoan", loan.id, `Resumed payroll recovery on loan ${loan.code}`, user || role, tx);
        return resLoan;
      }

      // Early Settlement: Dr Bank GL (or 1010) Cash / Cr 1250 Employee Loans for remaining balance
      const entryDate = req.body?.entryDate ? new Date(req.body.entryDate) : new Date();
      if (Number.isNaN(entryDate.getTime())) {
        const err: any = new Error("Invalid entryDate provided.");
        err.httpStatus = 400;
        throw err;
      }
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const resolvedBankAccountId = req.body?.bankAccountId ? String(req.body.bankAccountId).trim() : null;
      let bank: any = null;
      if (resolvedBankAccountId) {
        const rawBank = await tx.bankAccount.findUnique({
          where: { id: resolvedBankAccountId },
          include: { glAccount: true },
        });
        if (!rawBank || !rawBank.isActive) {
          const err: any = new Error("Selected bank account does not exist or is inactive.");
          err.httpStatus = 400;
          err.code = "INVALID_BANK_ACCOUNT";
          throw err;
        }
        bank = rawBank.glAccountId ? await postingBank(tx, resolvedBankAccountId) : rawBank;
      }

      const settleAmt = roundHalala(Number(loan.remainingBalance || 0));
      let journalEntry = null;
      if (settleAmt > 0) {
        await AccountingAutomationService.ensureChartOfAccounts(tx);
        const loanAcc = await tx.account.findUnique({ where: { code: "1250" } });
        const cashAcc = bank?.glAccount ?? (await tx.account.findUnique({ where: { code: "1010" } }));
        if ((loanAcc && !loanAcc.isActive) || (cashAcc && !cashAcc.isActive)) {
          const err: any = new Error("INACTIVE_GL_ACCOUNT: Required loan settlement GL account is inactive.");
          err.httpStatus = 409;
          err.code = "INACTIVE_GL_ACCOUNT";
          throw err;
        }
        if (loanAcc && cashAcc) {
          const jvCode = await AccountingAutomationService.generateJvCode("JV-LOAN-SET", tx);
          journalEntry = await postJournalEntry(tx, {
            code: jvCode,
            entryDate,
            description: `Early loan settlement for ${loan.code} (${loan.worker.full_name})`,
            referenceType: "WORKER_LOAN_SETTLEMENT",
            referenceId: loan.id,
            lines: [
              { accountId: cashAcc.id, debit: settleAmt, credit: 0, description: `Cash receipt (${cashAcc.code}) for loan settlement ${loan.code}` },
              { accountId: loanAcc.id, debit: 0, credit: settleAmt, description: `Clear Employee Loans Receivable (1250) ${loan.code}` },
            ],
            actor: user || role,
          });
        }
        if (bank) {
          await tx.bankAccount.update({ where: { id: bank.id }, data: { currentBalance: { increment: settleAmt } } });
        }
      }

      const settled = await tx.workerLoan.update({
        where: { id: loan.id },
        data: {
          recoveredAmount: roundHalala(loan.principalAmount),
          remainingBalance: 0,
          status: "RECOVERED",
        },
      });
      await logAudit("UPDATE", "WorkerLoan", loan.id, `Early-settled loan ${loan.code} for SAR ${settleAmt.toFixed(2)}`, user || role, tx);
      return { ...settled, journalEntry };
    });

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Failed to update worker loan", () => ({ error: e.message || "Failed to update worker loan", ...(e.code ? { code: e.code } : {}) }));
  }
});

router.get("/adjustments", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "statutory")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const items = await pagedList(req,res,prisma.payrollAdjustment,{
      where: { worker: companyScope },
      include: { worker: { select: { id: true, code: true, full_name: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to list payroll adjustments", () => ({ error: "Failed to list payroll adjustments", message: e.message }));
  }
});

router.post("/adjustments", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { workerId, adjustmentType, amount, reason } = req.body;
    const type = String(adjustmentType || "PENALTY").toUpperCase();
    const amt = roundHalala(Number(amount || 0));
    if (!workerId || !["PENALTY", "DEDUCTION", "BONUS", "LEAVE_ENCASHMENT", "LEAVE_SALARY"].includes(type) || !Number.isFinite(amt) || amt <= 0 || !String(reason || "").trim()) {
      return res.status(400).json({ error: "workerId, valid adjustmentType (PENALTY/DEDUCTION/BONUS/LEAVE_ENCASHMENT/LEAVE_SALARY), positive amount, and reason are required." });
    }

    await companyEmployee(prisma, String(workerId));
    const effectiveDate = req.body.effectiveDate ? new Date(req.body.effectiveDate) : new Date();
    if (!Number.isFinite(effectiveDate.getTime())) return res.status(400).json({ error: "Invalid adjustment effective date" });
    const code = await generateCode("PayrollAdj", "hr");
    const created = await prisma.payrollAdjustment.create({
      data: {
        code,
        workerId: String(workerId),
        adjustmentType: type,
        effectiveDate,
        amount: amt,
        reason: String(reason).trim(),
        status: "PENDING",
      },
      include: { worker: { select: { code: true, full_name: true } } },
    });

    await logAudit("CREATE", "PayrollAdjustment", created.id, `Logged ${type} adjustment ${created.code} of SAR ${amt.toFixed(2)} for ${created.worker.full_name}: ${created.reason}`, user || role);
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to log payroll adjustment", () => ({ error: "Failed to log payroll adjustment", message: e.message }));
  }
});

// ============================================================================
// 4. EMPLOYMENT CONTRACTS, EOSB CALCULATOR & GOSI STATUTORY REPORT
// ============================================================================
router.get("/contracts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const contracts = await pagedList(req,res,prisma.employeeContract,{
      where: { worker: companyScope },
      include: { worker: { select: { id: true, code: true, full_name: true, employmentType: true, isSaudiNational: true } } },
      orderBy: { startDate: "desc" },
    });
    res.json(maskEntity(contracts, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to list employment contracts", () => ({ error: "Failed to list employment contracts", message: e.message }));
  }
});

router.post("/contracts", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { workerId, contractType, startDate, endDate, basicSalary, housingAllowance, transportAllowance, notes } = req.body;
    if (!workerId || !startDate || Number(basicSalary || 0) <= 0) {
      return res.status(400).json({ error: "workerId, startDate, and positive basicSalary are required." });
    }
    await companyEmployee(prisma, String(workerId));
    const contractStart = new Date(startDate);
    const contractEnd = endDate ? new Date(endDate) : null;
    const salaryAmounts = [Number(basicSalary), Number(housingAllowance || 0), Number(transportAllowance || 0)];
    if (Number.isNaN(contractStart.getTime()) || (contractEnd && (Number.isNaN(contractEnd.getTime()) || contractEnd < contractStart)) ||
        salaryAmounts.some(value => !Number.isFinite(value) || value < 0)) {
      return res.status(400).json({ error: "Valid contract dates and finite non-negative salary amounts are required." });
    }
    const created = await withSerializableTransaction(async tx => {
      await tx.worker.update({ where: { id: String(workerId) }, data: { updatedAt: new Date() } });
      const overlap = await tx.employeeContract.count({ where: { workerId: String(workerId), status: { in: ['ACTIVE', 'EXPIRED'] }, ...(contractEnd ? { startDate: { lte: contractEnd } } : {}), OR: [{ endDate: null }, { endDate: { gte: contractStart } }] } });
      if (overlap) throw Object.assign(new Error('Employment dates overlap an existing contract. Close or correct that contract first.'), { httpStatus: 409 });
      const code = await generateCode("EmpContract", "hr", undefined, tx);
      const contract = await tx.employeeContract.create({
      data: {
        code,
        workerId: String(workerId),
        contractType: String(contractType || "FIXED_TERM").toUpperCase(),
        startDate: contractStart,
        endDate: contractEnd,
        basicSalary: roundHalala(Number(basicSalary)),
        housingAllowance: roundHalala(Number(housingAllowance || 0)),
        transportAllowance: roundHalala(Number(transportAllowance || 0)),
        status: "ACTIVE",
        notes: notes ? String(notes).trim() : null,
      },
      include: { worker: { select: { code: true, full_name: true } } },
      });
      await logAudit("CREATE", "EmployeeContract", contract.id, `Created HR Employment Contract ${contract.code} for ${contract.worker.full_name}`, user || role, tx);
      return contract;
    });
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to create employment contract", () => ({ error: "Failed to create employment contract", message: e.message }));
  }
});

router.get("/eosb/:workerId", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "manage")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const worker = await companyEmployee(prisma, req.params.workerId);
    if (!worker) return res.status(404).json({ error: "Worker not found" });

    const monthlyWage = roundHalala(
      Number(worker.base_salary || 0) +
        Number(worker.housing_allowance || 0) +
        Number(worker.transportation_allowance || 0) +
        Number(worker.other_allowances || 0)
    ) || roundHalala(Number(worker.hourly_rate || 0) * 176);

    const eosb = calculateSaudiEosb({
      employmentType: worker.employmentType,
      hireDate: worker.hireDate || worker.createdAt,
      monthlyWageBase: monthlyWage,
    });

    res.json(maskEntity({ worker: { id: worker.id, code: worker.code, full_name: worker.full_name, employmentType: worker.employmentType, hireDate: worker.hireDate || worker.createdAt }, eosb }, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to calculate EOSB", () => ({ error: "Failed to calculate EOSB", message: e.message }));
  }
});

router.get("/gosi-report", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "statutory")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const scopeParam = String(req.query.scope || "company").toLowerCase();
    const gosiScopeWhere =
      scopeParam === "all"
        ? {
            OR: [
              { ...companyScope },
              { personnelDomain: "MANPOWER_WORKER", employmentType: "EMPLOYEE", sponsorshipType: "OWN_SPONSORSHIP" },
            ],
          }
        : scopeParam === "manpower"
          ? { personnelDomain: "MANPOWER_WORKER", employmentType: "EMPLOYEE", sponsorshipType: "OWN_SPONSORSHIP" }
          : { ...companyScope };

    const pagination = parsePagination(req, { defaultLimit: 200, maxLimit: 500 });
    const workerWhere = { ...gosiScopeWhere, status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] } };
    const manpowerWhere = {
      personnelDomain: "MANPOWER_WORKER",
      employmentType: "EMPLOYEE",
      sponsorshipType: "OWN_SPONSORSHIP",
      status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] },
    };

    const [rawWorkers, totalActiveWorkers, manpowerGosiEmployees, manpowerGosiCount] = await Promise.all([
      prisma.worker.findMany({
        where: workerWhere,
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.worker.count({ where: workerWhere }),
      scopeParam === "company"
        ? prisma.worker.findMany({
            where: manpowerWhere,
            orderBy: [{ code: "asc" }, { id: "asc" }],
            take: 500,
          })
        : Promise.resolve([]),
      scopeParam === "company" ? prisma.worker.count({ where: manpowerWhere }) : Promise.resolve(0),
    ]);
    const { items: workers, nextCursor } = applyPaginationHeaders(res, rawWorkers, pagination.limit, totalActiveWorkers);
    let manpowerTotalPayableToGosi = 0;
    for (const mw of manpowerGosiEmployees) {
      const mBasic = Number(mw.base_salary || 0) > 0 ? Number(mw.base_salary) : roundHalala(Number(mw.hourly_rate || 0) * 176);
      const mHousing = mw.allowanceEligible ? Number(mw.housing_allowance || 0) : 0;
      const mGosi = await statutoryForecast(prisma, mw, new Date(), mBasic, mHousing);
      manpowerTotalPayableToGosi = roundHalala(manpowerTotalPayableToGosi + mGosi.totalGosi);
    }

    let totalEmployeeGosi = 0;
    let totalEmployerGosi = 0;
    const unclassifiedPersonnelCount = await prisma.worker.count({ where: { personnelDomain: null } });
    let saudiCount = 0;
    let expatCount = 0;
    let freelancerCount = 0;

    const rows = await Promise.all(workers.map(async (w) => {
      const basic = Number(w.base_salary || 0) > 0 ? Number(w.base_salary) : roundHalala(Number(w.hourly_rate || 0) * 176);
      const housing = w.allowanceEligible ? Number(w.housing_allowance || 0) : 0;
      const gosi = await statutoryForecast(prisma, w, new Date(), basic, housing);

      if (gosi.scheme === "SAUDI_FULL_GOSI") saudiCount++;
      else if (gosi.scheme === "EXPAT_HAZARD_2PCT") expatCount++;
      else freelancerCount++;

      totalEmployeeGosi = roundHalala(totalEmployeeGosi + gosi.gosiEmployee);
      totalEmployerGosi = roundHalala(totalEmployerGosi + gosi.gosiEmployer);

      return {
        workerId: w.id,
        code: w.code,
        fullName: w.full_name,
        nationality: w.nationality || (isSaudiWorker(w.isSaudiNational, w.nationality) ? "Saudi Arabia" : "Expatriate"),
        employmentType: w.employmentType,
        scheme: gosi.scheme,
        gosiBase: gosi.gosiBase,
        gosiEmployee: gosi.gosiEmployee,
        gosiEmployer: gosi.gosiEmployer,
        totalGosi: gosi.totalGosi,
        policyReviewRequired: gosi.policyReviewRequired,
      };
    }));

    res.json(
      maskEntity(
        {
          summary: {
            scope: scopeParam,
            policyReviewRequired: rows.some(r => r.policyReviewRequired),
            personnelDomain: scopeParam === "all" ? "ALL_EMPLOYEES" : scopeParam === "manpower" ? "MANPOWER_WORKER" : COMPANY_EMPLOYEE,
            unclassifiedPersonnelCount,
            classificationReviewRequired: unclassifiedPersonnelCount > 0,
            totalActiveWorkers,
            saudiCount,
            expatCount,
            freelancerCount,
            totalEmployeeGosi,
            totalEmployerGosi,
            totalPayableToGosi: roundHalala(totalEmployeeGosi + totalEmployerGosi),
            manpowerGosiEmployeeCount: manpowerGosiCount,
            manpowerTotalPayableToGosi,
          },
          nextCursor,
          rows,
        },
        role
      )
    );
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to generate GOSI statutory report", () => ({ error: "Failed to generate GOSI statutory report", message: e.message }));
  }
});

// Wave C4: Saudi GOSI Online / Mudad CSV Export
router.get("/gosi-report/csv", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (
      (!hasPermission(role, "hr", "statutory")) ||
      shouldMask(role, "payroll_salaries")
    ) {
      return res.status(403).json({ error: "Access denied: Payroll salary clearance required to export GOSI CSV." });
    }
    const pendingReview = await prisma.worker.count({ where: { personnelDomain: null } });
    if (pendingReview) return res.status(409).json({ error: "HR must review all unclassified personnel before exporting the company statutory report.", code: "PERSONNEL_REVIEW_REQUIRED", pendingReview });
    const scopeParam = String(req.query.scope || "company").toLowerCase();
    const gosiScopeWhere =
      scopeParam === "all"
        ? {
            OR: [
              { ...companyScope },
              { personnelDomain: "MANPOWER_WORKER", employmentType: "EMPLOYEE", sponsorshipType: "OWN_SPONSORSHIP" },
            ],
          }
        : scopeParam === "manpower"
          ? { personnelDomain: "MANPOWER_WORKER", employmentType: "EMPLOYEE", sponsorshipType: "OWN_SPONSORSHIP" }
          : { ...companyScope };

    const pagination = parsePagination(req, { defaultLimit: 500, maxLimit: 5000 });
    const workerWhere = { ...gosiScopeWhere, status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] } };
    const [rawWorkers, totalWorkers] = await Promise.all([
      prisma.worker.findMany({
        where: workerWhere,
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.worker.count({ where: workerWhere }),
    ]);
    const { items: workers } = applyPaginationHeaders(res, rawWorkers, pagination.limit, totalWorkers);

    const csvEscape = (v: unknown) => {
      const s = String(v ?? "");
      const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const header = [
      "Worker Code",
      "Full Name",
      "Iqama / National ID",
      "Nationality",
      "Employment Type",
      "GOSI Scheme",
      "Contributory Wage Base (SAR)",
      "Employee GOSI (SAR)",
      "Employer GOSI (SAR)",
      "Total GOSI Due (SAR)",
    ].join(",");

    const lines = await Promise.all(workers.map(async (w) => {
      const basic = Number(w.base_salary || 0) > 0 ? Number(w.base_salary) : roundHalala(Number(w.hourly_rate || 0) * 176);
      const housing = w.allowanceEligible ? Number(w.housing_allowance || 0) : 0;
      const gosi = await statutoryCalculation(prisma, w, new Date(), new Date(), basic, housing, {ignoreClaims:true});
      return [
        csvEscape(w.code),
        csvEscape(w.full_name),
        csvEscape(w.iqama_number || ""),
        csvEscape(w.nationality || ""),
        csvEscape(w.employmentType),
        csvEscape(gosi.scheme),
        gosi.gosiBase.toFixed(2),
        gosi.gosiEmployee.toFixed(2),
        gosi.gosiEmployer.toFixed(2),
        gosi.totalGosi.toFixed(2),
      ].join(",");
    }));

    const csvContent = `\uFEFF${[header, ...lines].join("\n")}\n`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="GCM_GOSI_Report_${accountingPeriod()}.csv"`
    );
    res.send(csvContent);
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to export GOSI CSV", () => ({ error: "Failed to export GOSI CSV", message: e.message }));
  }
});

router.post('/adjustments/:id/resolve', async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'hr', 'manage')) return res.status(403).json({ error: 'HR management permission required.' });
  const { decision, note, approvalReference } = req.body || {};
  if (!['REGULAR_PAID_LEAVE', 'APPROVED_ENCASHMENT'].includes(decision) || typeof note !== 'string' || !note.trim() || note.length > 2000 || typeof approvalReference !== 'string' || !approvalReference.trim() || approvalReference.length > 300) return res.status(400).json({ error: 'Choose a resolution and provide a review note and approval reference.' });
  try {
    const result = await withSerializableTransaction(async tx => {
      const adjustment = await tx.payrollAdjustment.findUnique({ where: { id: req.params.id } });
      if (!adjustment) throw Object.assign(new Error('Adjustment not found.'), { httpStatus: 404 });
      await companyEmployee(tx, adjustment.workerId);
      if (adjustment.status !== 'PENDING' || adjustment.payrollBatchId || adjustment.adjustmentType !== 'LEAVE_SALARY') throw Object.assign(new Error('Only unclaimed pending leave-salary adjustments can be resolved.'), { httpStatus: 409 });
      const data = decision === 'REGULAR_PAID_LEAVE' ? { status: 'CANCELLED' } : { adjustmentType: 'LEAVE_ENCASHMENT' };
      const claimed = await tx.payrollAdjustment.updateMany({ where: { id: adjustment.id, updatedAt: adjustment.updatedAt, status: 'PENDING', payrollBatchId: null, adjustmentType: 'LEAVE_SALARY' }, data });
      if (claimed.count !== 1) throw Object.assign(new Error('Adjustment changed; refresh before reviewing.'), { httpStatus: 409 });
      await logAudit('RESOLVE', 'PayrollAdjustment', adjustment.id, JSON.stringify({ decision, note: note.trim(), approvalReference: approvalReference.trim(), originalType: adjustment.adjustmentType, originalAmount: adjustment.amount, resulting: data }), actor, tx);
      return tx.payrollAdjustment.findUniqueOrThrow({ where: { id: adjustment.id } });
    });
    res.json(maskEntity(result, actor.role));
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, 'Unable to resolve adjustment.', () => ({ error: e.httpStatus ? e.message : 'Unable to resolve adjustment.' })); }
});

router.post('/contracts/:id/close', async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'hr', 'manage')) return res.status(403).json({ error: 'HR management permission required.' });
  const { endDate, note, approvalReference, contractUpdatedAt } = req.body || {};
  const date = typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? new Date(endDate + 'T00:00:00Z') : null;
  if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== endDate || typeof note !== 'string' || !note.trim() || note.length > 2000 || typeof approvalReference !== 'string' || !approvalReference.trim() || approvalReference.length > 300 || typeof contractUpdatedAt !== 'string') return res.status(400).json({ error: 'Valid final employment date, review note, approval reference and current contract version are required.' });
  try {
    const result = await withSerializableTransaction(async tx => {
      const contract = await tx.employeeContract.findUnique({ where: { id: req.params.id } });
      if (!contract) throw Object.assign(new Error('Contract not found.'), { httpStatus: 404 });
      await companyEmployee(tx, contract.workerId);
      if (contract.status !== 'ACTIVE' || contract.updatedAt.toISOString() !== contractUpdatedAt || date < contract.startDate || date > new Date()) throw Object.assign(new Error('Refresh the active contract and choose a final date between its start and today.'), { httpStatus: 409 });
      await tx.worker.update({ where: { id: contract.workerId }, data: { updatedAt: new Date() } });
      const changed = await tx.employeeContract.updateMany({ where: { id: contract.id, updatedAt: contract.updatedAt, status: 'ACTIVE' }, data: { status: 'EXPIRED', endDate: date } });
      if (changed.count !== 1) throw Object.assign(new Error('Contract changed; refresh before closing it.'), { httpStatus: 409 });
      await logAudit('CLOSE', 'EmployeeContract', contract.id, JSON.stringify({ note: note.trim(), approvalReference: approvalReference.trim(), before: { status: contract.status, endDate: contract.endDate }, after: { status: 'EXPIRED', endDate } }), actor, tx);
      return tx.employeeContract.findUniqueOrThrow({ where: { id: contract.id } });
    });
    res.json(maskEntity(result, actor.role));
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, 'Unable to close contract.', () => ({ error: e.httpStatus ? e.message : 'Unable to close contract.' })); }
});

router.post('/contracts/:id/apply-compensation', async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'hr', 'manage')) return res.status(403).json({ error: 'HR management permission required.' });
  const { note, approvalReference, contractUpdatedAt } = req.body || {};
  if (typeof note !== 'string' || !note.trim() || note.length > 2000 || typeof approvalReference !== 'string' || !approvalReference.trim() || approvalReference.length > 300 || typeof contractUpdatedAt !== 'string') return res.status(400).json({ error: 'Review note, approval reference and current contract version are required.' });
  try {
    const result = await withSerializableTransaction(async tx => {
      const contract = await tx.employeeContract.findUnique({ where: { id: req.params.id } });
      if (!contract) throw Object.assign(new Error('Contract not found.'), { httpStatus: 404 });
      const employee = await companyEmployee(tx, contract.workerId);
      const today = new Date(); today.setUTCHours(0, 0, 0, 0);
      const effective = { workerId: employee.id, status: 'ACTIVE', startDate: { lte: today }, OR: [{ endDate: null }, { endDate: { gte: today } }] };
      if (contract.updatedAt.toISOString() !== contractUpdatedAt || contract.status !== 'ACTIVE' || contract.startDate > today || (contract.endDate && contract.endDate < today) || await tx.employeeContract.count({ where: effective }) !== 1) throw Object.assign(new Error('Use the single current effective contract; refresh or resolve overlapping contracts first.'), { httpStatus: 409 });
      const values = [contract.basicSalary, contract.housingAllowance, contract.transportAllowance];
      if (values.some(v => !Number.isFinite(v) || v < 0) || values[0] <= 0) throw Object.assign(new Error('Contract compensation is invalid.'), { httpStatus: 409 });
      const data = { base_salary: contract.basicSalary, housing_allowance: contract.housingAllowance, transportation_allowance: contract.transportAllowance };
      const claimed = await tx.worker.updateMany({ where: { id: employee.id, updatedAt: employee.updatedAt }, data });
      if (claimed.count !== 1) throw Object.assign(new Error('Employee compensation changed; refresh before applying.'), { httpStatus: 409 });
      await logAudit('COMPENSATION_RECONCILED', 'EmployeeContract', contract.id, JSON.stringify({ employeeId: employee.id, note: note.trim(), approvalReference: approvalReference.trim(), before: { base_salary: employee.base_salary, housing_allowance: employee.housing_allowance, transportation_allowance: employee.transportation_allowance }, after: data }), actor, tx);
      return { contractId: contract.id, workerId: employee.id, ...data };
    });
    res.json(maskEntity(result, actor.role));
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, 'Unable to reconcile compensation.', () => ({ error: e.httpStatus ? e.message : 'Unable to reconcile compensation.' })); }
});

export default router;
