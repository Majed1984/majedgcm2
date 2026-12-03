import crypto from "crypto";
import { prisma, logAudit, roundHalala, getSystemSettings } from "../utils";
import type { AuditUserActor } from "../../src/lib/erp-engines";

export interface GrnPostingParams {
  grnId: string;
  totalReceivedValue?: number;
  description?: string;
  performedByRole?: string;
  debitAccountCode?: string;
  creditAccountCode?: string;
  txClient?: any;
}

export interface InvoicePostingParams {
  invoiceId: string;
  performedByRole?: string;
  txClient?: any;
  requireExistingAccounts?: boolean;
}

export interface PayrollDisbursementPostingParams {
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
    loanDeduction?: number | null;
    gosiEmployee?: number | null;
    gosiEmployer?: number | null;
    eosbAccrual?: number | null;
  }>;
  performedBy?: AuditUserActor;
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
        code: "1300",
        name: "Inventory & Materials In-Transit",
        nameAr: "المخزون والمواد في الطريق",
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
    const lockedPeriod = await db.accountingPeriod.findFirst({
      where: {
        isLocked: true,
        startDate: { lte: entryDate },
        endDate: { gte: entryDate },
      },
      include: { fiscalYear: true },
    });
    if (lockedPeriod) {
      const err: any = new Error(
        `Accounting period ${lockedPeriod.name} (${lockedPeriod.fiscalYear?.code || "FY"}) is LOCKED. Journal postings dated ${entryDate.toISOString().slice(0, 10)} are forbidden.`
      );
      err.httpStatus = 423;
      err.code = "ACCOUNTING_PERIOD_LOCKED";
      throw err;
    }

    const closedFy = await db.fiscalYear.findFirst({
      where: {
        status: "CLOSED",
        startDate: { lte: entryDate },
        endDate: { gte: entryDate },
      },
    });
    if (closedFy) {
      const err: any = new Error(
        `Fiscal year ${closedFy.code} is CLOSED. Postings dated ${entryDate.toISOString().slice(0, 10)} are forbidden.`
      );
      err.httpStatus = 423;
      err.code = "FISCAL_YEAR_CLOSED";
      throw err;
    }
  }

  /**
   * Helper to retrieve or automatically initialize standard SOCPA Chart of Accounts
   */
  private static async getOrCreateAccount(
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
    const year = new Date().getFullYear();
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
    const {
      grnId,
      performedByRole = "Storekeeper",
      debitAccountCode = "5010",
      creditAccountCode = "2010",
      txClient,
    } = params;

    const runInTx = async (tx: any) => {
      const existingJv = await tx.journalEntry.findUnique({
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

      const grn = await tx.grn.findUnique({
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

      let amount = params.totalReceivedValue;
      if (amount === undefined) {
        if (grn.po && grn.po.items.length > 0) {
          amount = grn.po.items.reduce((sum: number, item: any) => {
            const qty = item.receivedQuantity > 0 ? item.receivedQuantity : item.quantity;
            return roundHalala(sum + roundHalala(qty * item.unitPrice));
          }, 0);
        } else {
          amount = grn.po?.totalAmount || 0;
        }
      }

      const postingAmount = roundHalala(amount);
      if (postingAmount <= 0) {
        console.warn(`[AccountingAutomation] Skipping GL posting for GRN ${grn.code}: Calculated amount is 0.`);
        return null;
      }

      const totalDebit = postingAmount;
      const totalCredit = postingAmount;
      if (Math.abs(totalDebit - totalCredit) >= 0.001) {
        throw new Error(`Unbalanced GRN journal entry: Debit ${totalDebit} !== Credit ${totalCredit}`);
      }

      const debitAccountMeta = debitAccountCode === "1300"
        ? {
            code: "1300",
            name: "Inventory & Materials In-Transit",
            nameAr: "المخزون والمواد في الطريق",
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

      const debitAccount = await this.getOrCreateAccount(debitAccountMeta, tx);
      const creditAccount = await this.getOrCreateAccount(creditAccountMeta, tx);

      const jvCode = await this.generateJvCode("JV-GRN", tx);
      const entryDate = new Date();
      await this.assertAccountingPeriodOpen(entryDate, tx);

      const entry = await tx.journalEntry.create({
        data: {
          code: jvCode,
          entryDate,
          description: `Automated Goods Receipt accrual for GRN ${grn.code} (PO ${grn.po.code})`,
          referenceType: "GRN",
          referenceId: grn.id,
          status: "POSTED",
          totalDebit,
          totalCredit,
          lines: {
            create: [
              {
                accountId: debitAccount.id,
                debit: totalDebit,
                credit: 0,
                description: `Debit ${debitAccount.code} (${debitAccount.name}): Received goods for PO ${grn.po.code} under GRN ${grn.code}`,
              },
              {
                accountId: creditAccount.id,
                debit: 0,
                credit: totalCredit,
                description: `Credit ${creditAccount.code} (${creditAccount.name}): Liability accrual for GRN ${grn.code} (PO ${grn.po.code})`,
              },
            ],
          },
        },
        include: { lines: { include: { account: true } } },
      });

      const applyAccountDelta = async (account: { id: string; type: string }, debit: number, credit: number) => {
        const isDebitNormal = account.type === "ASSET" || account.type === "EXPENSE";
        const delta = roundHalala(isDebitNormal ? debit - credit : credit - debit);
        if (delta === 0) return;
        await tx.account.update({
          where: { id: account.id },
          data: {
            balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) },
          },
        });
      };

      await applyAccountDelta(debitAccount, totalDebit, 0);
      await applyAccountDelta(creditAccount, 0, totalCredit);

      await logAudit(
        "CREATE",
        "JournalEntry",
        entry.id,
        `Posted automated GL journal ${entry.code} for GRN ${grn.code}: SAR ${postingAmount.toLocaleString()} (Dr ${debitAccount.code} / Cr ${creditAccount.code}).`,
        performedByRole,
        tx
      );

      return entry;
    };

    if (txClient) {
      return await runInTx(txClient);
    }
    return await prisma.$transaction(async (tx) => runInTx(tx));
  }

  /**
   * Automatic SOCPA posting on Finance Invoice Clearance / Issuance:
   * - Debit Account 1200 (Accounts Receivable - Trade Debtors) for Gross Total Inc. VAT
   * - Credit Account 4010 (Contracting Revenue) for Net Amount (Ex-VAT)
   * - Credit Account 2050 (VAT Output Tax Payable) for VAT
   * Enforces unique (referenceType='INVOICE', referenceId=invoice.id) posting reference.
   */
  public static async postInvoiceClearedAndIssued(params: InvoicePostingParams) {
    const { invoiceId, performedByRole = "Finance Manager", txClient, requireExistingAccounts = false } = params;
    const db = txClient || prisma;

    const existingEntry = await db.journalEntry.findUnique({
      where: {
        referenceType_referenceId: {
          referenceType: "INVOICE",
          referenceId: invoiceId,
        },
      },
      include: { lines: true },
    });

    if (existingEntry) {
      return existingEntry;
    }

    const invoice = await db.financeInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        client: true,
        request: true,
        lines: true,
      },
    });

    if (!invoice) {
      throw new Error(`FinanceInvoice with ID ${invoiceId} not found.`);
    }

    const settings = await getSystemSettings(db);
    const vatRate = Number(settings.vatRate ?? 0.15);

    const netAmount = roundHalala(invoice.amount);
    if (netAmount <= 0) {
      throw new Error(`Cannot post GL journal for Invoice ${invoice.code}: Net amount must be greater than zero.`);
    }

    const vatAmount =
      invoice.vatAmount !== null && invoice.vatAmount !== undefined
        ? roundHalala(invoice.vatAmount)
        : roundHalala(netAmount * vatRate);
    const grossTotal =
      invoice.grossAmount !== null && invoice.grossAmount !== undefined
        ? roundHalala(invoice.grossAmount)
        : roundHalala(netAmount + vatAmount);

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

    const retentionDeducted = roundHalala(invoice.request?.retentionDeducted || 0);
    const creditRevenue = netAmount;
    const totalDebit = grossTotal;
    const totalCredit = roundHalala(creditRevenue + vatAmount);

    if (Math.abs(totalDebit - totalCredit) >= 0.001) {
      throw new Error(`Unbalanced Invoice journal entry: Debit ${totalDebit} !== Credit ${totalCredit}`);
    }

    const jvCode = await this.generateJvCode("JV-INV", db);
    const entryDate = new Date();
    await this.assertAccountingPeriodOpen(entryDate, db);

    const journalEntry = await db.journalEntry.create({
      data: {
        code: jvCode,
        entryDate,
        description: `Automated revenue recognition & ZATCA Phase 2 VAT accrual for Customer Invoice ${invoice.code} (${invoice.client?.name || "Client"})`,
        referenceType: "INVOICE",
        referenceId: invoice.id,
        status: "POSTED",
        totalDebit,
        totalCredit,
        lines: {
          create: [
            {
              accountId: arAccount.id,
              debit: totalDebit,
              credit: 0,
              description: `Debit Accounts Receivable 1200: Gross Total Inc. VAT for Invoice ${invoice.code}`,
            },
            {
              accountId: revAccount.id,
              debit: 0,
              credit: creditRevenue,
              description: `Credit Contracting Revenue 4010: Net Amount for Invoice ${invoice.code}${retentionDeducted > 0 ? ` (Retention adjusted: SAR ${retentionDeducted.toFixed(2)})` : ""}`,
            },
            {
              accountId: vatAccount.id,
              debit: 0,
              credit: vatAmount,
              description: `Credit VAT Output Tax Payable 2050 to ZATCA for Invoice ${invoice.code}`,
            },
          ],
        },
      },
      include: { lines: true },
    });

    await db.account.update({
      where: { id: arAccount.id },
      data: { balance: { increment: grossTotal } },
    });
    await db.account.update({
      where: { id: revAccount.id },
      data: { balance: { increment: creditRevenue } },
    });
    await db.account.update({
      where: { id: vatAccount.id },
      data: { balance: { increment: vatAmount } },
    });

    await logAudit(
      "CREATE",
      "JournalEntry",
      journalEntry.id,
      `Posted automated GL journal ${journalEntry.code} for Invoice ${invoice.code}: Dr 1200 SAR ${grossTotal.toLocaleString()} | Cr 4010 SAR ${creditRevenue.toLocaleString()} | Cr 2050 SAR ${vatAmount.toLocaleString()}.`,
      performedByRole,
      db
    );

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

    let creditAccount = await db.account.findUnique({ where: { code: "1010" } });
    if (creditAccount) {
      if (!creditAccount.isActive) {
        const err: any = new Error(
          "GL_ACCOUNT_INACTIVE: SOCPA account 1010 (Cash and Bank Balances) is inactive. Payroll disbursement rolled back."
        );
        err.httpStatus = 500;
        err.code = "GL_ACCOUNT_MISSING";
        throw err;
      }
    } else {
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
    await this.assertAccountingPeriodOpen(entryDate, db);

    const journalEntry = await db.journalEntry.create({
      data: {
        code: jvCode,
        entryDate,
        description: `Automated payroll disbursement for Batch ${batch.code} (${batch.name})`,
        referenceType: "PAYROLL_BATCH",
        referenceId: batch.id,
        status: "POSTED",
        totalDebit,
        totalCredit,
        lines: {
          create: [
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
        },
      },
      include: { lines: { include: { account: true } } },
    });

    const applyAccountDelta = async (account: { id: string; type: string }, debit: number, credit: number) => {
      const isDebitNormal = account.type === "ASSET" || account.type === "EXPENSE";
      const delta = roundHalala(isDebitNormal ? debit - credit : credit - debit);
      if (delta === 0) return;
      await db.account.update({
        where: { id: account.id },
        data: {
          balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) },
        },
      });
    };

    await applyAccountDelta(debitAccount, postAmount, 0);
    await applyAccountDelta(creditAccount, 0, postAmount);

    await logAudit(
      "CREATE",
      "JournalEntry",
      journalEntry.id,
      `Posted automated GL journal ${journalEntry.code} for Payroll Batch ${batch.code}: SAR ${postAmount.toFixed(2)} (Dr ${debitAccount.code} / Cr ${creditAccount.code}).`,
      performedBy,
      db
    );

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
    const { batch, payslips, performedBy = "Finance", txClient } = params;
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

    const totalExpenseDebit = roundHalala(netPayable + totalGosi + totalEosb + totalLoanRecovery);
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
        description: `Payroll Expense, GOSI & EOSB Accrual for Batch ${batch.code}`,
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
    const entryDate = new Date();
    await this.assertAccountingPeriodOpen(entryDate, db);
    const journalEntry = await db.journalEntry.create({
      data: {
        code: jvCode,
        entryDate,
        description: `Stage 1 Payroll Accrual (Salaries, GOSI, EOSB & Loan Recovery) for Batch ${batch.code}`,
        referenceType: "PAYROLL_ACCRUAL",
        referenceId: batch.id,
        status: "POSTED",
        totalDebit,
        totalCredit,
        lines: {
          create: linesToCreate.map((l) => ({
            accountId: l.account.id,
            debit: l.debit,
            credit: l.credit,
            description: l.description,
          })),
        },
      },
      include: { lines: { include: { account: true } } },
    });

    for (const line of linesToCreate) {
      const isDebitNormal = line.account.type === "ASSET" || line.account.type === "EXPENSE";
      const delta = roundHalala(isDebitNormal ? line.debit - line.credit : line.credit - line.debit);
      if (delta !== 0) {
        await db.account.update({
          where: { id: line.account.id },
          data: {
            balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) },
          },
        });
      }
    }

    await logAudit(
      "CREATE",
      "JournalEntry",
      journalEntry.id,
      `Posted Stage 1 Payroll Accrual JV ${journalEntry.code} for Batch ${batch.code}: Total Expense SAR ${totalExpenseDebit.toFixed(2)} (Net Payable SAR ${netPayable.toFixed(2)}, GOSI SAR ${totalGosi.toFixed(2)}, EOSB SAR ${totalEosb.toFixed(2)}, Loan Recovery SAR ${totalLoanRecovery.toFixed(2)})`,
      performedBy,
      db
    );

    return journalEntry;
  }
}
