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
  sanitizeCsvCell,
  ROLES,
} from "../utils";
import { validatePasswordComplexity } from "../lib/admin-provisioning";
import { normalizeRole } from "../../src/lib/erp-engines";
import { AccountingAutomationService } from "../services/accounting-automation.service";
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

// ============================================================================
// 1. EMPLOYEE SELF-SERVICE PORTAL (PROFILE, IQAMA, CONTRACT, PAYSLIPS, LEAVES, EOSB)
// ============================================================================
router.get("/portal/me", async (req, res) => {
  try {
    const user = (req as any).user;
    if (!user?.id) {
      return res.status(401).json({ error: "Authentication required" });
    }

    // Look up linked worker by userId first, or fallback by email
    let worker = await prisma.worker.findFirst({
      where: {
        OR: [
          { userId: user.id },
          ...(user.email ? [{ email: user.email }] : []),
        ],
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
      hasPermission(user.role, "admin", "view") ||
      (hasPermission(user.role, "payroll", "view") && !shouldMask(user.role, "payroll_salaries"));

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
        worker = await prisma.worker.findUnique({
          where: { id: requestedWorkerId },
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

    const gosi = calculateSaudiGosi({
      employmentType: worker.employmentType,
      isSaudiNational: worker.isSaudiNational,
      nationality: worker.nationality,
      basicSalary: Number(worker.base_salary || 0) || roundHalala(Number(worker.hourly_rate || 0) * 176),
      housingAllowance: Number(worker.housing_allowance || 0),
    });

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
    res.status(500).json({ error: "Failed to load Employee Portal dossier", message: e.message });
  }
});

// Provision / Link Employee Portal User Account (resolves email conflict & dispatches activation notification)
router.post("/portal/provision-account", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit") && !hasPermission(role, "payroll", "edit")) {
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
    const isAdminCaller = hasPermission(role, "admin", "edit");
    if (!SAFE_EMPLOYEE_PORTAL_ROLES.has(canonicalPortalRole) && !isAdminCaller) {
      return res.status(403).json({
        error: `Privilege escalation blocked: HR/Payroll may only provision Viewer or Supervisor portal accounts (requested '${canonicalPortalRole}').`,
      });
    }

    const emailCheck = validateCanonicalEmail(String(email));
    if (!emailCheck.valid) {
      return res.status(400).json({ error: emailCheck.error || "Invalid email address." });
    }

    if (typeof password !== "string" || password.trim().length === 0) {
      return res.status(400).json({ error: "An explicit initial password is required." });
    }
    const rawPassword = password;
    if (rawPassword.length < 8) {
      return res.status(400).json({ error: "Initial password must be at least 8 characters." });
    }
    if (process.env.NODE_ENV === "production") {
      const pwCheck = validatePasswordComplexity(rawPassword);
      if (!pwCheck.valid) {
        return res.status(400).json({ error: pwCheck.errors?.[0] || "Password does not meet complexity requirements.", errors: pwCheck.errors });
      }
    }
    const passwordHash = await bcrypt.hash(rawPassword, 12);

    const provisioned = await withSerializableTransaction(async (tx) => {
      const worker = await tx.worker.findUnique({ where: { id: String(workerId) } });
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
    res.status(e.httpStatus || e.statusCode || 400).json({ error: e.message || "Failed to provision employee portal account" });
  }
});

router.get("/email-conflicts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view") && !hasPermission(role, "payroll", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const report = await findEmailIdentityConflicts(prisma);
    res.json({
      count: report.totalConflictGroups,
      totalAffectedUsers: report.totalAffectedUsers,
      conflicts: report.conflicts,
    });
  } catch (e: any) {
    res.status(500).json({ error: "Failed to check email identity conflicts", message: e.message });
  }
});

// ============================================================================
// 2. LEAVE REQUESTS & VACATION SALARY WORKFLOW
// ============================================================================
router.get("/leaves", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    const isHrOrAdmin =
      (hasPermission(role, "payroll", "edit") && !shouldMask(role, "payroll_salaries")) ||
      hasPermission(role, "admin", "edit");

    const where: any = {};
    if (!isHrOrAdmin) {
      const ownWorker = await prisma.worker.findFirst({
        where: {
          OR: [
            ...(user?.id ? [{ userId: user.id }] : []),
            ...(user?.email ? [{ email: user.email }] : []),
          ],
        },
      });
      if (!ownWorker) return res.json([]);
      where.workerId = ownWorker.id;
    }

    const leaves = await prisma.leaveRequest.findMany({
      where,
      include: { worker: { select: { id: true, code: true, full_name: true, trade: true, annualLeaveBalance: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(isHrOrAdmin ? maskEntity(leaves, role) : leaves);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list leave requests", message: e.message });
  }
});

router.post("/leaves", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    const { workerId, leaveType, startDate, endDate, reason } = req.body;

    let resolvedWorkerId = workerId ? String(workerId) : null;
    if (!resolvedWorkerId) {
      const ownWorker = await prisma.worker.findFirst({ where: { OR: [{ userId: user?.id }, { email: user?.email }] } });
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
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1);
    const type = String(leaveType || "ANNUAL").trim().toUpperCase();
    if (!["ANNUAL", "SICK", "EMERGENCY", "UNPAID"].includes(type)) {
      return res.status(400).json({ error: "Invalid leaveType. Allowed: ANNUAL, SICK, EMERGENCY, UNPAID." });
    }

    const worker = await prisma.worker.findUnique({ where: { id: resolvedWorkerId } });
    if (!worker) return res.status(404).json({ error: "Worker not found." });

    // Prevent IDOR: non-HR/Admin callers may only submit leave requests for their own linked worker profile
    const isSelfWorker = Boolean(
      (worker.userId && worker.userId === user?.id) ||
        (worker.email && user?.email && worker.email.toLowerCase() === String(user.email).toLowerCase())
    );
    const canSubmitForOthers =
      hasPermission(role, "payroll", "edit") ||
      hasPermission(role, "manpower", "edit") ||
      hasPermission(role, "admin", "edit");
    if (!isSelfWorker && !canSubmitForOthers) {
      return res.status(403).json({
        error: "Access denied: you may only submit leave requests for your own employee profile.",
      });
    }

    const overlappingLeave = await prisma.leaveRequest.findFirst({
      where: {
        workerId: worker.id,
        status: { in: ["PENDING", "APPROVED"] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
    });
    if (overlappingLeave) {
      return res.status(409).json({
        error: `Overlapping leave request (${overlappingLeave.code}) already exists for this worker in the selected date range.`,
        code: "OVERLAPPING_LEAVE_DATES",
      });
    }

    const monthlyTotal = roundHalala(
      Number(worker.base_salary || 0) +
        Number(worker.housing_allowance || 0) +
        Number(worker.transportation_allowance || 0) +
        Number(worker.other_allowances || 0)
    ) || roundHalala(Number(worker.hourly_rate || 0) * 176);

    const paidSalary = calculateLeaveSalary(monthlyTotal, days, type);
    const code = await generateCode("LeaveRequest", "hr");

    const leave = await prisma.leaveRequest.create({
      data: {
        code,
        workerId: worker.id,
        leaveType: type,
        startDate: start,
        endDate: end,
        days,
        paidSalary,
        reason: reason ? String(reason).trim() : null,
        status: "PENDING",
      },
      include: { worker: { select: { code: true, full_name: true, annualLeaveBalance: true } } },
    });

    await logAudit("CREATE", "LeaveRequest", leave.id, `Submitted ${type} leave request ${leave.code} for ${worker.full_name} (${days} days, est. salary SAR ${paidSalary.toFixed(2)})`, user || role);
    res.status(201).json(maskEntity(leave, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to submit leave request", message: e.message });
  }
});

router.put("/leaves/:id/review", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "edit") && !hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied: HR/Payroll edit or Manpower approval authority required." });
    }

    const decision = String(req.body?.status || "").trim().toUpperCase();
    if (!["APPROVED", "REJECTED"].includes(decision)) {
      return res.status(400).json({ error: "Decision status must be APPROVED or REJECTED." });
    }

    if (
      req.body?.encashLeaveSalary === true &&
      !hasPermission(role, "payroll", "edit") &&
      !hasPermission(role, "admin", "edit")
    ) {
      return res.status(403).json({
        error: "Access denied: HR/Payroll or Admin authority is required to authorize leave salary encashment.",
      });
    }

    const updated = await withSerializableTransaction(async (tx) => {
      const leave = await tx.leaveRequest.findUnique({ where: { id: req.params.id }, include: { worker: true } });
      if (!leave) {
        const err: any = new Error("Leave request not found.");
        err.httpStatus = 404;
        throw err;
      }

      // Segregation of Duties: block self-approval/self-review
      const isSelfReview = Boolean(
        (leave.worker?.userId && user?.id && leave.worker.userId === user.id) ||
        (leave.worker?.email && user?.email && leave.worker.email.toLowerCase() === String(user.email).toLowerCase())
      );
      if (isSelfReview) {
        const err: any = new Error("Segregation of Duties: You cannot approve or review your own leave request.");
        err.httpStatus = 403;
        throw err;
      }

      if (leave.status !== "PENDING") {
        const err: any = new Error(`Leave request ${leave.code} has already been ${leave.status}.`);
        err.httpStatus = 409;
        throw err;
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

      const resLeave = await tx.leaveRequest.update({
        where: { id: leave.id },
        data: {
          status: decision,
          reviewedBy: user?.name || user?.email || role,
          reviewedAt: new Date(),
          reviewNotes: req.body?.reviewNotes ? String(req.body.reviewNotes).trim() : null,
        },
        include: { worker: { select: { code: true, full_name: true, annualLeaveBalance: true } } },
      });

      let payrollAdjustmentCreated: any = null;
      let attendanceSyncedDays = 0;

      if (decision === "APPROVED") {
        // Wave C4: Auto-create PayrollAdjustment for Unpaid Leave deduction (salaried workers only — hourly/timesheet workers already get 0h ON_LEAVE attendance) or Paid Vacation Salary Encashment
        const workerBase = Number(leave.worker.base_salary || 0);
        const dailyWage = workerBase > 0 ? roundHalala(workerBase / 30) : 0;

        if (leave.leaveType === "UNPAID" && workerBase > 0 && dailyWage > 0 && leave.days > 0) {
          const deductionAmt = roundHalala(dailyWage * leave.days);
          const adjCode = await generateCode("PayrollAdjustment", "hr", undefined, tx);
          payrollAdjustmentCreated = await tx.payrollAdjustment.create({
            data: {
              code: adjCode,
              workerId: leave.workerId,
              adjustmentType: "DEDUCTION",
              amount: deductionAmt,
              reason: `Approved Unpaid Leave (${leave.code}: ${leave.days} day${leave.days > 1 ? "s" : ""})`,
              status: "PENDING",
            },
          });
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

      await logAudit("UPDATE", "LeaveRequest", leave.id, `${decision} Leave Request ${leave.code} (${leave.days} days, SAR ${leave.paidSalary.toFixed(2)})${payrollAdjustmentCreated ? ` — PayrollAdj ${payrollAdjustmentCreated.code}` : ""}${attendanceSyncedDays > 0 ? ` — ${attendanceSyncedDays} ON_LEAVE attendance day(s)` : ""}`, user || role, tx);
      return { ...resLeave, payrollAdjustment: payrollAdjustmentCreated, attendanceSyncedDays };
    });

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to review leave request" });
  }
});

// ============================================================================
// 3. EMPLOYEE LOANS, ADVANCES & PAYROLL ADJUSTMENTS (PENALTIES / DEDUCTIONS / BONUSES)
// ============================================================================
router.get("/loans", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const loans = await prisma.workerLoan.findMany({
      include: { worker: { select: { id: true, code: true, full_name: true, trade: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(loans, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list worker loans", message: e.message });
  }
});

router.post("/loans", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { workerId, loanType, principalAmount, monthlyInstallment, reason } = req.body;
    const principal = roundHalala(Number(principalAmount || 0));
    const installment = roundHalala(Number(monthlyInstallment || principal));
    if (!workerId || principal <= 0 || installment <= 0) {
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

      const worker = await tx.worker.findUnique({ where: { id: String(workerId) } });
      if (!worker) {
        const err: any = new Error("Worker not found.");
        err.httpStatus = 404;
        throw err;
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

      // Post Loan/Advance Disbursement GL: Dr 1250 Employee Loans & Advances / Cr 1010 Cash & Bank
      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const loanAcc = await tx.account.findUnique({ where: { code: "1250" } });
      const cashAcc = await tx.account.findUnique({ where: { code: "1010" } });
      let journalEntry = null;
      if (loanAcc && cashAcc) {
        journalEntry = await tx.journalEntry.create({
          data: {
            code: jvCode,
            entryDate,
            description: `Employee ${loan.loanType} ${loan.code} issued to ${worker.full_name}`,
            referenceType: "WORKER_LOAN",
            referenceId: loan.id,
            status: "POSTED",
            totalDebit: principal,
            totalCredit: principal,
            lines: {
              create: [
                { accountId: loanAcc.id, debit: principal, credit: 0, description: `Debit Employee Loans Receivable (1250) for ${loan.code}` },
                { accountId: cashAcc.id, debit: 0, credit: principal, description: `Credit Cash & Bank (1010) for ${loan.code}` },
              ],
            },
          },
          include: { lines: { include: { account: true } } },
        });
        await tx.account.update({ where: { id: loanAcc.id }, data: { balance: { increment: principal } } });
        await tx.account.update({ where: { id: cashAcc.id }, data: { balance: { decrement: principal } } });
      }

      await logAudit("CREATE", "WorkerLoan", loan.id, `Issued ${loan.loanType} ${loan.code} to ${worker.full_name} for SAR ${principal.toFixed(2)} (installment SAR ${loan.monthlyInstallment.toFixed(2)}/mo)`, user || role, tx);
      return { ...loan, journalEntry };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to issue worker loan/advance" });
  }
});

// Wave C4: Pause, Resume, or Early-Settle an Employee Loan / Advance
router.put("/loans/:id", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied: HR/Payroll or Finance permission required." });
    }

    const action = String(req.body?.action || req.body?.status || "").trim().toUpperCase();
    if (!["PAUSE", "PAUSED", "RESUME", "ACTIVE", "SETTLE", "RECOVERED"].includes(action)) {
      return res.status(400).json({ error: "action must be PAUSE, RESUME, or SETTLE." });
    }

    const updated = await withSerializableTransaction(async (tx) => {
      const loan = await tx.workerLoan.findUnique({ where: { id: req.params.id }, include: { worker: true } });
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

      // Early Settlement: Dr 1010 Cash / Cr 1250 Employee Loans for remaining balance
      const settleAmt = roundHalala(Number(loan.remainingBalance || 0));
      let journalEntry = null;
      if (settleAmt > 0) {
        const entryDate = new Date();
        await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);
        await AccountingAutomationService.ensureChartOfAccounts(tx);
        const loanAcc = await tx.account.findUnique({ where: { code: "1250" } });
        const cashAcc = await tx.account.findUnique({ where: { code: "1010" } });
        if (loanAcc && cashAcc) {
          const jvCode = await AccountingAutomationService.generateJvCode("JV-LOAN-SET", tx);
          journalEntry = await tx.journalEntry.create({
            data: {
              code: jvCode,
              entryDate,
              description: `Early loan settlement for ${loan.code} (${loan.worker.full_name})`,
              referenceType: "WORKER_LOAN_SETTLEMENT",
              referenceId: loan.id,
              status: "POSTED",
              totalDebit: settleAmt,
              totalCredit: settleAmt,
              lines: {
                create: [
                  { accountId: cashAcc.id, debit: settleAmt, credit: 0, description: `Cash receipt for loan settlement ${loan.code}` },
                  { accountId: loanAcc.id, debit: 0, credit: settleAmt, description: `Clear Employee Loans Receivable (1250) ${loan.code}` },
                ],
              },
            },
          });
          await tx.account.update({ where: { id: cashAcc.id }, data: { balance: { increment: settleAmt } } });
          await tx.account.update({ where: { id: loanAcc.id }, data: { balance: { decrement: settleAmt } } });
        }
        if (req.body?.bankAccountId) {
          const bank = await tx.bankAccount.findUnique({ where: { id: String(req.body.bankAccountId) } });
          if (bank) {
            await tx.bankAccount.update({ where: { id: bank.id }, data: { currentBalance: { increment: settleAmt } } });
          }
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
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to update worker loan" });
  }
});

router.get("/adjustments", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const items = await prisma.payrollAdjustment.findMany({
      include: { worker: { select: { id: true, code: true, full_name: true } } },
      orderBy: { createdAt: "desc" },
    });
    const maskSalary = shouldMask(role, "payroll_salaries");
    const processed = items.map((item) => {
      const masked = maskEntity(item, role);
      masked.amount = maskSalary ? "Restricted" : item.amount;
      return masked;
    });
    res.json(processed);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list payroll adjustments", message: e.message });
  }
});

router.post("/adjustments", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { workerId, adjustmentType, amount, reason } = req.body;
    const type = String(adjustmentType || "PENALTY").toUpperCase();
    const amt = roundHalala(Number(amount || 0));
    if (!workerId || !["PENALTY", "DEDUCTION", "BONUS", "LEAVE_ENCASHMENT", "LEAVE_SALARY"].includes(type) || amt <= 0 || !String(reason || "").trim()) {
      return res.status(400).json({ error: "workerId, valid adjustmentType (PENALTY/DEDUCTION/BONUS/LEAVE_ENCASHMENT/LEAVE_SALARY), positive amount, and reason are required." });
    }

    const code = await generateCode("PayrollAdjustment", "hr");
    const created = await prisma.payrollAdjustment.create({
      data: {
        code,
        workerId: String(workerId),
        adjustmentType: type,
        amount: amt,
        reason: String(reason).trim(),
        status: "PENDING",
      },
      include: { worker: { select: { code: true, full_name: true } } },
    });

    await logAudit("CREATE", "PayrollAdjustment", created.id, `Logged ${type} adjustment ${created.code} of SAR ${amt.toFixed(2)} for ${created.worker.full_name}: ${created.reason}`, user || role);
    const maskedCreated = maskEntity(created, role);
    if (!shouldMask(role, "payroll_salaries")) {
      maskedCreated.amount = created.amount;
    }
    res.status(201).json(maskedCreated);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to log payroll adjustment", message: e.message });
  }
});

// ============================================================================
// 4. EMPLOYMENT CONTRACTS, EOSB CALCULATOR & GOSI STATUTORY REPORT
// ============================================================================
router.get("/contracts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const contracts = await prisma.employeeContract.findMany({
      include: { worker: { select: { id: true, code: true, full_name: true, employmentType: true, isSaudiNational: true } } },
      orderBy: { startDate: "desc" },
    });
    res.json(maskEntity(contracts, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list employment contracts", message: e.message });
  }
});

router.post("/contracts", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "payroll", "edit") && !hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied: HR/Payroll or Admin permission required to create employment contracts." });
    }
    const { workerId, contractType, startDate, endDate, basicSalary, housingAllowance, transportAllowance, notes } = req.body;
    if (!workerId || !startDate || Number(basicSalary || 0) <= 0) {
      return res.status(400).json({ error: "workerId, startDate, and positive basicSalary are required." });
    }
    const code = await generateCode("EmpContract", "hr");
    const created = await prisma.employeeContract.create({
      data: {
        code,
        workerId: String(workerId),
        contractType: String(contractType || "FIXED_TERM").toUpperCase(),
        startDate: new Date(startDate),
        endDate: endDate ? new Date(endDate) : null,
        basicSalary: roundHalala(Number(basicSalary)),
        housingAllowance: roundHalala(Number(housingAllowance || 0)),
        transportAllowance: roundHalala(Number(transportAllowance || 0)),
        status: "ACTIVE",
        notes: notes ? String(notes).trim() : null,
      },
      include: { worker: { select: { code: true, full_name: true } } },
    });
    await logAudit("CREATE", "EmployeeContract", created.id, `Created HR Employment Contract ${created.code} for ${created.worker.full_name}`, user || role);
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to create employment contract", message: e.message });
  }
});

router.get("/eosb/:workerId", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    const hasPayrollClearance = hasPermission(role, "payroll", "view") && !shouldMask(role, "payroll_salaries");

    const worker = await prisma.worker.findUnique({ where: { id: req.params.workerId } });
    if (!worker) return res.status(404).json({ error: "Worker not found" });

    const isSelfWorker = Boolean(
      (worker.userId && user?.id && worker.userId === user.id) ||
      (worker.email && user?.email && worker.email.toLowerCase() === String(user.email).toLowerCase())
    );
    if (!hasPayrollClearance && !isSelfWorker) {
      return res.status(403).json({ error: "Access denied: Payroll salary clearance or self-ownership required to view EOSB calculation." });
    }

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

    const payload = {
      worker: { id: worker.id, code: worker.code, full_name: worker.full_name, employmentType: worker.employmentType, hireDate: worker.hireDate || worker.createdAt },
      eosb,
    };
    res.json(isSelfWorker ? payload : maskEntity(payload, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to calculate EOSB", message: e.message });
  }
});

router.get("/gosi-report", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) {
      return res.status(403).json({ error: "Access denied: Payroll salary clearance required to view GOSI statutory report." });
    }
    const workers = await prisma.worker.findMany({
      where: { status: { notIn: ["TERMINATED", "INACTIVE", "EXITED"] } },
      orderBy: { code: "asc" },
    });

    let totalEmployeeGosi = 0;
    let totalEmployerGosi = 0;
    let saudiCount = 0;
    let expatCount = 0;
    let freelancerCount = 0;

    const rows = workers.map((w) => {
      const basic = Number(w.base_salary || 0) > 0 ? Number(w.base_salary) : roundHalala(Number(w.hourly_rate || 0) * 176);
      const housing = w.allowanceEligible ? Number(w.housing_allowance || 0) : 0;
      const gosi = calculateSaudiGosi({
        employmentType: w.employmentType,
        isSaudiNational: w.isSaudiNational,
        nationality: w.nationality,
        basicSalary: basic,
        housingAllowance: housing,
      });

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
      };
    });

    res.json(
      maskEntity(
        {
          summary: {
            totalActiveWorkers: workers.length,
            saudiCount,
            expatCount,
            freelancerCount,
            totalEmployeeGosi,
            totalEmployerGosi,
            totalPayableToGosi: roundHalala(totalEmployeeGosi + totalEmployerGosi),
          },
          rows,
        },
        role
      )
    );
  } catch (e: any) {
    res.status(500).json({ error: "Failed to generate GOSI statutory report", message: e.message });
  }
});

// Wave C4: Saudi GOSI Online / Mudad CSV Export
router.get("/gosi-report/csv", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) {
      return res.status(403).json({ error: "Access denied: Payroll salary clearance required to export GOSI CSV." });
    }
    const workers = await prisma.worker.findMany({
      where: { status: { notIn: ["TERMINATED", "INACTIVE", "EXITED"] } },
      orderBy: { code: "asc" },
    });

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
    ].map(sanitizeCsvCell).join(",");

    const lines = workers.map((w) => {
      const basic = Number(w.base_salary || 0) > 0 ? Number(w.base_salary) : roundHalala(Number(w.hourly_rate || 0) * 176);
      const housing = w.allowanceEligible ? Number(w.housing_allowance || 0) : 0;
      const gosi = calculateSaudiGosi({
        employmentType: w.employmentType,
        isSaudiNational: w.isSaudiNational,
        nationality: w.nationality,
        basicSalary: basic,
        housingAllowance: housing,
      });
      return [
        sanitizeCsvCell(w.code),
        sanitizeCsvCell(w.full_name),
        sanitizeCsvCell(w.iqama_number || ""),
        sanitizeCsvCell(w.nationality || ""),
        sanitizeCsvCell(w.employmentType),
        sanitizeCsvCell(gosi.scheme),
        sanitizeCsvCell(gosi.gosiBase.toFixed(2)),
        sanitizeCsvCell(gosi.gosiEmployee.toFixed(2)),
        sanitizeCsvCell(gosi.gosiEmployer.toFixed(2)),
        sanitizeCsvCell(gosi.totalGosi.toFixed(2)),
      ].join(",");
    });

    const csvContent = `\uFEFF${[header, ...lines].join("\n")}\n`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="GCM_GOSI_Report_${new Date().toISOString().slice(0, 7)}.csv"`
    );
    res.send(csvContent);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to export GOSI CSV", message: e.message });
  }
});

export default router;
