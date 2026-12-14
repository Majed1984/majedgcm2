import { logAudit, roundHalala } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";

/**
 * SOCPA Fleet General Ledger Posting Engine (Wave F4)
 *
 * Enforces:
 * - AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx) (423 if period locked)
 * - Idempotency via JournalEntry.@@unique([referenceType, referenceId])
 * - Exact 2-decimal Saudi Halala balancing (debit === credit)
 * - Automatic Account.balance maintenance using debit-normal (ASSET/EXPENSE) vs credit-normal rules
 */

const FLEET_COA = {
  CASH_BANK: {
    code: "1010",
    name: "Cash and Bank Balances",
    nameAr: "النقدية والأرصدة لدى البنوك",
    type: "ASSET",
    category: "CURRENT_ASSETS",
  },
  INVENTORY: {
    code: "1300",
    name: "Inventory & Materials In-Transit",
    nameAr: "المخزون والمواد في الطريق",
    type: "ASSET",
    category: "CURRENT_ASSETS",
  },
  ACCUM_DEPREC_FLEET: {
    code: "1590",
    name: "Accumulated Depreciation — Heavy Fleet & Plant",
    nameAr: "مجمع إهلاك أسطول المعدات والآليات الثقيلة",
    type: "ASSET",
    category: "NON_CURRENT",
  },
  ACCOUNTS_PAYABLE: {
    code: "2010",
    name: "Accounts Payable / GRNI Clearing",
    nameAr: "الموردون والذمم الدائنة / حساب وسيط استلام البضائع",
    type: "LIABILITY",
    category: "CURRENT_LIABILITIES",
  },
  DIRECT_COGS: {
    code: "5010",
    name: "Direct Operating & Mobilization Costs (COGS)",
    nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)",
    type: "EXPENSE",
    category: "COGS",
  },
  INTERNAL_FLEET_RECOVERY: {
    code: "5090",
    name: "Internal Fleet & Plant Cost Recovery",
    nameAr: "استرداد تكاليف الأسطول والمعدات الداخلية",
    type: "EXPENSE",
    category: "COGS",
  },
  FLEET_MAINTENANCE_EXP: {
    code: "6030",
    name: "Fleet Workshop Maintenance & Spare Parts Expense",
    nameAr: "مصروفات صيانة الورش وقطع غيار المعدات",
    type: "EXPENSE",
    category: "OPEX",
  },
  FLEET_DEPRECIATION_EXP: {
    code: "6080",
    name: "Heavy Fleet & Machinery Depreciation Expense",
    nameAr: "مصروف إهلاك المعدات والآليات الثقيلة",
    type: "EXPENSE",
    category: "OPEX",
  },
} as const;

type CoaMeta = (typeof FLEET_COA)[keyof typeof FLEET_COA];

async function ensureFleetAccount(tx: any, meta: CoaMeta) {
  let account = await tx.account.findUnique({ where: { code: meta.code } });
  if (!account) {
    account = await tx.account.create({
      data: {
        code: meta.code,
        name: meta.name,
        nameAr: meta.nameAr,
        type: meta.type,
        category: meta.category,
        currency: "SAR",
        balance: 0,
        isActive: true,
      },
    });
  } else if (!account.isActive) {
    throw Object.assign(
      new Error(`GL_ACCOUNT_INACTIVE: SOCPA account ${meta.code} (${meta.name}) is inactive.`),
      { statusCode: 400, code: "GL_ACCOUNT_INACTIVE" }
    );
  }
  return account;
}

async function applyAccountDelta(tx: any, account: { id: string; type: string }, debit: number, credit: number) {
  const isDebitNormal = account.type === "ASSET" || account.type === "EXPENSE";
  const delta = roundHalala(isDebitNormal ? debit - credit : credit - debit);
  if (delta === 0) return;
  await tx.account.update({
    where: { id: account.id },
    data: {
      balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) },
    },
  });
}

async function postTwoLineFleetJournal(
  tx: any,
  params: {
    jvPrefix: string;
    referenceType: string;
    referenceId: string;
    entryDate: Date;
    amount: number;
    description: string;
    debitAccountMeta: CoaMeta;
    creditAccountMeta: CoaMeta;
    debitLineDesc: string;
    creditLineDesc: string;
    actor: any;
  }
) {
  const amount = roundHalala(params.amount);
  if (amount <= 0) return null;

  const existing = await tx.journalEntry.findUnique({
    where: {
      referenceType_referenceId: {
        referenceType: params.referenceType,
        referenceId: params.referenceId,
      },
    },
    include: { lines: { include: { account: true } } },
  });
  if (existing) return existing;

  // Enforce SOCPA Period Lock before writing GL rows
  try {
    await AccountingAutomationService.assertAccountingPeriodOpen(params.entryDate, tx);
  } catch (err: any) {
    err.statusCode = err.httpStatus || 423;
    throw err;
  }

  const [debitAccount, creditAccount] = await Promise.all([
    ensureFleetAccount(tx, params.debitAccountMeta),
    ensureFleetAccount(tx, params.creditAccountMeta),
  ]);

  const jvCode = await AccountingAutomationService.generateJvCode(params.jvPrefix, tx);

  const entry = await tx.journalEntry.create({
    data: {
      code: jvCode,
      entryDate: params.entryDate,
      description: params.description,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      status: "POSTED",
      totalDebit: amount,
      totalCredit: amount,
      lines: {
        create: [
          {
            accountId: debitAccount.id,
            debit: amount,
            credit: 0,
            description: params.debitLineDesc,
          },
          {
            accountId: creditAccount.id,
            debit: 0,
            credit: amount,
            description: params.creditLineDesc,
          },
        ],
      },
    },
    include: { lines: { include: { account: true } } },
  });

  await applyAccountDelta(tx, debitAccount, amount, 0);
  await applyAccountDelta(tx, creditAccount, 0, amount);

  await logAudit(
    "CREATE",
    "JournalEntry",
    entry.id,
    `Posted Fleet GL ${entry.code} (${params.referenceType}): SAR ${amount.toFixed(2)} (Dr ${debitAccount.code} / Cr ${creditAccount.code})`,
    params.actor,
    tx
  );

  return entry;
}

/**
 * 1. Workshop Internal Spare Parts Issue:
 *    Dr 6030 Fleet Workshop Maintenance & Spare Parts Expense
 *    Cr 1300 Inventory & Materials
 */
export async function postWorkshopSparePartsGl(
  tx: any,
  params: {
    partIssueId: string;
    partIssueCode: string;
    workOrderCode: string;
    equipmentCode: string;
    materialName: string;
    quantity: number;
    amount: number;
    entryDate: Date;
    actor: any;
  }
) {
  return postTwoLineFleetJournal(tx, {
    jvPrefix: "JV-FLTP",
    referenceType: "FLEET_PART_ISSUE",
    referenceId: params.partIssueId,
    entryDate: params.entryDate,
    amount: params.amount,
    description: `Fleet Workshop Spare Parts ${params.partIssueCode} — WO ${params.workOrderCode} (${params.equipmentCode}: ${params.quantity} × ${params.materialName})`,
    debitAccountMeta: FLEET_COA.FLEET_MAINTENANCE_EXP,
    creditAccountMeta: FLEET_COA.INVENTORY,
    debitLineDesc: `Debit 6030 Fleet Maint Expense: ${params.materialName} issued to ${params.equipmentCode} (${params.workOrderCode})`,
    creditLineDesc: `Credit 1300 Inventory: Spare parts stock issued (${params.partIssueCode})`,
    actor: params.actor,
  });
}

/**
 * 2. Fleet Fuel Consumption:
 *    - YARD_STOCK:       Dr 5010 Direct Operating Fuel / Cr 1300 Inventory
 *    - EXTERNAL_STATION: Dr 5010 Direct Operating Fuel / Cr 2010 Accounts Payable
 */
export async function postFleetFuelGl(
  tx: any,
  params: {
    fuelLogId: string;
    fuelLogCode: string;
    equipmentCode: string;
    sourceType: "YARD_STOCK" | "EXTERNAL_STATION" | string;
    liters: number;
    amount: number;
    entryDate: Date;
    actor: any;
  }
) {
  const isYard = String(params.sourceType || "").toUpperCase() === "YARD_STOCK";
  return postTwoLineFleetJournal(tx, {
    jvPrefix: "JV-FLTF",
    referenceType: "FLEET_FUEL",
    referenceId: params.fuelLogId,
    entryDate: params.entryDate,
    amount: params.amount,
    description: `Fleet Fuel Refill ${params.fuelLogCode} (${isYard ? "Yard Tank" : "External Station"}) — ${params.equipmentCode} (${params.liters} L)`,
    debitAccountMeta: FLEET_COA.DIRECT_COGS,
    creditAccountMeta: isYard ? FLEET_COA.INVENTORY : FLEET_COA.ACCOUNTS_PAYABLE,
    debitLineDesc: `Debit 5010 Direct Operating Fuel: ${params.liters}L dispensed to ${params.equipmentCode}`,
    creditLineDesc: isYard
      ? `Credit 1300 Inventory: Diesel stock dispensed from Yard Tank (${params.fuelLogCode})`
      : `Credit 2010 Accounts Payable: External station fuel refill (${params.fuelLogCode})`,
    actor: params.actor,
  });
}

export async function reverseFleetFuelGl(
  tx: any,
  params: {
    fuelLogId: string;
    fuelLogCode: string;
    equipmentCode: string;
    sourceType: "YARD_STOCK" | "EXTERNAL_STATION" | string;
    liters: number;
    amount: number;
    entryDate: Date;
    actor: any;
  }
) {
  const isYard = String(params.sourceType || "").toUpperCase() === "YARD_STOCK";
  return postTwoLineFleetJournal(tx, {
    jvPrefix: "JV-FLTF-REV",
    referenceType: "FLEET_FUEL_REVERSAL",
    referenceId: params.fuelLogId,
    entryDate: params.entryDate,
    amount: params.amount,
    description: `Reversal of Fleet Fuel Refill ${params.fuelLogCode} (${isYard ? "Yard Tank" : "External Station"}) — ${params.equipmentCode} (${params.liters} L)`,
    debitAccountMeta: isYard ? FLEET_COA.INVENTORY : FLEET_COA.ACCOUNTS_PAYABLE,
    creditAccountMeta: FLEET_COA.DIRECT_COGS,
    debitLineDesc: isYard
      ? `Debit 1300 Inventory: Restore reversed yard fuel (${params.fuelLogCode})`
      : `Debit 2010 Accounts Payable: Reversal of fuel accrual (${params.fuelLogCode})`,
    creditLineDesc: `Credit 5010 Direct Operating Fuel: Reversal of ${params.liters}L dispensed to ${params.equipmentCode}`,
    actor: params.actor,
  });
}

/**
 * 3. Internal Project Plant Recharge (Consolidated Plant Timesheet Approval):
 *    Dr 5010 Direct Project Plant Cost
 *    Cr 5090 Internal Fleet Cost Recovery
 */
export async function postInternalPlantRechargeGl(
  tx: any,
  params: {
    timesheetId: string;
    timesheetCode: string;
    equipmentCode: string;
    projectCode: string;
    amount: number;
    entryDate: Date;
    actor: any;
  }
) {
  return postTwoLineFleetJournal(tx, {
    jvPrefix: "JV-FLTR",
    referenceType: "FLEET_TIMESHEET_RECHARGE",
    referenceId: params.timesheetId,
    entryDate: params.entryDate,
    amount: params.amount,
    description: `Internal Fleet Plant Recharge ${params.timesheetCode} — ${params.equipmentCode} to Project ${params.projectCode}`,
    debitAccountMeta: FLEET_COA.DIRECT_COGS,
    creditAccountMeta: FLEET_COA.INTERNAL_FLEET_RECOVERY,
    debitLineDesc: `Debit 5010 Project Direct Plant Cost (${params.projectCode} / ${params.timesheetCode})`,
    creditLineDesc: `Credit 5090 Internal Fleet Recovery (${params.equipmentCode} / ${params.timesheetCode})`,
    actor: params.actor,
  });
}

/**
 * 4. Monthly Owned Heavy Fleet Depreciation:
 *    Dr 6080 Fleet Depreciation Expense
 *    Cr 1590 Accumulated Depreciation — Heavy Fleet
 */
export async function postFleetDepreciationGl(
  tx: any,
  params: {
    depreciationRunId: string;
    runCode: string;
    equipmentCode: string;
    equipmentName: string;
    periodMonth: string;
    amount: number;
    entryDate: Date;
    actor: any;
  }
) {
  return postTwoLineFleetJournal(tx, {
    jvPrefix: "JV-FLTD",
    referenceType: "FLEET_DEPRECIATION",
    referenceId: params.depreciationRunId,
    entryDate: params.entryDate,
    amount: params.amount,
    description: `Monthly Fleet Depreciation (${params.periodMonth}) — ${params.equipmentCode} ${params.equipmentName} (${params.runCode})`,
    debitAccountMeta: FLEET_COA.FLEET_DEPRECIATION_EXP,
    creditAccountMeta: FLEET_COA.ACCUM_DEPREC_FLEET,
    debitLineDesc: `Debit 6080 Fleet Depreciation Expense: ${params.equipmentCode} for ${params.periodMonth}`,
    creditLineDesc: `Credit 1590 Accumulated Depreciation: ${params.equipmentCode} for ${params.periodMonth}`,
    actor: params.actor,
  });
}
