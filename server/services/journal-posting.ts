import { roundHalala, logAudit } from "../utils";
import { AccountingAutomationService } from "./accounting-automation.service";

export const MANUAL_CONTROL_ACCOUNT_CODES = new Set([
  "1010",
  "1025",
  "1200",
  "2010",
  "2050",
  "1300",
]);

export interface JournalLineInput {
  accountId?: string;
  accountCode?: string;
  debit?: number | null;
  credit?: number | null;
  description?: string | null;
}

export interface PostJournalEntryInput {
  code?: string;
  codePrefix?: string;
  entryDate?: Date;
  description: string;
  referenceType: string;
  referenceId?: string | null;
  status?: string;
  lines: JournalLineInput[];
  actor?: any;
  auditAction?: string;
  auditDetails?: string;
  /**
   * Synchronize Account.balance for every posted line according to its normal balance
   * (ASSET / EXPENSE: debit - credit; LIABILITY / EQUITY / REVENUE: credit - debit).
   * Defaults to true. Set to false only when caller manages Account.balance explicitly
   * inside the same transaction (e.g. conditional clearing-account reservation).
   */
  updateAccountBalances?: boolean;
  /**
   * Forbid posting to control accounts (used by manual journal entries).
   */
  forbidControlAccounts?: boolean;
  /**
   * If true, zero-only lines (debit === 0 && credit === 0) are dropped before validation.
   * Defaults to false (strict mode rejects zero-only lines).
   */
  skipZeroLines?: boolean;
  /**
   * Override audit logging if caller writes a richer custom audit record in the same tx.
   * Defaults to true (always writes an audit log with actor id).
   */
  writeAuditLog?: boolean;
}

export class JournalPostingError extends Error {
  httpStatus: number;
  code: string;
  totalDebit?: number;
  totalCredit?: number;
  discrepancy?: number;

  constructor(
    message: string,
    httpStatus: number,
    code: string,
    meta?: { totalDebit?: number; totalCredit?: number; discrepancy?: number }
  ) {
    super(message);
    this.name = "JournalPostingError";
    this.httpStatus = httpStatus;
    this.code = code;
    if (meta) {
      this.totalDebit = meta.totalDebit;
      this.totalCredit = meta.totalCredit;
      this.discrepancy = meta.discrepancy;
    }
  }
}

/**
 * Single authoritative entry point for creating every JournalEntry in the ERP.
 * Enforces:
 *  (a) Open accounting period via AccountingAutomationService.assertAccountingPeriodOpen
 *  (b) Halala rounding on each line and balanced totals within 0.005 SAR (HTTP 409 otherwise)
 *  (c) Rejection of negative amounts, dual-sided lines, zero-only lines, < 2 effective lines,
 *      and unknown or inactive Chart of Accounts entries (plus optional control-account guard)
 *  (d) Header totalDebit/totalCredit strictly derived from rounded lines
 *  (e) Atomic Account.balance synchronization (unless caller opts out for custom guard)
 *  (f) Audit log recorded with actor inside the same transaction
 */
export async function postJournalEntry(tx: any, input: PostJournalEntryInput) {
  if (!tx || typeof tx.journalEntry?.create !== "function") {
    throw new JournalPostingError("A valid Prisma client or transaction is required.", 500, "INVALID_TX");
  }

  const description = String(input.description || "").trim();
  if (!description) {
    throw new JournalPostingError("Journal entry description is required.", 400, "MISSING_DESCRIPTION");
  }

  const referenceType = String(input.referenceType || "").trim();
  if (!referenceType) {
    throw new JournalPostingError("Journal entry referenceType is required.", 400, "MISSING_REFERENCE_TYPE");
  }

  const entryDate = input.entryDate instanceof Date ? input.entryDate : new Date(input.entryDate || Date.now());
  if (Number.isNaN(entryDate.getTime())) {
    throw new JournalPostingError("Invalid journal entryDate.", 400, "INVALID_ENTRY_DATE");
  }

  const status = String(input.status || "POSTED").trim().toUpperCase();

  // (a) Enforce open accounting period
  await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

  // (b) & (c) Validate and round lines
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length === 0) {
    throw new JournalPostingError(
      "Journal entry must contain at least two balanced line items.",
      400,
      "EMPTY_JOURNAL_ENTRY"
    );
  }

  const normalizedLines: Array<{
    accountId?: string;
    accountCode?: string;
    debit: number;
    credit: number;
    description: string | null;
  }> = [];

  for (const raw of rawLines) {
    const rawDebit = raw.debit === undefined || raw.debit === null ? 0 : Number(raw.debit);
    const rawCredit = raw.credit === undefined || raw.credit === null ? 0 : Number(raw.credit);

    if (!Number.isFinite(rawDebit) || !Number.isFinite(rawCredit)) {
      throw new JournalPostingError(
        "Journal line amounts must be finite numbers.",
        400,
        "INVALID_JOURNAL_LINE"
      );
    }
    if (rawDebit < 0 || rawCredit < 0) {
      throw new JournalPostingError(
        "Journal line debit and credit amounts cannot be negative.",
        400,
        "NEGATIVE_JOURNAL_LINE"
      );
    }

    const debit = roundHalala(rawDebit);
    const credit = roundHalala(rawCredit);

    if (debit === 0 && credit === 0) {
      if (input.skipZeroLines) {
        continue;
      }
      throw new JournalPostingError(
        "Journal line cannot have both debit and credit equal to zero.",
        400,
        "ZERO_JOURNAL_LINE"
      );
    }

    if (debit > 0 && credit > 0) {
      throw new JournalPostingError(
        "A single journal line cannot carry both positive debit and positive credit.",
        400,
        "DUAL_SIDED_JOURNAL_LINE"
      );
    }

    const accountId = raw.accountId ? String(raw.accountId).trim() : undefined;
    const accountCode = raw.accountCode ? String(raw.accountCode).trim() : undefined;
    if (!accountId && !accountCode) {
      throw new JournalPostingError(
        "Each journal line must specify an accountId or accountCode.",
        400,
        "MISSING_ACCOUNT_REFERENCE"
      );
    }

    normalizedLines.push({
      accountId,
      accountCode,
      debit,
      credit,
      description: raw.description ? String(raw.description).trim() : null,
    });
  }

  if (normalizedLines.length < 2) {
    throw new JournalPostingError(
      "Journal entry must contain at least two non-zero line items.",
      400,
      "INSUFFICIENT_JOURNAL_LINES"
    );
  }

  // (d) Compute header totals strictly from rounded lines
  const totalDebit = roundHalala(normalizedLines.reduce((sum, ln) => sum + ln.debit, 0));
  const totalCredit = roundHalala(normalizedLines.reduce((sum, ln) => sum + ln.credit, 0));
  const discrepancy = roundHalala(Math.abs(totalDebit - totalCredit));

  if (totalDebit <= 0 || totalCredit <= 0) {
    throw new JournalPostingError(
      "Journal entry total must be strictly positive.",
      400,
      "ZERO_TOTAL_JOURNAL_ENTRY"
    );
  }

  if (discrepancy > 0.005) {
    throw new JournalPostingError(
      `Unbalanced journal entry (${referenceType}): Total Debits (${totalDebit}) !== Total Credits (${totalCredit}), discrepancy ${discrepancy}.`,
      409,
      "UNBALANCED_JOURNAL_ENTRY",
      { totalDebit, totalCredit, discrepancy }
    );
  }

  // Resolve and verify every referenced GL account exists and is active
  const neededIds = Array.from(
    new Set(normalizedLines.map((l) => l.accountId).filter((v): v is string => Boolean(v)))
  );
  const neededCodes = Array.from(
    new Set(normalizedLines.map((l) => l.accountCode).filter((v): v is string => Boolean(v)))
  );

  const orClauses: any[] = [];
  if (neededIds.length > 0) orClauses.push({ id: { in: neededIds } });
  if (neededCodes.length > 0) orClauses.push({ code: { in: neededCodes } });

  const accounts = await tx.account.findMany({
    where: orClauses.length === 1 ? orClauses[0] : { OR: orClauses },
  });

  const byId = new Map<string, any>(accounts.map((a: any) => [a.id, a]));
  const byCode = new Map<string, any>(accounts.map((a: any) => [a.code, a]));

  const resolvedLines = normalizedLines.map((ln) => {
    const acc = ln.accountId ? byId.get(ln.accountId) : byCode.get(ln.accountCode!);
    if (!acc) {
      throw new JournalPostingError(
        `GL Account '${ln.accountId || ln.accountCode}' does not exist in the Chart of Accounts.`,
        400,
        "ACCOUNT_NOT_FOUND"
      );
    }
    if (!acc.isActive) {
      throw new JournalPostingError(
        `GL Account '${acc.code} - ${acc.name}' is inactive and cannot be posted to.`,
        400,
        "ACCOUNT_INACTIVE"
      );
    }
    if (input.forbidControlAccounts && (MANUAL_CONTROL_ACCOUNT_CODES.has(acc.code) || acc.isControl)) {
      throw new JournalPostingError(
        `Control account '${acc.code} - ${acc.name}' cannot be posted via MANUAL journal entries. Use the appropriate sub-ledger module.`,
        400,
        "CONTROL_ACCOUNT_MANUAL_POSTING_BLOCKED"
      );
    }
    return {
      account: acc,
      accountId: acc.id,
      debit: ln.debit,
      credit: ln.credit,
      description: ln.description,
    };
  });

  const code = input.code
    ? String(input.code).trim()
    : await AccountingAutomationService.generateJvCode(input.codePrefix || "JV", tx);

  const createdEntry = await tx.journalEntry.create({
    data: {
      code,
      entryDate,
      description,
      referenceType,
      referenceId: input.referenceId ?? null,
      status,
      totalDebit,
      totalCredit,
      lines: {
        create: resolvedLines.map((ln) => ({
          accountId: ln.accountId,
          debit: ln.debit,
          credit: ln.credit,
          description: ln.description,
        })),
      },
    },
    include: {
      lines: {
        include: { account: true },
      },
    },
  });

  // Synchronize Account.balance unless caller manages balances explicitly
  if (status === "POSTED" && input.updateAccountBalances !== false) {
    const balanceDeltas = new Map<string, number>();
    for (const ln of resolvedLines) {
      const isDebitNormal = ["ASSET", "EXPENSE"].includes(String(ln.account.type || "").toUpperCase());
      const delta = roundHalala(isDebitNormal ? ln.debit - ln.credit : ln.credit - ln.debit);
      if (Math.abs(delta) > 0.0001) {
        balanceDeltas.set(ln.accountId, roundHalala((balanceDeltas.get(ln.accountId) || 0) + delta));
      }
    }
    for (const [accountId, delta] of balanceDeltas.entries()) {
      if (Math.abs(delta) > 0.0001) {
        await tx.account.update({
          where: { id: accountId },
          data: {
            balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) },
          },
        });
      }
    }
  }

  // (e) Write audit log with actor id
  if (input.writeAuditLog !== false) {
    const auditDetails =
      input.auditDetails ||
      `Posted journal entry ${createdEntry.code} (${referenceType}: SAR ${totalDebit.toFixed(2)}) — ${description}`;
    await logAudit(
      input.auditAction || "CREATE",
      "JournalEntry",
      createdEntry.id,
      auditDetails,
      input.actor || "System",
      tx
    );
  }

  return createdEntry;
}
