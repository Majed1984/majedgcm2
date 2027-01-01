import crypto from "crypto";
import { prisma, logAudit, roundHalala, getSystemSettings } from "../utils";
import type { AuditUserActor } from "../../src/lib/erp-engines";
import { postJournalEntry } from "./journal-posting";
import { accountingDate, accountingPeriod, accountingYear } from "../lib/accounting-date";

export interface GrnPostingParams {
  txClient?: any;
  grnId: string;
  totalReceivedValue: number;
  chargesAccrued?: number;
  chargesAccruedVat?: number;
  chargesPayable?: number;
  chargesPayableVat?: number;
  description?: string;
  performedByRole?: string;
  debitAccountCode?: string;
  creditAccountCode?: string;
}

export interface InvoicePostingParams {
  invoiceId: string;
  performedByRole?: string;
  txClient?: any;
  requireExistingAccounts?: boolean;
  entryDate?: Date;
  baseAmount?: number;
  vatAmount?: number;
  grossAmount?: number;
}

export interface PayrollDisbursementPostingParams {
  bankLedgerId?: string;
  batch: {
    id: string;
    code: string;
    name: string;
    totalAmount: number;
    accrualJournalEntryId?: string | null;
  };
  performedBy?: AuditUserActor;
  txClient: any;
}

export interface PayrollAccrualPostingParams {
  batch: {
    id: string;
    code: string;
    name: string;
    totalAmount: number;
    totalGosiEmployee?: number;
    totalGosiEmployer?: number;
    totalEosbAccrual?: number;
  };
  payslips: Array<{
    netSalary?: number | null;
    loanDeduction?: number | null;
    penaltyDeduction?: number | null;
    gosiEmployee?: number | null;
    gosiEmployer?: number | null;
    eosbAccrual?: number | null;
  }>;
  performedBy?: AuditUserActor;
  entryDate?: Date;
  txClient: any;
}

export class AccountingAutomationService {
  /**
   * Ensures the baseline SOCPA Chart of Accounts exists
   */
  public static async ensureChartOfAccounts(txClient?: any) {
    const db = txClient || prisma;
    const defaultAccounts = [
      {
        code: "1010",
        name: "Cash and Bank Balances",
        nameAr: "النقدية والأرصدة لدى البنوك",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1050",
        name: "VAT Input Tax Receivable (ZATCA)",
        nameAr: "ضريبة القيمة المضافة المدخلات المستردة",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1120",
        name: "Post-Dated Cheques (PDC) Receivable",
        nameAr: "شيكات مؤجلة تحت التحصيل",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1150",
        name: "Cash on Delivery (COD) Clearing Receivable",
        nameAr: "ذمم التحصيل عند الاستلام (COD)",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1200",
        name: "Accounts Receivable (Trade Debtors)",
        nameAr: "العملاء والذمم المدينة التجارية",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1250",
        name: "Employee Loans & Salary Advances Receivable",
        nameAr: "سلف وقروض الموظفين",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1260",
        name: "Contract Retention Receivable",
        nameAr: "محتجزات ضمان عقود لدى العملاء",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1270",
        name: "Vendor Credits & Debit Notes Receivable",
        nameAr: "أرصدة دائنة وإشعارات مدينة لدى الموردين",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1300",
        name: "Inventory & Materials In-Transit",
        nameAr: "المخزون والمواد في الطريق",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1310",
        name: "Inventory in Transit",
        nameAr: "المخزون في الطريق (تحويلات بين المستودعات)",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      {
        code: "1500",
        name: "Heavy Fleet, Machinery & Plant Equipment",
        nameAr: "أسطول المعدات والآليات الثقيلة",
        type: "ASSET",
        category: "NON_CURRENT",
      },
      {
        code: "2010",
        name: "Accounts Payable / GRNI Clearing",
        nameAr: "الموردون والذمم الدائنة / حساب وسيط استلام البضائع",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "2020",
        name: "GRN Accrual & Unbilled Payables",
        nameAr: "مستحقات استلام المواد وفواتير الموردين غير المصدرة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "2050",
        name: "VAT Output Tax Payable (ZATCA)",
        nameAr: "ضريبة القيمة المضافة المستحقة لهيئة الزكاة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "2060",
        name: "Accrued Salaries Payable (WPS)",
        nameAr: "رواتب وأجور مستحقة الدفع",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "2070",
        name: "GOSI Social Insurance Contributions Payable",
        nameAr: "مستحقات المؤسسة العامة للتأمينات الاجتماعية",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "2080",
        name: "End of Service Benefits (EOSB) Provision",
        nameAr: "مخصص مكافأة نهاية الخدمة",
        type: "LIABILITY",
        category: "NON_CURRENT_LIABILITIES",
      },
      {
        code: "2120",
        name: "Post-Dated Cheques (PDC) Payable",
        nameAr: "شيكات مؤجلة الدفع للموردين",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "2150",
        name: "Customer Advances & Unearned Revenue",
        nameAr: "دفعات مقدمة من العملاء وإيرادات غير مكتسبة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      {
        code: "3010",
        name: "Share Capital",
        nameAr: "رأس المال المدفوع",
        type: "EQUITY",
        category: "EQUITY",
      },
      {
        code: "3020",
        name: "Retained Earnings",
        nameAr: "الأرباح المبقاة والاحتياطيات",
        type: "EQUITY",
        category: "EQUITY",
      },
      {
        code: "4010",
        name: "Contracting Revenue",
        nameAr: "إيرادات عقود المقاولات وتوريد القوى العاملة",
        type: "REVENUE",
        category: "REVENUE",
      },
      {
        code: "4090",
        name: "Foreign Exchange Gain",
        nameAr: "أرباح فروق العملات الأجنبية",
        type: "REVENUE",
        category: "OTHER_INCOME",
      },
      {
        code: "5010",
        name: "Direct Operating & Mobilization Costs (COGS)",
        nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)",
        type: "EXPENSE",
        category: "COGS",
      },
      {
        code: "5080",
        name: "Inventory Write-Off & Damaged Returns Expense",
        nameAr: "مصروف شطب المخزون والمرتجعات التالفة",
        type: "EXPENSE",
        category: "COGS",
      },
      {
        code: "6010",
        name: "General & Administrative Expenses (OPEX)",
        nameAr: "المصروفات العمومية والإدارية (OPEX)",
        type: "EXPENSE",
        category: "OPEX",
      },
      {
        code: "6050",
        name: "Bank, Courier & Treasury Charges",
        nameAr: "رسوم ومصاريف البنوك والشحن والخزينة",
        type: "EXPENSE",
        category: "OPEX",
      },
      {
        code: "6090",
        name: "Foreign Exchange Loss",
        nameAr: "خسائر فروق العملات الأجنبية",
        type: "EXPENSE",
        category: "OPEX",
      },
    ];

    for (const acc of defaultAccounts) {
      await db.account.upsert({
        where: { code: acc.code },
        update: {},
        create: {
          ...acc,
          currency: "SAR",
          balance: 0,
          isActive: true,
        },
      });
    }
  }

  /**
   * Accounting Period Lock Guard (SOCPA / IFRS Governance):
   * Rejects GL postings targeting any locked AccountingPeriod or CLOSED FiscalYear.
   */
  public static async assertAccountingPeriodOpen(entryDate: Date, txClient?: any) {
    const db = txClient || prisma;
    const entryPeriod = accountingPeriod(entryDate);
    const entryDateLabel = accountingDate(entryDate);
    const entryYear = accountingYear(entryDate);

    const lockedCandidates = await db.accountingPeriod.findMany({
      where: {
        isLocked: true,
        OR: [
          { name: entryPeriod },
          { startDate: { lte: entryDate }, endDate: { gte: entryDate } },
        ],
      },
      include: { fiscalYear: true },
    });
    const lockedPeriod = lockedCandidates.find((p: any) => {
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(p.name || ""))) {
        return p.name === entryPeriod;
      }
      return p.startDate <= entryDate && p.endDate >= entryDate;
    });
    if (lockedPeriod) {
      const err: any = new Error(
        `Accounting period ${lockedPeriod.name} (${lockedPeriod.fiscalYear?.code || "FY"}) is LOCKED. Journal postings dated ${entryDateLabel} are forbidden.`
      );
      err.httpStatus = 423;
      err.statusCode = 423;
      err.code = "ACCOUNTING_PERIOD_LOCKED";
      throw err;
    }

    const closedFyCandidates = await db.fiscalYear.findMany({
      where: {
        status: "CLOSED",
        OR: [
          { code: `FY-${entryYear}` },
          { startDate: { lte: entryDate }, endDate: { gte: entryDate } },
        ],
      },
    });
    const closedFy = closedFyCandidates.find((fy: any) => {
      const m = /^FY-(\d{4})$/.exec(String(fy.code || ""));
      if (m) {
        return Number(m[1]) === entryYear;
      }
      return fy.startDate <= entryDate && fy.endDate >= entryDate;
    });
    if (closedFy) {
      const err: any = new Error(
        `Fiscal year ${closedFy.code} is CLOSED. Postings dated ${entryDateLabel} are forbidden.`
      );
      err.httpStatus = 423;
      err.statusCode = 423;
      err.code = "FISCAL_YEAR_CLOSED";
      throw err;
    }
  }

  /**
   * Helper to retrieve or automatically initialize standard SOCPA Chart of Accounts
   */
  public static async getOrCreateAccount(
    params: {
      code: string;
      name: string;
      nameAr: string;
      type: string;
      category: string;
    },
    txClient?: any,
    requireExisting: boolean = false
  ) {
    const db = txClient || prisma;
    let account = await db.account.findUnique({
      where: { code: params.code },
    });

    if (!account) {
      if (requireExisting) {
        throw new Error(`GL_ACCOUNT_MISSING: Required SOCPA account ${params.code} (${params.name}) is missing or inactive.`);
      }
      account = await db.account.create({
        data: {
          code: params.code,
          name: params.name,
          nameAr: params.nameAr,
          type: params.type,
          category: params.category,
          currency: "SAR",
          balance: 0,
          isActive: true,
        },
      });
    } else if (!account.isActive) {
      throw new Error(`GL_ACCOUNT_INACTIVE: SOCPA account ${params.code} (${params.name}) is inactive.`);
    }

    return account;
  }

  /**
   * Generates formatted sequence code for Journal Entries (e.g. JV-2026-000001)
   */
  public static async generateJvCode(prefix: string = "JV", txClient?: any): Promise<string> {
    const db = txClient || prisma;
    const year = accountingYear();
    const count = await db.journalEntry.count();
    let code = `${prefix}-${year}-${String(count + 1).padStart(6, "0")}`;
    let exists = await db.journalEntry.findUnique({ where: { code } });
    let attempt = 0;
    while (exists && attempt < 10) {
      const randSuffix = crypto.randomBytes(3).toString("hex").toUpperCase();
      code = `${prefix}-${year}-${String(count + 1 + attempt).padStart(6, "0")}-${randSuffix}`;
      exists = await db.journalEntry.findUnique({ where: { code } });
      attempt++;
    }
    return code;
  }

  /**
   * Automatic SOCPA posting on GRN Acceptance:
   * - Debit Account 1300 / 5010 (Inventory / Direct Costs COGS)
   * - Credit Account 2020 / 2010 (GRN Accrual / AP GRNI Clearing)
   */
  public static async postGrnAccepted(params: GrnPostingParams) {
    if (!params.txClient) return prisma.$transaction(tx => this.postGrnAccepted({ ...params, txClient: tx }));
    const db = params.txClient;
    const {
      grnId,
      performedByRole = "Storekeeper",
      debitAccountCode = "5010",
      creditAccountCode = "2010",
    } = params;

    const existingJv = await db.journalEntry.findUnique({
      where: {
        referenceType_referenceId: {
          referenceType: "GRN",
          referenceId: grnId,
        },
      },
      include: { lines: { include: { account: true } } },
    });
    if (existingJv) {
      return existingJv;
    }

    const grn = await db.grn.findUnique({
      where: { id: grnId },
      include: {
        po: {
          include: {
            items: true,
          },
        },
      },
    });

    if (!grn) {
      throw new Error(`GRN with ID ${grnId} not found.`);
    }

    const amount = params.totalReceivedValue;
    if (!Number.isFinite(amount) || amount < 0) throw new Error("GRN_VALUE_REQUIRED: Supply the finite value of this receipt; cumulative PO quantities cannot identify a receipt's value.");

    const goodsAmount = roundHalala(amount);
    const chargesAccrued = roundHalala(Number(params.chargesAccrued || 0));
    const chargesAccruedVat = roundHalala(Number(params.chargesAccruedVat || 0));
    const chargesPayable = roundHalala(Number(params.chargesPayable || 0));
    const chargesPayableVat = roundHalala(Number(params.chargesPayableVat || 0));
    const totalChargesExVat = roundHalala(chargesAccrued + chargesPayable);
    const totalChargeVat = roundHalala(chargesAccruedVat + chargesPayableVat);
    const inventoryOrCogsDebit = roundHalala(goodsAmount + totalChargesExVat);

    if (inventoryOrCogsDebit <= 0 && totalChargeVat <= 0) {
      console.warn(`[AccountingAutomation] Skipping GL posting for GRN ${grn.code}: Calculated amount is 0.`);
      return null;
    }

    const totalDebit = roundHalala(inventoryOrCogsDebit + totalChargeVat);
    const accruedCreditTotal = roundHalala(chargesAccrued + chargesAccruedVat);
    const payableCreditTotal = roundHalala(chargesPayable + chargesPayableVat);
    const totalCredit = roundHalala(goodsAmount + accruedCreditTotal + payableCreditTotal);
    if (Math.abs(totalDebit - totalCredit) >= 0.001) {
      throw new Error(`Unbalanced GRN journal entry: Debit ${totalDebit} !== Credit ${totalCredit}`);
    }

    const debitAccountMeta = debitAccountCode === "1300"
      ? {
          code: "1300",
          name: "Materials & Spare Parts Inventory",
          nameAr: "مخزون المواد وقطع الغيار",
          type: "ASSET",
          category: "CURRENT_ASSETS",
        }
      : {
          code: debitAccountCode,
          name: "Direct Operating & Mobilization Costs (COGS)",
          nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)",
          type: "EXPENSE",
          category: "COGS",
        };

    const creditAccountMeta = creditAccountCode === "2020"
      ? {
          code: "2020",
          name: "GRN Accrual & Unbilled Payables",
          nameAr: "مستحقات استلام المواد وفواتير الموردين غير المصدرة",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        }
      : {
          code: creditAccountCode,
          name: "Accounts Payable / GRNI Clearing",
          nameAr: "الموردون والذمم الدائنة / حساب وسيط استلام البضائع",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        };

    const [debitAccount, creditAccount] = await Promise.all([
      this.getOrCreateAccount(debitAccountMeta, db),
      this.getOrCreateAccount(creditAccountMeta, db),
    ]);

    const lines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [
      {
        accountId: debitAccount.id,
        debit: inventoryOrCogsDebit,
        credit: 0,
        description:
          totalChargesExVat > 0
            ? `Debit ${debitAccount.code} (${debitAccount.name}): Received goods (${goodsAmount}) + landed charges (${totalChargesExVat}) for PO ${grn.po.code} under GRN ${grn.code}`
            : `Debit ${debitAccount.code} (${debitAccount.name}): Received goods for PO ${grn.po.code} under GRN ${grn.code}`,
      },
    ];

    if (totalChargeVat > 0) {
      const vatInputAccount = await this.getOrCreateAccount(
        {
          code: "1050",
          name: "VAT Input Tax Receivable (ZATCA)",
          nameAr: "ضريبة القيمة المضافة المدخلات المستردة",
          type: "ASSET",
          category: "CURRENT_ASSETS",
        },
        db
      );
      lines.push({
        accountId: vatInputAccount.id,
        debit: totalChargeVat,
        credit: 0,
        description: `Debit 1050 (VAT Input): Recoverable VAT on landed-cost charges for GRN ${grn.code}`,
      });
    }

    if (goodsAmount > 0) {
      lines.push({
        accountId: creditAccount.id,
        debit: 0,
        credit: goodsAmount,
        description: `Credit ${creditAccount.code} (${creditAccount.name}): Liability accrual for GRN ${grn.code} (PO ${grn.po.code})`,
      });
    }

    if (accruedCreditTotal > 0) {
      const accruedChargesAccount = await this.getOrCreateAccount(
        {
          code: "2025",
          name: "Accrued Landed Cost Charges (Freight & Customs)",
          nameAr: "مصروفات الاستيراد والشحن والجمارك المستحقة",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        db
      );
      lines.push({
        accountId: accruedChargesAccount.id,
        debit: 0,
        credit: accruedCreditTotal,
        description: `Credit 2025 (Accrued Landed Cost Charges): Uninvoiced landed charges for PO ${grn.po.code} under GRN ${grn.code}`,
      });
    }

    if (payableCreditTotal > 0) {
      const apAccount = await this.getOrCreateAccount(
        {
          code: "2010",
          name: "Accounts Payable (Trade Vendors)",
          nameAr: "الموردون والذمم الدائنة التجارية",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        db
      );
      lines.push({
        accountId: apAccount.id,
        debit: 0,
        credit: payableCreditTotal,
        description: `Credit 2010 (Accounts Payable): Invoiced landed-cost charges for PO ${grn.po.code} under GRN ${grn.code}`,
      });
    }

    const jvCode = await this.generateJvCode("JV-GRN", db);
    const entryDate = new Date();

    const journalEntry = await postJournalEntry(db, {
      code: jvCode,
      entryDate,
      description: `Automated Goods Receipt accrual for GRN ${grn.code} (PO ${grn.po.code})`,
      referenceType: "GRN",
      referenceId: grn.id,
      lines,
      actor: performedByRole,
      auditDetails: `Posted automated GL journal ${jvCode} for GRN ${grn.code}: Goods SAR ${goodsAmount.toLocaleString()}, Landed Charges SAR ${totalChargesExVat.toLocaleString()}, Charge VAT SAR ${totalChargeVat.toLocaleString()} (Dr ${debitAccount.code} / Cr ${creditAccount.code}).`,
    });

    return journalEntry;
  }

  /**
   * Automatic SOCPA posting on Finance Invoice Clearance / Issuance:
   * - Debit Account 1200 (Accounts Receivable - Trade Debtors) for Gross Total Inc. VAT
   * - Credit Account 4010 (Contracting Revenue) for Net Amount (Ex-VAT)
   * - Credit Account 2050 (VAT Output Tax Payable) for VAT
   * Enforces unique (referenceType='INVOICE', referenceId=invoice.id) posting reference.
   */
  public static async postInvoiceClearedAndIssued(params: InvoicePostingParams) {
    const {
      invoiceId,
      performedByRole = "Finance Manager",
      txClient,
      requireExistingAccounts = false,
      entryDate: paramEntryDate,
      baseAmount: paramBaseAmount,
      vatAmount: paramVatAmount,
      grossAmount: paramGrossAmount,
    } = params;
    const db = txClient || prisma;

    const existingEntry = await db.journalEntry.findUnique({
      where: {
        referenceType_referenceId: {
          referenceType: "INVOICE",
          referenceId: invoiceId,
        },
      },
      include: { lines: { include: { account: true } } },
    });

    if (existingEntry) {
      return existingEntry;
    }

    const invoice = await db.financeInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        client: true,
        request: { include: { project: { select: { id: true, contractId: true } } } },
        lines: true,
      },
    });

    if (!invoice) {
      throw new Error(`FinanceInvoice with ID ${invoiceId} not found.`);
    }

    const settings = await getSystemSettings(db);
    const vatRate = Number(settings.vatRate ?? 0.15);

    const netAmount = roundHalala(paramBaseAmount !== undefined ? paramBaseAmount : invoice.amount);
    if (netAmount <= 0) {
      throw new Error(`Cannot post GL journal for Invoice ${invoice.code}: Net amount must be greater than zero.`);
    }

    const vatAmount =
      paramVatAmount !== undefined
        ? roundHalala(paramVatAmount)
        : invoice.vatAmount !== null && invoice.vatAmount !== undefined
          ? roundHalala(invoice.vatAmount)
          : roundHalala(netAmount * vatRate);
    const rawGrossTotal =
      paramGrossAmount !== undefined
        ? roundHalala(paramGrossAmount)
        : invoice.grossAmount !== null && invoice.grossAmount !== undefined
          ? roundHalala(invoice.grossAmount)
          : roundHalala(netAmount + vatAmount);
    const grossTotal =
      Math.abs(rawGrossTotal - roundHalala(netAmount + vatAmount)) >= 0.001
        ? roundHalala(netAmount + vatAmount)
        : rawGrossTotal;

    const arAccount = await this.getOrCreateAccount(
      {
        code: "1200",
        name: "Accounts Receivable (Trade Debtors)",
        nameAr: "العملاء والذمم المدينة التجارية",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      db,
      requireExistingAccounts
    );
    const revAccount = await this.getOrCreateAccount(
      {
        code: "4010",
        name: "Contracting Revenue",
        nameAr: "إيرادات عقود المقاولات وتوريد القوى العاملة",
        type: "REVENUE",
        category: "REVENUE",
      },
      db,
      requireExistingAccounts
    );
    const vatAccount = await this.getOrCreateAccount(
      {
        code: "2050",
        name: "VAT Output Tax Payable (ZATCA)",
        nameAr: "ضريبة القيمة المضافة المستحقة لهيئة الزكاة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      db,
      requireExistingAccounts
    );

    const requestType = String(invoice.request?.requestType || "").toUpperCase();
    const retentionDeducted = roundHalala(invoice.request?.retentionDeducted || 0);
    const advanceDeducted = roundHalala(invoice.request?.advanceDeducted || 0);

    const isAdvancePayment = requestType === "ADVANCE_PAYMENT";
    const isRetentionRelease = requestType === "RETENTION_RELEASE";
    const isProgressWithAdjustments =
      !isAdvancePayment &&
      !isRetentionRelease &&
      Boolean(invoice.request) &&
      (retentionDeducted > 0 || advanceDeducted > 0);

    const retentionAccount =
      isRetentionRelease || (isProgressWithAdjustments && retentionDeducted > 0)
        ? await this.getOrCreateAccount(
            {
              code: "1260",
              name: "Contract Retention Receivable",
              nameAr: "محتجزات ضمان عقود لدى العملاء",
              type: "ASSET",
              category: "CURRENT_ASSETS",
            },
            db,
            requireExistingAccounts
          )
        : null;

    const advanceAccount =
      isAdvancePayment || (isProgressWithAdjustments && advanceDeducted > 0)
        ? await this.getOrCreateAccount(
            {
              code: "2150",
              name: "Customer Advances & Unearned Revenue",
              nameAr: "دفعات مقدمة من العملاء وإيرادات غير مكتسبة",
              type: "LIABILITY",
              category: "CURRENT_LIABILITIES",
            },
            db,
            requireExistingAccounts
          )
        : null;

    const linesToCreate: Array<{ accountId: string; debit: number; credit: number; description: string }> = [];
    const accountBalanceDeltas: Array<{ accountId: string; delta: number }> = [];
    let ledgerEntryType: "ADVANCE_PAYMENT" | "IPC_PROGRESS" | "RETENTION_RELEASE" = "IPC_PROGRESS";
    let ledgerAmount = netAmount;

    if (isAdvancePayment && advanceAccount) {
      // Advance Payment Invoice: Dr 1200 AR / Cr 2150 Customer Advances + Cr 2050 VAT Output (NOT 4010 Revenue)
      ledgerEntryType = "ADVANCE_PAYMENT";
      linesToCreate.push(
        {
          accountId: arAccount.id,
          debit: grossTotal,
          credit: 0,
          description: `Debit Accounts Receivable 1200: Advance Payment Invoice ${invoice.code}`,
        },
        {
          accountId: advanceAccount.id,
          debit: 0,
          credit: netAmount,
          description: `Credit Customer Advances 2150: Advance Payment Liability for Invoice ${invoice.code}`,
        }
      );
      accountBalanceDeltas.push(
        { accountId: arAccount.id, delta: grossTotal },
        { accountId: advanceAccount.id, delta: netAmount }
      );
      if (vatAmount > 0) {
        linesToCreate.push({
          accountId: vatAccount.id,
          debit: 0,
          credit: vatAmount,
          description: `Credit VAT Output Tax Payable 2050 to ZATCA for Advance Invoice ${invoice.code}`,
        });
        accountBalanceDeltas.push({ accountId: vatAccount.id, delta: vatAmount });
      }
    } else if (isRetentionRelease && retentionAccount) {
      // Retention Release Invoice: Dr 1200 AR / Cr 1260 Contract Retention Receivable (zero revenue double-counting)
      ledgerEntryType = "RETENTION_RELEASE";
      linesToCreate.push(
        {
          accountId: arAccount.id,
          debit: grossTotal,
          credit: 0,
          description: `Debit Accounts Receivable 1200: Retention Release Invoice ${invoice.code}`,
        },
        {
          accountId: retentionAccount.id,
          debit: 0,
          credit: netAmount,
          description: `Credit Contract Retention Receivable 1260: Release of Held Retention for Invoice ${invoice.code}`,
        }
      );
      accountBalanceDeltas.push(
        { accountId: arAccount.id, delta: grossTotal },
        { accountId: retentionAccount.id, delta: -netAmount }
      );
      if (vatAmount > 0) {
        linesToCreate.push({
          accountId: vatAccount.id,
          debit: 0,
          credit: vatAmount,
          description: `Credit VAT Output Tax Payable 2050 to ZATCA for Retention Release ${invoice.code}`,
        });
        accountBalanceDeltas.push({ accountId: vatAccount.id, delta: vatAmount });
      }
    } else if (isProgressWithAdjustments) {
      // FIDIC Progress IPC: Dr 1200 AR + Dr 1260 Retention + Dr 2150 Advance Recovery / Cr 4010 Gross Work Revenue + Cr 2050 VAT
      const grossWorkRevenue = roundHalala(netAmount + retentionDeducted + advanceDeducted);
      ledgerAmount = grossWorkRevenue;
      linesToCreate.push({
        accountId: arAccount.id,
        debit: grossTotal,
        credit: 0,
        description: `Debit Accounts Receivable 1200: Net IPC Payable Inc. VAT for Invoice ${invoice.code}`,
      });
      accountBalanceDeltas.push({ accountId: arAccount.id, delta: grossTotal });

      if (retentionDeducted > 0 && retentionAccount) {
        linesToCreate.push({
          accountId: retentionAccount.id,
          debit: retentionDeducted,
          credit: 0,
          description: `Debit Contract Retention Receivable 1260: Retention Holdback (${invoice.request?.retentionRate ?? 10}%) for IPC ${invoice.code}`,
        });
        accountBalanceDeltas.push({ accountId: retentionAccount.id, delta: retentionDeducted });
      }
      if (advanceDeducted > 0 && advanceAccount) {
        linesToCreate.push({
          accountId: advanceAccount.id,
          debit: advanceDeducted,
          credit: 0,
          description: `Debit Customer Advances 2150: Advance Payment Recovery for IPC ${invoice.code}`,
        });
        accountBalanceDeltas.push({ accountId: advanceAccount.id, delta: -advanceDeducted });
      }

      linesToCreate.push({
        accountId: revAccount.id,
        debit: 0,
        credit: grossWorkRevenue,
        description: `Credit Contracting Revenue 4010: Gross Certified IPC Work Value for Invoice ${invoice.code}`,
      });
      accountBalanceDeltas.push({ accountId: revAccount.id, delta: grossWorkRevenue });

      if (vatAmount > 0) {
        linesToCreate.push({
          accountId: vatAccount.id,
          debit: 0,
          credit: vatAmount,
          description: `Credit VAT Output Tax Payable 2050 to ZATCA for IPC Invoice ${invoice.code}`,
        });
        accountBalanceDeltas.push({ accountId: vatAccount.id, delta: vatAmount });
      }
    } else {
      // Standard Invoice: Dr 1200 AR / Cr 4010 Revenue + Cr 2050 VAT Output
      linesToCreate.push(
        {
          accountId: arAccount.id,
          debit: grossTotal,
          credit: 0,
          description: `Debit Accounts Receivable 1200: Gross Total Inc. VAT for Invoice ${invoice.code}`,
        },
        {
          accountId: revAccount.id,
          debit: 0,
          credit: netAmount,
          description: `Credit Contracting Revenue 4010: Net Amount for Invoice ${invoice.code}`,
        }
      );
      accountBalanceDeltas.push(
        { accountId: arAccount.id, delta: grossTotal },
        { accountId: revAccount.id, delta: netAmount }
      );
      if (vatAmount > 0) {
        linesToCreate.push({
          accountId: vatAccount.id,
          debit: 0,
          credit: vatAmount,
          description: `Credit VAT Output Tax Payable 2050 to ZATCA for Invoice ${invoice.code}`,
        });
        accountBalanceDeltas.push({ accountId: vatAccount.id, delta: vatAmount });
      }
    }

    const totalDebit = roundHalala(linesToCreate.reduce((s, l) => s + l.debit, 0));
    const totalCredit = roundHalala(linesToCreate.reduce((s, l) => s + l.credit, 0));

    if (Math.abs(totalDebit - totalCredit) >= 0.001) {
      throw new Error(`Unbalanced Invoice journal entry: Debit ${totalDebit} !== Credit ${totalCredit}`);
    }

    const jvCode = await this.generateJvCode("JV-INV", db);
    const entryDate = paramEntryDate || new Date();

    const journalEntry = await postJournalEntry(db, {
      code: jvCode,
      entryDate,
      description: `Automated SOCPA GL & ZATCA Phase 2 posting for Customer Invoice ${invoice.code} (${invoice.client?.name || "Client"})`,
      referenceType: "INVOICE",
      referenceId: invoice.id,
      lines: linesToCreate,
      actor: performedByRole,
      auditDetails: `Posted automated GL journal ${jvCode} for Invoice ${invoice.code} (${requestType || "STANDARD"}): Dr ${totalDebit.toLocaleString()} / Cr ${totalCredit.toLocaleString()}.`,
    });

    // Auto-sync ContractBillingLedger when an IPC/Advance/Retention invoice is linked to a Contract
    const resolvedContractId =
      (invoice as any).contractId || (invoice.request as any)?.project?.contractId || null;
    if (invoice.request && resolvedContractId) {
      const existingLedger = await db.contractBillingLedger.findFirst({
        where: { invoiceId: invoice.id },
      });
      if (!existingLedger) {
        const cblCode = `CBL-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        await db.contractBillingLedger.create({
          data: {
            code: cblCode,
            contractId: resolvedContractId,
            clientId: invoice.clientId || null,
            entryType: ledgerEntryType,
            invoiceId: invoice.id,
            amount: ledgerAmount,
            vatAmount,
            retentionPct: Number(invoice.request.retentionRate || 0),
            retentionHeld: isRetentionRelease ? -netAmount : retentionDeducted,
            progressPct: Number(invoice.request.progressPercent || 0),
            status: isRetentionRelease ? "RELEASED" : "POSTED",
            journalEntryId: journalEntry.id,
            notes: `Auto-synced from Invoice ${invoice.code} (${invoice.request.code})`,
            createdBy: performedByRole,
          },
        });
      }
    }

    return journalEntry;
  }

  /**
   * Automatic SOCPA / IFRS General Ledger double-entry posting for Payroll Batch disbursement:
   * - Debit 5010 Direct Operating & Labor Costs (or 2020 Accrued Salaries / active EXPENSE fallback)
   * - Credit 1010 Cash and Bank Balances (or active ASSET fallback)
   * - Updates stored Account.balance using existing normal-balance rules
   *   (ASSET/EXPENSE: debit - credit; LIABILITY/EQUITY/REVENUE: credit - debit)
   * - Writes JournalEntry AuditLog inside the SAME caller transaction (`txClient`).
   *
   * Must always participate in the caller's interactive transaction so batch/payslip/GL/audit
   * mutations commit or roll back atomically.
   */
  public static async postPayrollDisbursed(params: PayrollDisbursementPostingParams) {
    const { batch, performedBy = "SYSTEM", txClient } = params;
    if (!txClient) {
      throw new Error("txClient is required for atomic payroll General Ledger posting.");
    }
    const db = txClient;

    const postAmount = roundHalala(batch.totalAmount);
    if (postAmount < 0) {
      const err: any = new Error(
        `Cannot post GL journal for Payroll Batch ${batch.code}: total amount cannot be negative.`
      );
      err.httpStatus = 400;
      err.code = "INVALID_PAYROLL_AMOUNT";
      throw err;
    }
    if (postAmount === 0) {
      return null;
    }

    // Durable uniqueness check inside transaction against (referenceType='PAYROLL_BATCH', referenceId=batch.id)
    const existingEntry = await db.journalEntry.findUnique({
      where: {
        referenceType_referenceId: {
          referenceType: "PAYROLL_BATCH",
          referenceId: batch.id,
        },
      },
      include: { lines: { include: { account: true } } },
    });
    if (existingEntry) {
      const err: any = new Error(
        `Payroll batch ${batch.code} already has a posted General Ledger journal (${existingEntry.code}).`
      );
      err.httpStatus = 409;
      err.code = "PAYROLL_BATCH_ALREADY_PAID";
      throw err;
    }

    // Resolve required active debit account:
    // - If Stage 1 Payroll Accrual was already posted (`batch.accrualJournalEntryId`), settle liability `2060` (Accrued Salaries Payable).
    // - Otherwise preserve direct expense debit `5010`/`5020` for single-step disbursement compatibility.
    let debitAccount: any = null;
    if (batch.accrualJournalEntryId) {
      debitAccount = await db.account.findUnique({ where: { code: "2060" } });
      if (!debitAccount || !debitAccount.isActive) {
        const err: any = new Error(
          "GL_ACCOUNT_MISSING: SOCPA account 2060 (Accrued Salaries Payable) is missing or inactive. Payroll disbursement rolled back."
        );
        err.httpStatus = 500;
        err.code = "GL_ACCOUNT_MISSING";
        throw err;
      }
    } else {
      debitAccount = await db.account.findUnique({ where: { code: "5010" } });
      if (debitAccount) {
        if (!debitAccount.isActive) {
          const err: any = new Error(
            "GL_ACCOUNT_INACTIVE: SOCPA account 5010 (Direct Operating & Labor Costs) is inactive. Payroll disbursement rolled back."
          );
          err.httpStatus = 500;
          err.code = "GL_ACCOUNT_MISSING";
          throw err;
        }
      } else {
        debitAccount = await db.account.findUnique({ where: { code: "5020" } });
        if (debitAccount) {
          if (!debitAccount.isActive) {
            const err: any = new Error(
              "GL_ACCOUNT_INACTIVE: SOCPA account 5020 (Salaries & Wages Expense) is inactive. Payroll disbursement rolled back."
            );
            err.httpStatus = 500;
            err.code = "GL_ACCOUNT_MISSING";
            throw err;
          }
        } else {
          debitAccount = await db.account.findFirst({
            where: { type: "EXPENSE", isActive: true },
            orderBy: { code: "asc" },
          });
        }
      }
    }

    let creditAccount = await db.account.findUnique({ where: params.bankLedgerId ? { id: params.bankLedgerId } : { code: "1010" } });
    if (creditAccount) {
      if (!creditAccount.isActive) {
        const err: any = new Error(
          "GL_ACCOUNT_INACTIVE: SOCPA account 1010 (Cash and Bank Balances) is inactive. Payroll disbursement rolled back."
        );
        err.httpStatus = 500;
        err.code = "GL_ACCOUNT_MISSING";
        throw err;
      }
    } else if (!params.bankLedgerId) {
      creditAccount = await db.account.findFirst({
        where: { type: "ASSET", isActive: true },
        orderBy: { code: "asc" },
      });
    }

    if (!debitAccount || !creditAccount) {
      const err: any = new Error(
        "GL_ACCOUNT_MISSING: Required active SOCPA General Ledger accounts (5010/2020 Labor Expense and 1010 Cash/Bank) are missing or inactive. Payroll disbursement rolled back."
      );
      err.httpStatus = 500;
      err.code = "GL_ACCOUNT_MISSING";
      throw err;
    }

    if (debitAccount.id === creditAccount.id) {
      const err: any = new Error(
        "GL_ACCOUNT_INVALID: Payroll debit and credit accounts must be distinct. Payroll disbursement rolled back."
      );
      err.httpStatus = 500;
      err.code = "GL_ACCOUNT_MISSING";
      throw err;
    }

    const totalDebit = postAmount;
    const totalCredit = postAmount;
    if (Math.abs(totalDebit - totalCredit) >= 0.001) {
      throw new Error(`Unbalanced Payroll journal entry: Debit ${totalDebit} !== Credit ${totalCredit}`);
    }

    const jvCode = await this.generateJvCode("JV-PAY", db);
    const entryDate = new Date();

    const journalEntry = await postJournalEntry(db, {
      code: jvCode,
      entryDate,
      description: `Automated payroll disbursement for Batch ${batch.code} (${batch.name})`,
      referenceType: "PAYROLL_BATCH",
      referenceId: batch.id,
      lines: [
        {
          accountId: debitAccount.id,
          debit: postAmount,
          credit: 0,
          description: `Debit ${debitAccount.code} (${debitAccount.name}) for Payroll Batch ${batch.code}`,
        },
        {
          accountId: creditAccount.id,
          debit: 0,
          credit: postAmount,
          description: `Credit ${creditAccount.code} (${creditAccount.name}) for Payroll Batch ${batch.code}`,
        },
      ],
      actor: performedBy,
      auditDetails: `Posted automated GL journal ${jvCode} for Payroll Batch ${batch.code}: SAR ${postAmount.toFixed(2)} (Dr ${debitAccount.code} / Cr ${creditAccount.code}).`,
    });

    return journalEntry;
  }

  /**
   * Stage 1 Payroll Accrual GL Posting (SOCPA / IFRS):
   * - Dr 5010 (Direct Labor / Payroll & Statutory Expense) = Net Payable + GOSI (Employee + Employer) + EOSB Provision + Loan Recovery
   * - Cr 2060 (Accrued Salaries Payable - WPS) = Net Payable
   * - Cr 2070 (GOSI Social Insurance Contributions Payable) = GOSI Employee + GOSI Employer
   * - Cr 2080 (EOSB Provision Liability) = Monthly EOSB Accrual
   * - Cr 1250 (Employee Loans & Salary Advances Receivable) = Loan Recovery
   */
  public static async postPayrollAccrual(params: PayrollAccrualPostingParams) {
    const { batch, payslips, performedBy = "Finance", entryDate: paramEntryDate, txClient } = params;
    const db = txClient;
    if (!db) {
      throw new Error("postPayrollAccrual must be executed inside an active database transaction.");
    }

    const existingAccrual = await db.journalEntry.findUnique({
      where: {
        referenceType_referenceId: {
          referenceType: "PAYROLL_ACCRUAL",
          referenceId: batch.id,
        },
      },
      include: { lines: { include: { account: true } } },
    });
    if (existingAccrual) {
      const err: any = new Error(
        `Payroll batch ${batch.code} already has a posted accrual journal (${existingAccrual.code}).`
      );
      err.httpStatus = 409;
      err.code = "PAYROLL_ACCRUAL_ALREADY_POSTED";
      throw err;
    }

    await this.ensureChartOfAccounts(db);

    const netPayable = roundHalala(Number(batch.totalAmount || 0));
    const totalGosiEmployee = roundHalala(
      batch.totalGosiEmployee !== undefined
        ? Number(batch.totalGosiEmployee || 0)
        : payslips.reduce((sum, p) => sum + Number(p.gosiEmployee || 0), 0)
    );
    const totalGosiEmployer = roundHalala(
      batch.totalGosiEmployer !== undefined
        ? Number(batch.totalGosiEmployer || 0)
        : payslips.reduce((sum, p) => sum + Number(p.gosiEmployer || 0), 0)
    );
    const totalGosi = roundHalala(totalGosiEmployee + totalGosiEmployer);
    const totalEosb = roundHalala(
      batch.totalEosbAccrual !== undefined
        ? Number(batch.totalEosbAccrual || 0)
        : payslips.reduce((sum, p) => sum + Number(p.eosbAccrual || 0), 0)
    );
    const totalLoanRecovery = roundHalala(
      payslips.reduce((sum, p) => sum + Number(p.loanDeduction || 0), 0)
    );
    const totalPenaltyDeduction = roundHalala(
      payslips.reduce((sum, p) => sum + Number((p as any).penaltyDeduction || 0), 0)
    );

    // 5d: Debit gross expense (including penalty deductions) and credit penalty income separately
    const totalExpenseDebit = roundHalala(netPayable + totalGosi + totalEosb + totalLoanRecovery + totalPenaltyDeduction);
    if (totalExpenseDebit <= 0) {
      const err: any = new Error(`Cannot post payroll accrual for ${batch.code}: total amount is 0.`);
      err.httpStatus = 400;
      err.code = "ZERO_ACCRUAL_AMOUNT";
      throw err;
    }

    const [expenseAcc, accruedSalAcc, gosiPayableAcc, eosbProvisionAcc, loanRecvAcc] = await Promise.all([
      db.account.findUnique({ where: { code: "5010" } }),
      db.account.findUnique({ where: { code: "2060" } }),
      db.account.findUnique({ where: { code: "2070" } }),
      db.account.findUnique({ where: { code: "2080" } }),
      db.account.findUnique({ where: { code: "1250" } }),
    ]);

    let penaltyIncomeAcc: any = null;
    if (totalPenaltyDeduction > 0) {
      const code = (await getSystemSettings(db)).payrollPenaltyAccountCode ?? "4095";
      penaltyIncomeAcc = await db.account.findUnique({ where: { code } });
      if ((!penaltyIncomeAcc && code !== "4095") || (penaltyIncomeAcc &&
          (!penaltyIncomeAcc.isActive || penaltyIncomeAcc.type !== "REVENUE" || penaltyIncomeAcc.isControl))) {
        throw new Error("Invalid payroll penalty income account.");
      }
      if (!penaltyIncomeAcc) {
        penaltyIncomeAcc = await db.account.create({
          data: {
            code: "4095",
            name: "Employee Penalty & Deduction Income",
            nameAr: "إيرادات الجزاءات والخصومات",
            type: "REVENUE",
            category: "OTHER_INCOME",
            isActive: true,
          },
        });
      }
    }

    if (!expenseAcc || !accruedSalAcc || !gosiPayableAcc || !eosbProvisionAcc || !loanRecvAcc) {
      const err: any = new Error(
        "GL_ACCOUNT_MISSING: Required SOCPA payroll accrual accounts (5010, 2060, 2070, 2080, 1250) are missing."
      );
      err.httpStatus = 500;
      err.code = "GL_ACCOUNT_MISSING";
      throw err;
    }

    const linesToCreate: Array<{ account: any; debit: number; credit: number; description: string }> = [
      {
        account: expenseAcc,
        debit: totalExpenseDebit,
        credit: 0,
        description: `Gross Payroll Expense, GOSI & EOSB Accrual for Batch ${batch.code}`,
      },
    ];

    if (netPayable > 0) {
      linesToCreate.push({
        account: accruedSalAcc,
        debit: 0,
        credit: netPayable,
        description: `Accrued Net Salaries Payable (WPS) for Batch ${batch.code}`,
      });
    }
    if (totalGosi > 0) {
      linesToCreate.push({
        account: gosiPayableAcc,
        debit: 0,
        credit: totalGosi,
        description: `GOSI Payable (Emp: SAR ${totalGosiEmployee.toFixed(2)}, Empr: SAR ${totalGosiEmployer.toFixed(2)}) for Batch ${batch.code}`,
      });
    }
    if (totalEosb > 0) {
      linesToCreate.push({
        account: eosbProvisionAcc,
        debit: 0,
        credit: totalEosb,
        description: `Monthly Saudi Labor Law EOSB Provision for Batch ${batch.code}`,
      });
    }
    if (totalPenaltyDeduction > 0 && penaltyIncomeAcc) {
      linesToCreate.push({
        account: penaltyIncomeAcc,
        debit: 0,
        credit: totalPenaltyDeduction,
        description: `Payroll Penalty & Deduction Income for Batch ${batch.code}`,
      });
    }
    if (totalLoanRecovery > 0) {
      linesToCreate.push({
        account: loanRecvAcc,
        debit: 0,
        credit: totalLoanRecovery,
        description: `Employee Loan Installment Recovery for Batch ${batch.code}`,
      });
    }

    const totalDebit = roundHalala(linesToCreate.reduce((s, l) => s + l.debit, 0));
    const totalCredit = roundHalala(linesToCreate.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(totalDebit - totalCredit) >= 0.001) {
      throw new Error(`Unbalanced Payroll Accrual JV: Debit ${totalDebit} !== Credit ${totalCredit}`);
    }

    const jvCode = await this.generateJvCode("JV-PAC", db);
    const entryDate =
      paramEntryDate instanceof Date && !Number.isNaN(paramEntryDate.getTime())
        ? paramEntryDate
        : new Date();

    const journalEntry = await postJournalEntry(db, {
      code: jvCode,
      entryDate,
      description: `Stage 1 Payroll Accrual (Salaries, GOSI, EOSB & Loan Recovery) for Batch ${batch.code}`,
      referenceType: "PAYROLL_ACCRUAL",
      referenceId: batch.id,
      lines: linesToCreate.map((l) => ({
        accountId: l.account.id,
        debit: l.debit,
        credit: l.credit,
        description: l.description,
      })),
      actor: performedBy,
      auditDetails: `Posted Stage 1 Payroll Accrual JV ${jvCode} for Batch ${batch.code}: Total Expense SAR ${totalExpenseDebit.toFixed(2)} (Net Payable SAR ${netPayable.toFixed(2)}, GOSI SAR ${totalGosi.toFixed(2)}, EOSB SAR ${totalEosb.toFixed(2)}, Loan Recovery SAR ${totalLoanRecovery.toFixed(2)})`,
    });

    return journalEntry;
  }

  /**
   * Wave P3: Post balanced SOCPA GL when Central Warehouse inventory is issued directly to a Project:
   *   Dr 5010 Direct Project Material Cost
   *   Cr 1300 Inventory & Materials Stock
   */
  static async postMaterialIssueToProject(
    db: any,
    params: {
      movementId: string;
      movementCode: string;
      materialName: string;
      projectCode: string;
      amount: number;
      performedBy: any;
    }
  ) {
    const issueAmount = roundHalala(params.amount);
    if (issueAmount <= 0) return null;

    const existing = await db.journalEntry.findFirst({
      where: { referenceType: "MATERIAL_ISSUE", referenceId: params.movementId },
    });
    if (existing) return existing;

    const entryDate = new Date();
    await this.assertAccountingPeriodOpen(entryDate, db);

    const cogsAccount = await this.getOrCreateAccount(
      {
        code: "5010",
        name: "Direct Project Costs (Materials & Subcontractors)",
        nameAr: "التكاليف المباشرة للمشاريع (مواد ومقاولي باطن)",
        type: "EXPENSE",
        category: "DIRECT_COSTS",
      },
      db
    );
    const invAccount = await this.getOrCreateAccount(
      {
        code: "1300",
        name: "Inventory & Materials In-Transit",
        nameAr: "المخزون والمواد في الطريق",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      db
    );

    const jvCode = await this.generateJvCode("JV-MAT", db);
    const journalEntry = await postJournalEntry(db, {
      code: jvCode,
      entryDate,
      description: `Warehouse Material Issue ${params.movementCode} (${params.materialName}) to Project ${params.projectCode}`,
      referenceType: "MATERIAL_ISSUE",
      referenceId: params.movementId,
      lines: [
        {
          accountId: cogsAccount.id,
          debit: issueAmount,
          credit: 0,
          description: `Dr 5010 Direct Project Material Cost: ${params.materialName} -> ${params.projectCode}`,
        },
        {
          accountId: invAccount.id,
          debit: 0,
          credit: issueAmount,
          description: `Cr 1300 Inventory Stock Issued: ${params.movementCode}`,
        },
      ],
      actor: params.performedBy,
      auditDetails: `Posted Material Issue GL ${jvCode} (${params.movementCode} -> ${params.projectCode}): Dr 5010 / Cr 1300 SAR ${issueAmount.toFixed(2)}.`,
    });
    return journalEntry;
  }
}
