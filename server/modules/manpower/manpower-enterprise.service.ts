import {
  prisma,
  withSerializableTransaction,
  roundHalala,
  logAudit,
  formatAuditUser,
  escapeHtml,
  getSystemSettings,
} from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { calculateSaudiEosb, calculateSaudiGosi, calculateLeaveSalary } from "../../services/saudi-payroll-engine";
import { recalculateCosts } from "../../services/project-controls";
import { generatePdfFromHtml } from "../../lib/pdfGenerator";
import { evaluateWorkerComplianceGate } from "./manpower-compliance.service";
import { postingBank } from "../../services/posting-bank";

function mpFault(message: string, statusCode = 400, code = "MANPOWER_ERROR"): Error {
  return Object.assign(new Error(message), { statusCode, httpStatus: statusCode, code });
}

function makeCode(prefix: string): string {
  return `${prefix}-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${Math.random()
    .toString(36)
    .substring(2, 6)
    .toUpperCase()}`;
}

async function getOrCreateGlAccount(
  tx: any,
  def: { code: string; name: string; nameAr: string; type: string; category: string }
) {
  let acc = await tx.account.findUnique({ where: { code: def.code } });
  if (!acc) {
    acc = await tx.account.create({
      data: {
        code: def.code,
        name: def.name,
        nameAr: def.nameAr,
        type: def.type,
        category: def.category,
        balance: 0,
        isActive: true,
      },
    });
  } else if (!acc.isActive) {
    throw mpFault(`GL account ${acc.code} (${acc.name}) is inactive.`, 409, "INACTIVE_GL_ACCOUNT");
  }
  return acc;
}

async function resolveManpowerBankAndCashAccount(tx: any, bankAccountId: string | null) {
  let ba: any = null;
  let accCash: any;
  if (bankAccountId) {
    const rawBa = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      include: { glAccount: true },
    });
    if (!rawBa || !rawBa.isActive) {
      throw mpFault("Selected bank account does not exist or is inactive.", 400, "INVALID_BANK_ACCOUNT");
    }
    if (rawBa.glAccountId) {
      ba = await postingBank(tx, bankAccountId);
      accCash = ba.glAccount;
      if (!accCash?.isActive) {
        throw mpFault(`GL account ${accCash?.code || "bank"} is inactive.`, 409, "INACTIVE_GL_ACCOUNT");
      }
    } else {
      ba = rawBa;
      accCash = await getOrCreateGlAccount(tx, {
        code: "1010",
        name: "Cash & Bank Balances",
        nameAr: "النقدية والأرصدة البنكية",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      });
    }
  } else {
    accCash = await getOrCreateGlAccount(tx, {
      code: "1010",
      name: "Cash & Bank Balances",
      nameAr: "النقدية والأرصدة البنكية",
      type: "ASSET",
      category: "CURRENT_ASSETS",
    });
  }
  return { ba, accCash };
}

async function applyAccountDelta(tx: any, accountId: string, accountType: string, debit: number, credit: number) {
  const normalDebit = ["ASSET", "EXPENSE"].includes(String(accountType || "").toUpperCase());
  const delta = normalDebit ? roundHalala(debit - credit) : roundHalala(credit - debit);
  if (Math.abs(delta) > 0.001) {
    await tx.account.update({ where: { id: accountId }, data: { balance: { increment: delta } } });
  }
}

// ============================================================================
// WAVE M6: 1. OUTSOURCED / VENDOR-SUPPLIED MANPOWER AP ACCRUALS
// ============================================================================

export async function listManpowerVendorAccruals(filters: { vendorId?: string; projectId?: string } = {}) {
  return prisma.manpowerVendorAccrual.findMany({
    where: {
      ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
    },
    include: {
      vendor: { select: { id: true, code: true, name: true } },
      groupTimesheet: { select: { id: true, code: true, period_start: true, period_end: true, status: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function accrueSubcontractedTimesheet(timesheetId: string, actor: any) {
  const settings = await getSystemSettings();
  const vatRate = Number(settings.vatRate ?? 0.15);

  return withSerializableTransaction(async (tx) => {
    const ts = await tx.groupTimesheet.findUnique({
      where: { id: timesheetId },
      include: {
        deployment_group: true,
        workers: { include: { worker: true } },
      },
    });
    if (!ts) throw mpFault("Group timesheet not found.", 404, "TIMESHEET_NOT_FOUND");
    if (!["APPROVED", "PROCESSED"].includes(ts.status)) {
      throw mpFault(`Timesheet ${ts.code} must be APPROVED before accruing vendor AP.`, 400, "TIMESHEET_NOT_APPROVED");
    }

    const vendorGroups = new Map<
      string,
      { workerCount: number; regHours: number; otHours: number; subtotal: number; priorBurdenedCost: number }
    >();

    for (const line of ts.workers) {
      const w: any = line.worker;
      if (!w || w.sponsorshipType !== "VENDOR_SUBCONTRACTED" || !w.vendorId) continue;
      const reg = Number(line.approved_regular_hours ?? line.regular_hours ?? 0);
      const otHoursOnly = Number(line.approved_overtime_hours ?? line.overtime_hours ?? 0);
      const holHoursOnly = Number((line as any).approved_holiday_hours ?? line.holiday_hours ?? 0);
      const ot = roundHalala(otHoursOnly + holHoursOnly);
      const vRate = Number(w.vendorHourlyCostRate || w.hourly_rate || 0);
      if (vRate <= 0 || reg + ot <= 0) continue;

      // 5b: Use vendor contract OT and holiday rates when configured (fallback to 1.5x regular)
      const vOtRate = Number(w.vendorOvertimeCostRate) > 0 ? Number(w.vendorOvertimeCostRate) : roundHalala(vRate * 1.5);
      const vHolRate = Number(w.vendorHolidayCostRate) > 0 ? Number(w.vendorHolidayCostRate) : vOtRate;

      const cur = vendorGroups.get(w.vendorId) || {
        workerCount: 0,
        regHours: 0,
        otHours: 0,
        subtotal: 0,
        priorBurdenedCost: 0,
      };
      cur.workerCount += 1;
      cur.regHours = roundHalala(cur.regHours + reg);
      cur.otHours = roundHalala(cur.otHours + ot);
      cur.subtotal = roundHalala(cur.subtotal + reg * vRate + otHoursOnly * vOtRate + holHoursOnly * vHolRate);
      cur.priorBurdenedCost = roundHalala(cur.priorBurdenedCost + Number((line as any).burdened_cost_total || 0));
      vendorGroups.set(w.vendorId, cur);
    }

    if (vendorGroups.size === 0) {
      throw mpFault(
        `No VENDOR_SUBCONTRACTED workers with vendorId and positive vendorHourlyCostRate found on timesheet ${ts.code}.`,
        400,
        "NO_SUBCONTRACTED_WORKERS"
      );
    }

    // 5b: Use timesheet period_end as the accrual entryDate (matching service period)
    const entryDate = ts.period_end ? new Date(ts.period_end) : new Date();
    await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    const accCogs = await getOrCreateGlAccount(tx, {
      code: "5010",
      name: "Direct Operating & Mobilization Costs (COGS)",
      nameAr: "تكاليف التشغيل المباشرة والتجهيز",
      type: "EXPENSE",
      category: "COST_OF_GOODS_SOLD",
    });
    const accInputVat = await getOrCreateGlAccount(tx, {
      code: "1050",
      name: "VAT Input Tax Receivable",
      nameAr: "ضريبة القيمة المضافة للمدخلات",
      type: "ASSET",
      category: "CURRENT_ASSETS",
    });
    const accAp = await getOrCreateGlAccount(tx, {
      code: "2010",
      name: "Accounts Payable",
      nameAr: "الذمم الدائنة والموردون",
      type: "LIABILITY",
      category: "CURRENT_LIABILITIES",
    });

    const createdAccruals: any[] = [];
    const actorLabel = formatAuditUser(actor);
    const targetProjectId = ts.project_id || (ts.deployment_group as any)?.project_id || null;
    const targetProject = targetProjectId
      ? await tx.project.findUnique({ where: { id: targetProjectId }, select: { id: true, code: true } })
      : null;
    let projectCostSynced = false;

    for (const [vendorId, g] of vendorGroups.entries()) {
      const existing = await tx.manpowerVendorAccrual.findUnique({
        where: { groupTimesheetId_vendorId: { groupTimesheetId: ts.id, vendorId } },
      });
      if (existing) {
        throw mpFault(
          `Vendor AP accrual (${existing.code}) already exists for timesheet ${ts.code} and vendor ${vendorId}.`,
          409,
          "ACCRUAL_ALREADY_EXISTS"
        );
      }

      const vendor = await tx.client.findUnique({ where: { id: vendorId } });
      if (!vendor) throw mpFault(`Vendor ${vendorId} not found.`, 404, "VENDOR_NOT_FOUND");

      const vatAmount = roundHalala(g.subtotal * vatRate);
      const grossAmount = roundHalala(g.subtotal + vatAmount);
      const jvCode = await AccountingAutomationService.generateJvCode("JV-MPV", tx);

      const jvLines: any[] = [
        {
          accountId: accCogs.id,
          description: `Subcontracted Manpower Supply (${ts.code} — ${vendor.name})`,
          debit: g.subtotal,
          credit: 0,
        },
        ...(vatAmount > 0
          ? [
              {
                accountId: accInputVat.id,
                description: `Input VAT 15% on Subcontracted Labor (${ts.code})`,
                debit: vatAmount,
                credit: 0,
              },
            ]
          : []),
        {
          accountId: accAp.id,
          description: `AP Payable to Manpower Vendor ${vendor.name} (${ts.code})`,
          debit: 0,
          credit: grossAmount,
        },
      ];

      const jv = await tx.journalEntry.create({
        data: {
          code: jvCode,
          entryDate,
          referenceType: "MANPOWER_VENDOR_ACCRUAL",
          referenceId: `${ts.id}:${vendorId}`,
          description: `Outsourced Manpower AP Accrual — ${vendor.name} (${ts.code})`,
          status: "POSTED",
          totalDebit: grossAmount,
          totalCredit: grossAmount,
          lines: { create: jvLines },
        },
        include: { lines: { include: { account: true } } },
      });

      await applyAccountDelta(tx, accCogs.id, accCogs.type, g.subtotal, 0);
      if (vatAmount > 0) await applyAccountDelta(tx, accInputVat.id, accInputVat.type, vatAmount, 0);
      await applyAccountDelta(tx, accAp.id, accAp.type, 0, grossAmount);

      const accrual = await tx.manpowerVendorAccrual.create({
        data: {
          code: makeCode("MVA"),
          groupTimesheetId: ts.id,
          vendorId,
          projectId: targetProject?.id || null,
          stageId: (ts as any).stageId || null,
          workerCount: g.workerCount,
          totalRegularHours: g.regHours,
          totalOvertimeHours: g.otHours,
          subtotalAmount: g.subtotal,
          vatAmount,
          grossAmount,
          status: "ACCRUED",
          journalEntryId: jv.id,
          createdBy: actorLabel,
        },
        include: { vendor: { select: { id: true, code: true, name: true } } },
      });

      let projectCost: any = null;
      if (targetProject && g.subtotal > 0) {
        if (g.priorBurdenedCost > 0) {
          const existingTsPc = await tx.projectCost.findFirst({
            where: { projectId: targetProject.id, sourceKey: `MP-TS-${ts.id}` },
          });
          if (existingTsPc && existingTsPc.actualCost > 0) {
            const adjustedActual = roundHalala(Math.max(0, existingTsPc.actualCost - g.priorBurdenedCost));
            await tx.projectCost.update({
              where: { id: existingTsPc.id },
              data: { actualCost: adjustedActual },
            });
          }
        }

        const vendorPcSourceKey = `MP-VENDOR-AP-${accrual.id}`;
        const totalVendorHours = roundHalala(g.regHours + g.otHours);
        const effectiveUnitCost = totalVendorHours > 0 ? roundHalala(g.subtotal / totalVendorHours) : g.subtotal;
        const pcNotes = `Outsourced Manpower AP ${accrual.code} (${ts.code}, ${g.workerCount} worker(s), Reg ${g.regHours}h / OT ${g.otHours}h)`;
        const existingVendorPc = await tx.projectCost.findFirst({
          where: { projectId: targetProject.id, sourceKey: vendorPcSourceKey },
        });
        if (existingVendorPc) {
          projectCost = await tx.projectCost.update({
            where: { id: existingVendorPc.id },
            data: {
              stageId: (ts as any).stageId || existingVendorPc.stageId || null,
              quantity: totalVendorHours || 1,
              unitCost: effectiveUnitCost,
              actualCost: g.subtotal,
              supplier: vendor.name,
              reference: accrual.code,
              notes: pcNotes,
            },
          });
        } else {
          projectCost = await tx.projectCost.create({
            data: {
              code: makeCode("PC-MPV"),
              projectId: targetProject.id,
              stageId: (ts as any).stageId || null,
              category: "Manpower",
              description: `Subcontracted Manpower AP — ${vendor.name} (${ts.code})`,
              quantity: totalVendorHours || 1,
              unit: "hr",
              unitCost: effectiveUnitCost,
              estimatedCost: 0,
              actualCost: g.subtotal,
              supplier: vendor.name,
              reference: accrual.code,
              sourceModule: "MANPOWER",
              sourceKey: vendorPcSourceKey,
              notes: pcNotes,
            },
          });
        }
        projectCostSynced = true;
      }

      await logAudit(
        "CREATE",
        "ManpowerVendorAccrual",
        accrual.id,
        `Accrued outsourced labor AP ${accrual.code} for ${vendor.name}: Subtotal SAR ${g.subtotal.toFixed(2)}, VAT SAR ${vatAmount.toFixed(2)}, Gross SAR ${grossAmount.toFixed(2)}, GL ${jv.code}${projectCost ? `, ProjectCost ${projectCost.code}` : ""}`,
        actor,
        tx
      );
      createdAccruals.push({ accrual, journalEntry: jv, projectCost });
    }

    if (projectCostSynced && targetProject) {
      await recalculateCosts(tx, targetProject.id);
    }

    await tx.groupTimesheet.update({
      where: { id: ts.id },
      data: { vendorBillStatus: "ACCRUED" },
    });

    return createdAccruals;
  });
}

// ============================================================================
// WAVE M6: 2. GOSI MONTHLY REMITTANCE & SADAD PAYMENT (Dr 2070 / Cr 1010)
// ============================================================================

export async function listGosiRemittances() {
  return prisma.gosiRemittance.findMany({ orderBy: { periodMonth: "desc" }, take: 60 });
}

export async function createAndPayGosiRemittance(body: any, actor: any) {
  const periodMonth = String(body.periodMonth || "").trim();
  if (!/^\d{4}-\d{2}$/.test(periodMonth)) {
    throw mpFault("periodMonth must be in YYYY-MM format.", 400, "INVALID_PERIOD");
  }
  const scope = String(body.scope || "ALL").toUpperCase();
  const sadadReference = body.sadadReference ? String(body.sadadReference).trim() : null;
  const bankAccountId = body.bankAccountId ? String(body.bankAccountId).trim() : null;
  const entryDate = new Date(`${periodMonth}-28T12:00:00Z`);

  return withSerializableTransaction(async (tx) => {
    const existing = await tx.gosiRemittance.findUnique({ where: { periodMonth } });
    if (existing) {
      throw mpFault(
        `GOSI remittance for period ${periodMonth} has already been recorded (${existing.code}).`,
        409,
        "GOSI_ALREADY_REMITTED"
      );
    }

    await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    let employeeShare = body.employeeShare !== undefined ? roundHalala(Number(body.employeeShare)) : 0;
    let employerShare = body.employerShare !== undefined ? roundHalala(Number(body.employerShare)) : 0;
    let employeeCount = body.employeeCount !== undefined ? Number(body.employeeCount) : 0;

    // Auto-compute live GOSI liability across active employees when explicit amounts aren't passed
    if (employeeShare === 0 && employerShare === 0) {
      const scopeWhere =
        scope === "COMPANY"
          ? { personnelDomain: "COMPANY_EMPLOYEE" }
          : scope === "MANPOWER"
            ? { personnelDomain: "MANPOWER_WORKER", employmentType: "EMPLOYEE", sponsorshipType: "OWN_SPONSORSHIP" }
            : {
                OR: [
                  { personnelDomain: "COMPANY_EMPLOYEE" },
                  { personnelDomain: "MANPOWER_WORKER", employmentType: "EMPLOYEE", sponsorshipType: "OWN_SPONSORSHIP" },
                ],
              };

      const activeEmps = await tx.worker.findMany({
        where: { ...scopeWhere, status: { notIn: ["TERMINATED", "INACTIVE", "EXITED", "ARCHIVED"] } },
      });
      for (const w of activeEmps) {
        const basic = Number(w.base_salary || 0) > 0 ? Number(w.base_salary) : roundHalala(Number(w.hourly_rate || 0) * 176);
        const housing = w.allowanceEligible ? Number(w.housing_allowance || 0) : 0;
        const g = calculateSaudiGosi({
          employmentType: w.employmentType,
          isSaudiNational: w.isSaudiNational,
          nationality: w.nationality,
          basicSalary: basic,
          housingAllowance: housing,
        });
        if (g.totalGosi > 0) {
          employeeCount += 1;
          employeeShare = roundHalala(employeeShare + g.gosiEmployee);
          employerShare = roundHalala(employerShare + g.gosiEmployer);
        }
      }
    }

    const totalAmount = roundHalala(employeeShare + employerShare);
    if (totalAmount <= 0) {
      throw mpFault("Total GOSI remittance amount must be greater than zero.", 400, "ZERO_GOSI_AMOUNT");
    }

    const accGosi = await getOrCreateGlAccount(tx, {
      code: "2070",
      name: "GOSI Contributions Payable",
      nameAr: "مستحقات التأمينات الاجتماعية (GOSI)",
      type: "LIABILITY",
      category: "CURRENT_LIABILITIES",
    });
    const { ba, accCash } = await resolveManpowerBankAndCashAccount(tx, bankAccountId);

    const jvCode = await AccountingAutomationService.generateJvCode("JV-GOSI", tx);
    const actorLabel = formatAuditUser(actor);

    const jv = await tx.journalEntry.create({
      data: {
        code: jvCode,
        entryDate,
        referenceType: "GOSI_REMITTANCE",
        referenceId: periodMonth,
        description: `GOSI Monthly Statutory Remittance (${periodMonth})${sadadReference ? ` | SADAD ${sadadReference}` : ""}`,
        status: "POSTED",
        totalDebit: totalAmount,
        totalCredit: totalAmount,
        lines: {
          create: [
            {
              accountId: accGosi.id,
              description: `Clear GOSI Payable for ${periodMonth} (Emp ${employeeShare.toFixed(2)} + Empr ${employerShare.toFixed(2)})`,
              debit: totalAmount,
              credit: 0,
            },
            {
              accountId: accCash.id,
              description: `GOSI SADAD Payment (${periodMonth})`,
              debit: 0,
              credit: totalAmount,
            },
          ],
        },
      },
      include: { lines: { include: { account: true } } },
    });

    await applyAccountDelta(tx, accGosi.id, accGosi.type, totalAmount, 0);
    await applyAccountDelta(tx, accCash.id, accCash.type, 0, totalAmount);

    if (ba && bankAccountId) {
      await tx.bankAccount.update({
        where: { id: bankAccountId },
        data: { currentBalance: roundHalala(Number(ba.currentBalance || 0) - totalAmount) },
      });
    }

    const remittance = await tx.gosiRemittance.create({
      data: {
        code: makeCode("GOSI"),
        periodMonth,
        scope,
        employeeCount,
        employeeShare,
        employerShare,
        totalAmount,
        sadadReference,
        bankAccountId,
        journalEntryId: jv.id,
        status: "PAID",
        paidBy: actorLabel,
        paidAt: new Date(),
        notes: body.notes ? String(body.notes).trim() : null,
      },
    });

    await logAudit(
      "CREATE",
      "GosiRemittance",
      remittance.id,
      `Paid GOSI remittance ${remittance.code} (${periodMonth}): SAR ${totalAmount.toFixed(2)}, GL ${jv.code}`,
      actor,
      tx
    );

    return { remittance, journalEntry: jv };
  });
}

// ============================================================================
// WAVE M6: 3. KSA LABOR LAW FINAL SETTLEMENT ENGINE (EOSB Art. 84/85 + Art. 111)
// ============================================================================

export async function listFinalSettlements(workerId?: string) {
  return prisma.finalSettlement.findMany({
    where: workerId ? { workerId } : {},
    include: { worker: { select: { id: true, code: true, full_name: true, trade: true, status: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function createFinalSettlement(body: any, actor: any) {
  const workerId = String(body.workerId || "").trim();
  if (!workerId) throw mpFault("workerId is required.", 400);
  const terminationType = String(body.terminationType || "TERMINATION").toUpperCase();
  if (!["TERMINATION", "RESIGNATION", "CONTRACT_EXPIRY"].includes(terminationType)) {
    throw mpFault("terminationType must be TERMINATION, RESIGNATION, or CONTRACT_EXPIRY.", 400);
  }
  const lastWorkingDate = body.lastWorkingDate ? new Date(body.lastWorkingDate) : new Date();
  if (isNaN(lastWorkingDate.getTime())) throw mpFault("Invalid lastWorkingDate.", 400);

  return withSerializableTransaction(async (tx) => {
    const worker = await tx.worker.findUnique({
      where: { id: workerId },
      include: { loans: { where: { status: "ACTIVE", remainingBalance: { gt: 0 } } } },
    });
    if (!worker) throw mpFault("Worker not found.", 404);
    if (worker.status === "TERMINATED") {
      throw mpFault(`Worker ${worker.code} is already TERMINATED and cannot initiate another final settlement.`, 409, "WORKER_ALREADY_TERMINATED");
    }

    const existingOpen = await tx.finalSettlement.findFirst({
      where: { workerId, status: { in: ["DRAFT", "APPROVED", "PAID"] } },
    });
    if (existingOpen) {
      throw mpFault(
        `A final settlement (${existingOpen.code}, status ${existingOpen.status}) already exists for worker ${worker.code}.`,
        409,
        "SETTLEMENT_ALREADY_EXISTS"
      );
    }

    const base = Number(worker.base_salary || 0) > 0 ? Number(worker.base_salary) : roundHalala(Number(worker.hourly_rate || 0) * 176);
    const allowances =
      worker.allowanceEligible !== false
        ? roundHalala(
            Number(worker.housing_allowance || 0) +
              Number(worker.transportation_allowance || 0) +
              Number(worker.other_allowances || 0)
          )
        : 0;
    const monthlyWageBase = roundHalala(base + allowances);

    const eosb = calculateSaudiEosb({
      employmentType: worker.employmentType,
      hireDate: worker.hireDate || worker.createdAt,
      asOfDate: lastWorkingDate,
      monthlyWageBase,
    });
    const eosbAward =
      terminationType === "RESIGNATION" ? roundHalala(eosb.resignationAward) : roundHalala(eosb.fullTerminationAward);

    const unusedLeaveDays =
      body.unusedLeaveDays !== undefined ? Math.max(0, Number(body.unusedLeaveDays)) : Math.max(0, Number(worker.annualLeaveBalance || 0));
    const leaveEncashment = calculateLeaveSalary(monthlyWageBase, unusedLeaveDays, "ANNUAL");
    const pendingWages = roundHalala(Math.max(0, Number(body.pendingWages || 0)));
    const otherDeductions = roundHalala(Math.max(0, Number(body.otherDeductions || 0)));

    const totalActiveLoans = roundHalala(
      (worker.loans || []).reduce((s: number, l: any) => s + Number(l.remainingBalance || 0), 0)
    );
    const grossEntitlement = roundHalala(eosbAward + leaveEncashment + pendingWages);
    const loanOffset = roundHalala(Math.min(totalActiveLoans, Math.max(0, grossEntitlement - otherDeductions)));
    const netSettlement = roundHalala(Math.max(0, grossEntitlement - loanOffset - otherDeductions));

    const settlement = await tx.finalSettlement.create({
      data: {
        code: makeCode("EOSB"),
        workerId,
        terminationType,
        lastWorkingDate,
        yearsOfService: eosb.yearsOfService,
        monthlyWageBase,
        eosbAward,
        unusedLeaveDays,
        leaveEncashment,
        pendingWages,
        loanOffset,
        otherDeductions,
        netSettlement,
        status: "DRAFT",
        preparedByUserId: actor?.id || null,
        notes: body.notes ? String(body.notes).trim() : null,
      },
      include: { worker: { select: { id: true, code: true, full_name: true, trade: true } } },
    });

    await logAudit(
      "CREATE",
      "FinalSettlement",
      settlement.id,
      `Prepared Final Settlement ${settlement.code} (${terminationType}) for ${worker.code}: EOSB SAR ${eosbAward.toFixed(2)}, Leave SAR ${leaveEncashment.toFixed(2)}, Loan Offset SAR ${loanOffset.toFixed(2)}, Net SAR ${netSettlement.toFixed(2)}`,
      actor,
      tx
    );
    return settlement;
  });
}

export async function approveFinalSettlement(settlementId: string, actor: any) {
  return withSerializableTransaction(async (tx) => {
    const s = await tx.finalSettlement.findUnique({ where: { id: settlementId } });
    if (!s) throw mpFault("Final settlement not found.", 404);
    if (s.status !== "DRAFT") throw mpFault(`Settlement ${s.code} cannot be approved from status '${s.status}'.`, 409);
    if (s.preparedByUserId && actor?.id && s.preparedByUserId === actor.id) {
      throw mpFault(
        "Segregation of Duties violation: the preparer of a Final Settlement cannot self-approve it.",
        403,
        "SELF_APPROVAL_DENIED"
      );
    }

    const updated = await tx.finalSettlement.update({
      where: { id: s.id },
      data: {
        status: "APPROVED",
        approvedByUserId: actor?.id || null,
        approvedAt: new Date(),
      },
    });
    await logAudit("APPROVE", "FinalSettlement", updated.id, `Approved Final Settlement ${updated.code}`, actor, tx);
    return updated;
  });
}

export async function payFinalSettlement(settlementId: string, body: any, actor: any) {
  const bankAccountId = body?.bankAccountId ? String(body.bankAccountId).trim() : null;
  const entryDate = new Date();

  return withSerializableTransaction(async (tx) => {
    const s = await tx.finalSettlement.findUnique({
      where: { id: settlementId },
      include: { worker: { include: { loans: { where: { status: "ACTIVE", remainingBalance: { gt: 0 } }, orderBy: { createdAt: "asc" } } } } },
    });
    if (!s) throw mpFault("Final settlement not found.", 404);
    if (s.status !== "APPROVED") {
      throw mpFault(`Final settlement ${s.code} must be APPROVED before payment (current: ${s.status}).`, 409, "SETTLEMENT_NOT_APPROVED");
    }

    await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    const accEosb = await getOrCreateGlAccount(tx, {
      code: "2080",
      name: "End of Service Benefits (EOSB) Provision",
      nameAr: "مخصص مكافأة نهاية الخدمة",
      type: "LIABILITY",
      category: "NON_CURRENT_LIABILITIES",
    });
    const accCogs = await getOrCreateGlAccount(tx, {
      code: "5010",
      name: "Direct Operating & Mobilization Costs (COGS)",
      nameAr: "تكاليف التشغيل المباشرة والتجهيز",
      type: "EXPENSE",
      category: "COST_OF_GOODS_SOLD",
    });
    const accLoans = await getOrCreateGlAccount(tx, {
      code: "1250",
      name: "Employee Advances & Loans Receivable",
      nameAr: "سلف وقروض الموظفين",
      type: "ASSET",
      category: "CURRENT_ASSETS",
    });

    const rawLeaveAndWages = roundHalala(Number(s.leaveEncashment || 0) + Number(s.pendingWages || 0));
    const rawEosb = roundHalala(Number(s.eosbAward || 0));
    const rawOtherDed = roundHalala(Math.max(0, Number(s.otherDeductions || 0)));

    // Apply otherDeductions symmetrically (first against leave/wages, then against EOSB) so Debits === Credits ALWAYS
    const dedFromLeaveWages = roundHalala(Math.min(rawLeaveAndWages, rawOtherDed));
    const remOtherDed = roundHalala(rawOtherDed - dedFromLeaveWages);
    const dedFromEosb = roundHalala(Math.min(rawEosb, remOtherDed));

    const leaveAndWagesDebit = roundHalala(Math.max(0, rawLeaveAndWages - dedFromLeaveWages));
    const eosbDebit = roundHalala(Math.max(0, rawEosb - dedFromEosb));
    const totalDebit = roundHalala(eosbDebit + leaveAndWagesDebit);

    // Recompute live loan offset against current WorkerLoan balances so interim payroll recoveries never drift GL 1250
    const liveLoanBalance = roundHalala(
      (s.worker.loans || []).reduce((sum: number, ln: any) => sum + Number(ln.remainingBalance || 0), 0)
    );
    const loanCredit = roundHalala(Math.min(liveLoanBalance, totalDebit));
    const cashCredit = roundHalala(Math.max(0, totalDebit - loanCredit));

    const { ba, accCash } = await resolveManpowerBankAndCashAccount(tx, cashCredit > 0 ? bankAccountId : null);

    let jv: any = null;
    if (totalDebit > 0) {
      const jvCode = await AccountingAutomationService.generateJvCode("JV-EOSB", tx);
      const lines: any[] = [];
      if (eosbDebit > 0) {
        lines.push({
          accountId: accEosb.id,
          description: `EOSB Art. 84/85 Settlement (${s.code} — ${s.worker.full_name})`,
          debit: eosbDebit,
          credit: 0,
        });
      }
      if (leaveAndWagesDebit > 0) {
        lines.push({
          accountId: accCogs.id,
          description: `Unused Leave Encashment Art. 111 & Final Wages (${s.code})`,
          debit: leaveAndWagesDebit,
          credit: 0,
        });
      }
      if (loanCredit > 0) {
        lines.push({
          accountId: accLoans.id,
          description: `Loan Recovery Offset on Offboarding (${s.code})`,
          debit: 0,
          credit: loanCredit,
        });
      }
      if (cashCredit > 0) {
        lines.push({
          accountId: accCash.id,
          description: `Final Settlement Net Bank Payout (${s.code})`,
          debit: 0,
          credit: cashCredit,
        });
      }

      jv = await tx.journalEntry.create({
        data: {
          code: jvCode,
          entryDate,
          referenceType: "FINAL_SETTLEMENT",
          referenceId: s.id,
          description: `Employee Final Settlement ${s.code} — ${s.worker.full_name}`,
          status: "POSTED",
          totalDebit,
          totalCredit: roundHalala(loanCredit + cashCredit),
          lines: { create: lines },
        },
        include: { lines: { include: { account: true } } },
      });

      if (eosbDebit > 0) await applyAccountDelta(tx, accEosb.id, accEosb.type, eosbDebit, 0);
      if (leaveAndWagesDebit > 0) await applyAccountDelta(tx, accCogs.id, accCogs.type, leaveAndWagesDebit, 0);
      if (loanCredit > 0) await applyAccountDelta(tx, accLoans.id, accLoans.type, 0, loanCredit);
      if (cashCredit > 0) await applyAccountDelta(tx, accCash.id, accCash.type, 0, cashCredit);
    }

    // Offset active worker loans atomically
    let remOffset = loanCredit;
    for (const ln of s.worker.loans || []) {
      if (remOffset <= 0) break;
      const take = roundHalala(Math.min(remOffset, Number(ln.remainingBalance || 0)));
      if (take <= 0) continue;
      const nextRemaining = roundHalala(Math.max(0, Number(ln.remainingBalance || 0) - take));
      await tx.workerLoan.update({
        where: { id: ln.id },
        data: {
          recoveredAmount: roundHalala(Number(ln.recoveredAmount || 0) + take),
          remainingBalance: nextRemaining,
          status: nextRemaining <= 0 ? "RECOVERED" : "ACTIVE",
        },
      });
      remOffset = roundHalala(remOffset - take);
    }

    if (ba && bankAccountId && cashCredit > 0) {
      await tx.bankAccount.update({
        where: { id: bankAccountId },
        data: { currentBalance: roundHalala(Number(ba.currentBalance || 0) - cashCredit) },
      });
    }

    // Offboard worker & release active crew, fleet, and camp bed assignments
    await tx.worker.update({
      where: { id: s.workerId },
      data: { status: "TERMINATED", deploymentStatus: "DEMOBILIZED", annualLeaveBalance: 0 },
    });
    await tx.deploymentGroupWorker.updateMany({
      where: { worker_id: s.workerId, status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] } },
      data: { status: "DEMOBILIZED" },
    });
    await tx.workerAssignment.updateMany({
      where: { worker_id: s.workerId, status: { in: ["ACTIVE", "Active", "ASSIGNED", "MOBILIZED"] } },
      data: { status: "ENDED" },
    });
    await tx.equipmentAssignment.updateMany({
      where: { operatorWorkerId: s.workerId, status: { in: ["ACTIVE", "Active"] } },
      data: { status: "RETURNED", endDate: new Date() },
    });
    const activeBeds = await tx.campBedAssignment.findMany({
      where: { workerId: s.workerId, status: "ACTIVE" },
      select: { id: true, roomId: true },
    });
    if (activeBeds.length > 0) {
      await tx.campBedAssignment.updateMany({
        where: { id: { in: activeBeds.map((b) => b.id) } },
        data: { status: "CHECKED_OUT", checkOutDate: new Date() },
      });
      for (const roomId of Array.from(new Set(activeBeds.map((b) => b.roomId)))) {
        const room = await tx.campRoom.findUnique({ where: { id: roomId } });
        if (room && room.status !== "MAINTENANCE") {
          const remaining = await tx.campBedAssignment.count({ where: { roomId, status: "ACTIVE" } });
          await tx.campRoom.update({
            where: { id: roomId },
            data: { status: remaining === 0 ? "AVAILABLE" : remaining >= room.capacity ? "FULL" : "PARTIAL" },
          });
        }
      }
    }

    const paid = await tx.finalSettlement.update({
      where: { id: s.id },
      data: {
        status: "PAID",
        loanOffset: loanCredit,
        netSettlement: cashCredit,
        bankAccountId,
        journalEntryId: jv?.id || null,
        paidAt: new Date(),
      },
    });

    await logAudit(
      "PAY",
      "FinalSettlement",
      paid.id,
      `Paid Final Settlement ${paid.code} for ${s.worker.code}: Net SAR ${cashCredit.toFixed(2)}, Loan Offset SAR ${loanCredit.toFixed(2)}, GL ${jv?.code || "N/A"}`,
      actor,
      tx
    );

    return { settlement: paid, journalEntry: jv };
  });
}

// ============================================================================
// WAVE M7: 4. LABOR ACCOMMODATION CAMPS & BED ROSTER
// ============================================================================

export async function listCampsWithOccupancy() {
  const camps = await prisma.accommodationCamp.findMany({
    include: {
      rooms: {
        include: {
          assignments: {
            where: { status: "ACTIVE" },
            include: { worker: { select: { id: true, code: true, full_name: true, trade: true, nationality: true } } },
          },
        },
        orderBy: { roomNumber: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return camps.map((c) => {
    const totalRoomCapacity = c.rooms.reduce((s, r) => s + Number(r.capacity || 0), 0);
    const effectiveCapacity = totalRoomCapacity > 0 ? totalRoomCapacity : Number(c.capacity || 0);
    const occupiedBeds = c.rooms.reduce((s, r) => s + r.assignments.length, 0);
    const occupancyPct = effectiveCapacity > 0 ? Math.round((occupiedBeds / effectiveCapacity) * 100) : 0;
    return {
      ...c,
      effectiveCapacity,
      occupiedBeds,
      availableBeds: Math.max(0, effectiveCapacity - occupiedBeds),
      occupancyPct,
    };
  });
}

export async function createCamp(body: any, actor: any) {
  const name = String(body.name || "").trim();
  const location = String(body.location || "").trim();
  if (!name || !location) throw mpFault("Camp name and location are required.", 400);

  const camp = await prisma.accommodationCamp.create({
    data: {
      code: body.code ? String(body.code).trim() : makeCode("CMP"),
      name,
      location,
      campManager: body.campManager ? String(body.campManager).trim() : null,
      capacity: Math.max(0, parseInt(body.capacity) || 0),
      dailyRatePerBed: roundHalala(Math.max(0, Number(body.dailyRatePerBed || 0))),
      cateringDailyRate: roundHalala(Math.max(0, Number(body.cateringDailyRate || 0))),
      notes: body.notes ? String(body.notes).trim() : null,
    },
  });
  await logAudit("CREATE", "AccommodationCamp", camp.id, `Created labor camp ${camp.code} (${camp.name})`, actor);
  return camp;
}

export async function addCampRoom(campId: string, body: any, actor: any) {
  const roomNumber = String(body.roomNumber || "").trim();
  const capacity = Math.max(1, parseInt(body.capacity) || 4);
  if (!roomNumber) throw mpFault("roomNumber is required.", 400);

  const camp = await prisma.accommodationCamp.findUnique({ where: { id: campId } });
  if (!camp) throw mpFault("Camp not found.", 404);

  const existing = await prisma.campRoom.findUnique({
    where: { campId_roomNumber: { campId, roomNumber } },
  });
  if (existing) throw mpFault(`Room ${roomNumber} already exists in camp ${camp.name}.`, 409, "DUPLICATE_ROOM");

  const room = await prisma.campRoom.create({
    data: {
      campId,
      roomNumber,
      building: body.building ? String(body.building).trim() : null,
      capacity,
      status: "AVAILABLE",
    },
  });

  // Update camp aggregate capacity
  const allRooms = await prisma.campRoom.findMany({ where: { campId } });
  const totalCap = allRooms.reduce((s, r) => s + r.capacity, 0);
  await prisma.accommodationCamp.update({ where: { id: campId }, data: { capacity: totalCap } });
  await logAudit("CREATE", "CampRoom", room.id, `Added Room ${roomNumber} (cap ${capacity}) to ${camp.name}`, actor);
  return room;
}

export async function checkInWorkerToCamp(roomId: string, body: any, actor: any) {
  const workerId = String(body.workerId || "").trim();
  if (!workerId) throw mpFault("workerId is required.", 400);

  return withSerializableTransaction(async (tx) => {
    const room = await tx.campRoom.findUnique({
      where: { id: roomId },
      include: { camp: true, assignments: { where: { status: "ACTIVE" } } },
    });
    if (!room) throw mpFault("Camp room not found.", 404);
    if (room.status === "MAINTENANCE") throw mpFault(`Room ${room.roomNumber} is under maintenance.`, 409);

    const worker = await tx.worker.findUnique({ where: { id: workerId } });
    if (!worker) throw mpFault("Worker not found.", 404);

    const existingActive = await tx.campBedAssignment.findFirst({
      where: { workerId, status: "ACTIVE" },
      include: { room: { include: { camp: true } } },
    });
    if (existingActive) {
      throw mpFault(
        `Worker ${worker.full_name} is already checked in at ${existingActive.room.camp.name} - Room ${existingActive.room.roomNumber}. Check out first.`,
        409,
        "WORKER_ALREADY_HOUSED"
      );
    }

    if (room.assignments.length >= room.capacity) {
      throw mpFault(
        `Room ${room.roomNumber} in ${room.camp.name} is at full capacity (${room.assignments.length}/${room.capacity}).`,
        409,
        "ROOM_AT_CAPACITY"
      );
    }

    const assignment = await tx.campBedAssignment.create({
      data: {
        campId: room.campId,
        roomId: room.id,
        workerId,
        bedNumber: body.bedNumber ? String(body.bedNumber).trim() : `Bed-${room.assignments.length + 1}`,
        checkInDate: body.checkInDate ? new Date(body.checkInDate) : new Date(),
        status: "ACTIVE",
        notes: body.notes ? String(body.notes).trim() : null,
      },
      include: {
        worker: { select: { id: true, code: true, full_name: true, trade: true } },
        room: { include: { camp: true } },
      },
    });

    const nextCount = room.assignments.length + 1;
    await tx.campRoom.update({
      where: { id: room.id },
      data: { status: nextCount >= room.capacity ? "FULL" : "AVAILABLE" },
    });
    await tx.worker.update({
      where: { id: workerId },
      data: { accommodation_location: `${room.camp.name} - Room ${room.roomNumber}` },
    });

    await logAudit(
      "CREATE",
      "CampBedAssignment",
      assignment.id,
      `Checked in ${worker.code} to ${room.camp.name} Room ${room.roomNumber}`,
      actor,
      tx
    );
    return assignment;
  });
}

export async function checkOutWorkerFromCamp(assignmentId: string, actor: any) {
  return withSerializableTransaction(async (tx) => {
    const asg = await tx.campBedAssignment.findUnique({
      where: { id: assignmentId },
      include: { room: { include: { camp: true } }, worker: true },
    });
    if (!asg) throw mpFault("Camp bed assignment not found.", 404);
    if (asg.status !== "ACTIVE") throw mpFault("Bed assignment is already checked out.", 409);

    const updated = await tx.campBedAssignment.update({
      where: { id: asg.id },
      data: { status: "CHECKED_OUT", checkOutDate: new Date() },
    });
    await tx.campRoom.update({ where: { id: asg.roomId }, data: { status: "AVAILABLE" } });
    await tx.worker.update({ where: { id: asg.workerId }, data: { accommodation_location: null } });

    await logAudit(
      "UPDATE",
      "CampBedAssignment",
      updated.id,
      `Checked out ${asg.worker.code} from ${asg.room.camp.name} Room ${asg.room.roomNumber}`,
      actor,
      tx
    );
    return updated;
  });
}

export async function postCampCostAllocationToProject(body: any, actor: any) {
  const campId = String(body.campId || "").trim();
  const projectId = String(body.projectId || "").trim();
  const days = Math.max(1, parseInt(body.days) || 30);
  const periodLabel = String(body.periodLabel || new Date().toISOString().slice(0, 7)).trim();
  if (!campId || !projectId) throw mpFault("campId and projectId are required.", 400);

  return withSerializableTransaction(async (tx) => {
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);
    const camp = await tx.accommodationCamp.findUnique({ where: { id: campId } });
    if (!camp) throw mpFault("Camp not found.", 404);
    const project = await tx.project.findUnique({ where: { id: projectId } });
    if (!project) throw mpFault("Project not found.", 404);

    // Find active housed workers currently deployed on this project
    const activeBeds = await tx.campBedAssignment.findMany({
      where: { campId, status: "ACTIVE" },
      select: { workerId: true },
    });
    const housedIds = activeBeds.map((b) => b.workerId);
    const deployedOnProject = housedIds.length
      ? await tx.deploymentGroupWorker.count({
          where: {
            worker_id: { in: housedIds },
            status: "ACTIVE",
            deployment_group: { project_id: projectId },
          },
        })
      : 0;

    const headcount = body.headcountOverride ? Math.max(1, parseInt(body.headcountOverride)) : deployedOnProject;
    if (headcount <= 0) {
      throw mpFault("No housed workers from this camp are currently deployed on the target project.", 400, "NO_HOUSED_PROJECT_WORKERS");
    }

    const dailyTotalRate = roundHalala(Number(camp.dailyRatePerBed || 0) + Number(camp.cateringDailyRate || 0));
    const mandays = headcount * days;
    const totalCost = roundHalala(mandays * dailyTotalRate);
    const sourceKey = `CAMP-${camp.id}-${projectId}-${periodLabel}`;

    const existing = await tx.projectCost.findFirst({ where: { sourceKey } });
    if (existing) {
      throw mpFault(`Camp cost allocation for ${periodLabel} has already been posted (${existing.code}).`, 409, "CAMP_COST_ALREADY_POSTED");
    }

    const pc = await tx.projectCost.create({
      data: {
        code: makeCode("PC-CMP"),
        projectId,
        stageId: body.stageId || null,
        category: "Manpower",
        description: `Camp & Catering Allocation — ${camp.name} (${periodLabel}, ${headcount} workers × ${days}d)`,
        quantity: mandays,
        unit: "man-day",
        unitCost: dailyTotalRate,
        estimatedCost: 0,
        actualCost: totalCost,
        supplier: camp.name,
        reference: `${camp.code}/${periodLabel}`,
        sourceModule: "MANPOWER",
        sourceKey,
      },
    });
    await recalculateCosts(tx, projectId);
    await logAudit("CREATE", "ProjectCost", pc.id, `Allocated camp cost SAR ${totalCost.toFixed(2)} (${camp.code} -> ${project.code})`, actor, tx);
    return { projectCost: pc, headcount, mandays, dailyTotalRate, totalCost };
  });
}

// ============================================================================
// WAVE M7: 5. WORKER 360° PROFILE AGGREGATOR
// ============================================================================

export async function getWorker360Profile(workerId: string) {
  const worker = await prisma.worker.findUnique({
    where: { id: workerId },
    include: {
      certifications: { orderBy: { expiryDate: "asc" } },
      assignments: {
        include: {
          deployment_group: { select: { id: true, code: true, name: true, site_location: true, status: true } },
          Project: { select: { id: true, code: true, title: true } },
        },
        orderBy: { start_date: "desc" },
        take: 15,
      },
      group_timesheet_workers: {
        include: {
          group_timesheet: { select: { id: true, code: true, period_start: true, period_end: true, status: true, payrollStatus: true, billingStatus: true } },
        },
        orderBy: { created_at: "desc" },
        take: 15,
      },
      Payslip: {
        include: { batch: { select: { id: true, code: true, name: true, status: true, createdAt: true } } },
        orderBy: { createdAt: "desc" },
        take: 12,
      },
      loans: { orderBy: { createdAt: "desc" }, take: 10 },
      leaveRequests: { orderBy: { startDate: "desc" }, take: 10 },
      finalSettlements: { orderBy: { createdAt: "desc" }, take: 5 },
      campBedAssignments: {
        where: { status: "ACTIVE" },
        include: { room: { include: { camp: true } } },
        take: 1,
      },
    },
  });
  if (!worker) throw mpFault("Worker not found.", 404);

  const complianceGate = await evaluateWorkerComplianceGate(prisma, workerId, new Date(), { requireExpiryDates: true });
  const base = Number(worker.base_salary || 0) > 0 ? Number(worker.base_salary) : roundHalala(Number(worker.hourly_rate || 0) * 176);
  const allowances =
    worker.allowanceEligible !== false
      ? roundHalala(
          Number(worker.housing_allowance || 0) +
            Number(worker.transportation_allowance || 0) +
            Number(worker.other_allowances || 0)
        )
      : 0;
  const eosbForecast = calculateSaudiEosb({
    employmentType: worker.employmentType,
    hireDate: worker.hireDate || worker.createdAt,
    monthlyWageBase: roundHalala(base + allowances),
  });

  const activeCampBed = worker.campBedAssignments?.[0] || null;
  const activeLoanBalance = roundHalala(
    (worker.loans || []).filter((l) => l.status === "ACTIVE").reduce((s, l) => s + Number(l.remainingBalance || 0), 0)
  );

  return {
    worker,
    complianceGate,
    activeCampBed,
    activeLoanBalance,
    eosbForecast,
  };
}

// ============================================================================
// WAVE M7: 6. BILINGUAL EN/AR FIELD PDFs (GATE PASS BADGE & DEPLOYMENT LETTER)
// ============================================================================

export async function renderWorkerGatePassBadgePdf(workerId: string): Promise<{ pdf: Buffer; filename: string }> {
  const profile = await getWorker360Profile(workerId);
  const w: any = profile.worker;
  const activeAsg = w.assignments?.find((a: any) => ["ACTIVE", "MOBILIZED"].includes(a.status)) || w.assignments?.[0];
  const campText = profile.activeCampBed
    ? `${profile.activeCampBed.room.camp.name} / Room ${profile.activeCampBed.room.roomNumber}`
    : w.accommodation_location || "—";

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" />
<style>
  body { font-family: Arial, Tahoma, sans-serif; margin: 28px; color: #0f172a; }
  .card { border: 2px solid #312e81; border-radius: 14px; padding: 24px; max-width: 680px; margin: 0 auto; }
  .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #e2e8f0; padding-bottom: 14px; margin-bottom: 18px; }
  .brand { font-size: 18px; font-weight: 800; color: #312e81; }
  .ar { direction: rtl; font-weight: 700; color: #475569; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .pass { background: #dcfce7; color: #166534; }
  .block { background: #fee2e2; color: #991b1b; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  td { padding: 8px 10px; border-bottom: 1px solid #f1f5f9; }
  td.lbl { color: #64748b; font-weight: 700; width: 32%; }
  .ftr { margin-top: 22px; display: flex; justify-content: space-between; font-size: 11px; color: #64748b; }
</style></head>
<body>
  <div class="card">
    <div class="hdr">
      <div>
        <div class="brand">GCM — SITE GATE PASS &amp; WORKER ID</div>
        <div style="font-size:12px;color:#64748b;">Gulf Contracting &amp; Manpower Co. (Yanbu / Jubail KSA)</div>
      </div>
      <div class="ar">تصريح دخول موقع وبطاقة عامل</div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <div>
        <div style="font-size:20px;font-weight:800;">${escapeHtml(w.full_name)}</div>
        <div style="font-size:12px;color:#4f46e5;font-weight:700;">${escapeHtml(w.code)} • ${escapeHtml(w.trade || "Craftsman")}</div>
      </div>
      <span class="badge ${profile.complianceGate.status === "PASSED" ? "pass" : "block"}">
        KSA COMPLIANCE: ${escapeHtml(profile.complianceGate.status)}
      </span>
    </div>
    <table>
      <tr><td class="lbl">Iqama / National ID • الإقامة</td><td>${escapeHtml(w.iqama_number || "—")} (Exp: ${w.iqama_expiry ? new Date(w.iqama_expiry).toISOString().slice(0, 10) : "—"})</td></tr>
      <tr><td class="lbl">Nationality &amp; Sponsorship • الجنسية والكفالة</td><td>${escapeHtml(w.nationality || "—")} • ${escapeHtml(w.sponsorshipType || "OWN_SPONSORSHIP")}</td></tr>
      <tr><td class="lbl">Assigned Site / Crew • الموقع والفرقة</td><td>${escapeHtml(activeAsg?.deployment_group?.name || activeAsg?.Project?.title || "Pool / Bench")} (${escapeHtml(activeAsg?.deployment_group?.site_location || "KSA")})</td></tr>
      <tr><td class="lbl">Camp &amp; Room • السكن والغرفة</td><td>${escapeHtml(campText)}</td></tr>
      <tr><td class="lbl">Blood Group &amp; Emergency • فصيلة الدم والطوارئ</td><td>${escapeHtml(w.blood_group || "—")} • ${escapeHtml(w.emergency_contact_phone || w.phone || "—")}</td></tr>
    </table>
    <div class="ftr">
      <span>Issued: ${new Date().toISOString().slice(0, 10)}</span>
      <span>Authorized by HSE &amp; Manpower Operations • معتمد من السلامة والتشغيل</span>
    </div>
  </div>
</body></html>`;

  const pdf = await generatePdfFromHtml(html);
  return { pdf, filename: `GatePass-${w.code}.pdf` };
}

export async function renderDeploymentLetterPdf(workerId: string): Promise<{ pdf: Buffer; filename: string }> {
  const profile = await getWorker360Profile(workerId);
  const w: any = profile.worker;
  const activeAsg = w.assignments?.find((a: any) => ["ACTIVE", "MOBILIZED"].includes(a.status)) || w.assignments?.[0];

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" />
<style>
  body { font-family: Arial, Tahoma, sans-serif; margin: 36px; color: #0f172a; line-height: 1.55; }
  .hdr { display: flex; justify-content: space-between; border-bottom: 3px solid #312e81; padding-bottom: 12px; margin-bottom: 24px; }
  h1 { font-size: 18px; margin: 0; color: #312e81; }
  .ar { direction: rtl; font-size: 16px; font-weight: 700; color: #312e81; }
  table { width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f8fafc; font-weight: 700; }
  .sigs { margin-top: 48px; display: flex; justify-content: space-between; }
  .sig { width: 42%; border-top: 1px solid #64748b; padding-top: 6px; font-size: 12px; }
</style></head>
<body>
  <div class="hdr">
    <div>
      <h1>OFFICIAL MANPOWER DEPLOYMENT LETTER</h1>
      <div style="font-size:12px;color:#64748b;">Gulf Contracting &amp; Manpower Co. (GCM) — KSA</div>
    </div>
    <div class="ar">خطاب توجيه ومباشرة عمل ميداني</div>
  </div>
  <p>Date: <strong>${new Date().toISOString().slice(0, 10)}</strong> &nbsp;|&nbsp; Ref: <strong>DEP-${escapeHtml(w.code)}</strong></p>
  <p>This certifies that the below personnel is formally cleared and deployed under GCM Manpower Logistics in compliance with Saudi Labor Law, GOSI, and site HSE protocols.</p>
  <table>
    <tr><th>Worker Name / الاسم</th><td>${escapeHtml(w.full_name)} (${escapeHtml(w.code)})</td></tr>
    <tr><th>Iqama / ID / رقم الإقامة</th><td>${escapeHtml(w.iqama_number || "—")}</td></tr>
    <tr><th>Trade &amp; Skill / المهنة</th><td>${escapeHtml(w.trade || "—")} (${escapeHtml(w.skill_level || "SKILLED")})</td></tr>
    <tr><th>Sponsorship / الكفالة</th><td>${escapeHtml(w.sponsorshipType || "OWN_SPONSORSHIP")}</td></tr>
    <tr><th>Assigned Crew / Project / المشروع</th><td>${escapeHtml(activeAsg?.deployment_group?.name || activeAsg?.Project?.title || "Active Assignment")}</td></tr>
    <tr><th>Site Location / الموقع</th><td>${escapeHtml(activeAsg?.deployment_group?.site_location || "KSA Industrial Site")}</td></tr>
    <tr><th>KSA Compliance Gate / حالة الامتثال</th><td>${escapeHtml(profile.complianceGate.status)}</td></tr>
  </table>
  <div class="sigs">
    <div class="sig"><strong>Manpower Operations Manager</strong><br/>مدير عمليات القوى العاملة</div>
    <div class="sig"><strong>Site HSE / Client Representative</strong><br/>ممثل السلامة والموقع</div>
  </div>
</body></html>`;

  const pdf = await generatePdfFromHtml(html);
  return { pdf, filename: `DeploymentLetter-${w.code}.pdf` };
}
