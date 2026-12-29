import { sendRouteError, sendServerError } from "../lib/http-runtime";
import crypto from "node:crypto";
import express from "express";
import { z } from "zod";
import {
  prisma,
  generateCode,
  hasPermission,
  maskEntity,
  logAudit,
  roundHalala,
  withSerializableTransaction,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders,
  getSystemSettings,
  formatZodValidationError,
} from "../utils";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { postJournalEntry } from "../services/journal-posting";
import { postingBank } from "../services/posting-bank";
import { getAvailableRetention } from "../services/contract-retention";

const router = express.Router();

/**
 * Helper to post a balanced multi-line GL Journal Entry inside an active transaction `tx`,
 * honoring Accounting Period Locks and synchronizing Account.balance atomically.
 */
async function postBalancedGlInTx(params: {
  tx: any;
  jvPrefix: string;
  entryDate?: Date;
  description: string;
  referenceType: string;
  referenceId: string;
  lines: Array<{ accountCode: string; debit: number; credit: number; description: string }>;
  actor: any;
}) {
  const { tx, jvPrefix, description, referenceType, referenceId, lines, actor } = params;
  const entryDate = params.entryDate || new Date();

  await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);
  await AccountingAutomationService.ensureChartOfAccounts(tx);

  const resolvedLines: Array<{ account: any; debit: number; credit: number; description: string }> = [];
  for (const ln of lines) {
    const d = roundHalala(Math.max(0, Number(ln.debit || 0)));
    const c = roundHalala(Math.max(0, Number(ln.credit || 0)));
    if (d === 0 && c === 0) continue;
    const acc = await tx.account.findUnique({ where: { code: ln.accountCode } });
    if (!acc || !acc.isActive) {
      const err: any = new Error(`GL_ACCOUNT_MISSING: Required SOCPA account ${ln.accountCode} is missing or inactive.`);
      err.httpStatus = 500;
      throw err;
    }
    resolvedLines.push({ account: acc, debit: d, credit: c, description: ln.description });
  }

  const totalDebit = roundHalala(resolvedLines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = roundHalala(resolvedLines.reduce((s, l) => s + l.credit, 0));
  if (resolvedLines.length < 2 || Math.abs(totalDebit - totalCredit) >= 0.001) {
    const err: any = new Error(`Unbalanced GL Journal Entry (${referenceType}): Debit ${totalDebit} !== Credit ${totalCredit}`);
    err.httpStatus = 400;
    throw err;
  }

  const jvCode = await AccountingAutomationService.generateJvCode(jvPrefix, tx);
  return postJournalEntry(tx, {
    code: jvCode,
    entryDate,
    description,
    referenceType,
    referenceId,
    lines: resolvedLines.map((l) => ({
      accountId: l.account.id,
      debit: l.debit,
      credit: l.credit,
      description: l.description,
    })),
    actor,
    auditDetails: `${jvCode}: ${description} (SAR ${totalDebit.toFixed(2)})`,
  });
}

// ============================================================================
// 1. BANK ACCOUNTS & BANK RECONCILIATION
// ============================================================================
router.get("/banks", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawBanks, total] = await Promise.all([
      prisma.bankAccount.findMany({
        include: {
          glAccount: { select: { id: true, code: true, name: true, balance: true } },
          _count: { select: { payments: true, vendorBills: true, pdcs: true, reconciliations: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.bankAccount.count(),
    ]);
    const { items: banks } = applyPaginationHeaders(res, rawBanks, pagination.limit, total);
    res.json(maskEntity(banks, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list bank accounts");
  }
});

router.post("/banks", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { bankName, accountName, accountNumber, iban, currency, glAccountId, openingBalance } = req.body;
    if (!bankName || !accountName || !accountNumber) {
      return res.status(400).json({ error: "bankName, accountName, and accountNumber are required." });
    }
    if (iban && !/^SA\d{22}$/i.test(String(iban).replace(/\s+/g, ""))) {
      return res.status(400).json({ error: "Invalid Saudi IBAN format (must match SA + 22 digits)." });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const code = await generateCode("BankAccount", "treasury", undefined, tx);
      if (!Number.isFinite(Number(openingBalance || 0))) {
        const err: any = new Error("Opening balance must be finite.");
        err.httpStatus = 400;
        throw err;
      }
      const openBal = roundHalala(Number(openingBalance || 0));
      const defaultGl = glAccountId
        ? await tx.account.findUnique({ where: { id: String(glAccountId) } })
        : await tx.account.findUnique({ where: { code: "1010" } });

      if (glAccountId && (!defaultGl || !defaultGl.isActive || defaultGl.type !== "ASSET")) {
        const err: any = new Error("Selected GL account is missing, inactive, or not an ASSET account.");
        err.httpStatus = defaultGl && !defaultGl.isActive ? 409 : 400;
        err.code = "INVALID_BANK_LEDGER";
        throw err;
      }

      const bank = await tx.bankAccount.create({
        data: {
          code,
          bankName: String(bankName).trim(),
          accountName: String(accountName).trim(),
          accountNumber: String(accountNumber).trim(),
          iban: iban ? String(iban).replace(/\s+/g, "").toUpperCase() : null,
          currency: String(currency || "SAR").trim().toUpperCase(),
          glAccountId: defaultGl?.id || null,
          openingBalance: openBal,
          currentBalance: openBal,
          isActive: true,
        },
        include: { glAccount: { select: { id: true, code: true, name: true, balance: true } } },
      });

      if (openBal > 0) {
        const cashGl = defaultGl && defaultGl.isActive ? defaultGl : await tx.account.findUnique({ where: { code: "1010" } });
        const equityGl = await tx.account.findUnique({ where: { code: "3010" } });
        if (cashGl && cashGl.isActive && equityGl && equityGl.isActive) {
          await postBalancedGlInTx({
            tx,
            jvPrefix: "JV-BNK",
            description: `Opening Balance for Bank Account ${bank.code} (${bank.bankName} - ${bank.accountName})`,
            referenceType: "BANK_OPENING",
            referenceId: bank.id,
            lines: [
              { accountCode: cashGl.code, debit: openBal, credit: 0, description: `Opening bank balance ${bank.code}` },
              { accountCode: equityGl.code, debit: 0, credit: openBal, description: `Opening equity offset for ${bank.code}` },
            ],
            actor: actor || role,
          });
        }
      }

      await logAudit("CREATE", "BankAccount", bank.id, `Created Bank Account ${bank.code} (${bank.bankName} - ${bank.accountName})`, actor || role, tx);
      return bank;
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.statusCode || e?.httpStatus, "Failed to create bank account", () => ({ error: e.message || "Failed to create bank account", ...(e.code ? { code: e.code } : {}) }));
  }
});

router.get("/reconciliations", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawItems, total] = await Promise.all([
      prisma.bankReconciliation.findMany({
        include: {
          bankAccount: { select: { id: true, code: true, bankName: true, accountName: true, currentBalance: true } },
          lines: { orderBy: { transactionDate: "asc" } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.bankReconciliation.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list bank reconciliations");
  }
});

router.post("/reconciliations", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { bankAccountId, statementDate, statementBalance, lines, notes } = req.body;
    if (!bankAccountId || !statementDate || statementBalance === undefined) {
      return res.status(400).json({ error: "bankAccountId, statementDate, and statementBalance are required." });
    }
    const recon = await withSerializableTransaction(async tx => {
    const prisma = tx;
    await tx.bankAccount.updateMany({ where: { id: String(bankAccountId) }, data: { id: String(bankAccountId) } });
    const bank = await prisma.bankAccount.findUnique({ where: { id: String(bankAccountId) } });
    if (!bank) throw Object.assign(new Error("Bank account not found."), { httpStatus: 404 });

    if (!Number.isFinite(Number(statementBalance)) || !Number.isFinite(new Date(statementDate).getTime()) || (Array.isArray(lines) && lines.some((line: any) => !Number.isFinite(Number(line.amount)) || !Number.isFinite(new Date(line.transactionDate || statementDate).getTime())))) throw Object.assign(new Error("Finite balances, line amounts, and valid dates are required."), { httpStatus: 400 });
    const stmtBal = roundHalala(Number(statementBalance));
    const cutoff = new Date(statementDate);
    cutoff.setUTCHours(23, 59, 59, 999);
    let bookBal = roundHalala(Number(bank.currentBalance || 0));
    if (bank.glAccountId) {
      const glLinesAsOf = await prisma.journalEntryLine.findMany({
        where: {
          accountId: bank.glAccountId,
          journalEntry: {
            status: "POSTED",
            entryDate: { lte: cutoff },
          },
        },
        select: { debit: true, credit: true },
      });
      bookBal = roundHalala(
        glLinesAsOf.reduce((sum: number, l: any) => sum + Number(l.debit || 0) - Number(l.credit || 0), 0)
      );
    }
    const diff = roundHalala(stmtBal - bookBal);
    const code = await generateCode("BankRecon", "treasury", undefined, tx);

    const parsedLines = Array.isArray(lines)
      ? lines.map((l: any) => ({
          transactionDate: new Date(l.transactionDate || statementDate),
          description: String(l.description || "Statement Line").trim(),
          reference: l.reference ? String(l.reference).trim() : null,
          amount: roundHalala(Number(l.amount || 0)),
          isMatched: false,
          journalEntryId: null,
        }))
      : [];

    const recon = await prisma.bankReconciliation.create({
      data: {
        code,
        bankAccountId: bank.id,
        statementDate: new Date(statementDate),
        statementBalance: stmtBal,
        bookBalance: bookBal,
        difference: diff,
        status: "OPEN",
        notes: notes ? String(notes).trim() : null,
        lines: { create: parsedLines },
      },
      include: { bankAccount: true, lines: true },
    });

    await logAudit("CREATE", "BankReconciliation", recon.id, `Opened Bank Reconciliation ${recon.code} for ${bank.bankName} (Stmt: ${stmtBal}, Book: ${bookBal}, Diff: ${diff})`, actor || role, tx);
    return recon;
    });
    res.status(201).json(maskEntity(recon, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to create bank reconciliation", () => ({ error: e.message || "Failed to create bank reconciliation" }));
  }
});

function reconciliationError(message: string, status = 409) {
  return Object.assign(new Error(message), { httpStatus: status });
}

async function validateReconciliationMatch(tx: any, recon: any, line: any, journalEntryId: string) {
  if (!Number.isFinite(line.amount) || line.amount === 0) throw reconciliationError("A finite, non-zero statement movement is required.",400);
  if (!recon.bankAccount.glAccountId) throw reconciliationError("Configure the bank's GL account before matching.");
  const journal = await tx.journalEntry.findUnique({ where: { id: journalEntryId }, include: { lines: true } });
  if (!journal || journal.status !== "POSTED") throw reconciliationError("A posted journal entry is required.", 400);
  const cutoff = new Date(recon.statementDate); cutoff.setUTCHours(23,59,59,999);
  if (journal.entryDate > cutoff) throw reconciliationError("The journal is dated after this bank statement.",400);
  if (journal.referenceType === "BANK_RECON_LINE") {
    const source = await tx.bankReconciliationLine.findUnique({where:{id:journal.referenceId},include:{reconciliation:true}});
    if (!source || source.reconciliation.bankAccountId !== recon.bankAccountId) throw reconciliationError("Adjustment belongs to another bank account.",400);
  } else {
    const shared = await tx.bankAccount.count({ where: {glAccountId:recon.bankAccount.glAccountId} }) > 1;
    let linkedBank: string | null | undefined;
    if (journal.referenceType === "PAYMENT")
      linkedBank = (await tx.payment.findUnique({where:{id:journal.referenceId}}))?.bankAccountId;
    if (journal.referenceType === "VENDOR_BILL_PAYMENT")
      linkedBank = (await tx.vendorBill.findUnique({where:{id:journal.referenceId}}))?.bankAccountId;
    if (journal.referenceType === "PAYROLL_BATCH")
      linkedBank = (await tx.payrollBatch.findUnique({where:{id:journal.referenceId}}))?.paymentBankAccountId;
    if ((shared || linkedBank) && linkedBank !== recon.bankAccountId)
      throw reconciliationError("A shared GL requires journal evidence linked to this specific bank account. Use a dedicated bank GL for general journal matches.",400);
  }
  const amount = roundHalala(journal.lines.filter((l: any) => l.accountId === recon.bankAccount.glAccountId)
    .reduce((sum: number, l: any) => sum + l.debit - l.credit, 0));
  if (Math.abs(amount - line.amount) >= 0.01 || amount === 0) throw reconciliationError("Journal bank movement does not match the signed statement amount.", 400);
  const duplicate = await tx.bankReconciliationLine.findFirst({ where: { id: { not: line.id }, journalEntryId, isMatched: true,
    reconciliation: { bankAccountId: recon.bankAccountId } } });
  if (duplicate) throw reconciliationError("This journal bank movement is already matched.");
}

router.put("/reconciliations/:id/match-line", async (req, res) => {
  try {
    const actor = (req as any).user;
    if (!hasPermission(actor?.role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });
    const { lineId } = req.body;
    if (!lineId || (req.body.isMatched !== undefined && typeof req.body.isMatched !== "boolean")) return res.status(400).json({ error: "A line ID and boolean match state are required." });
    const updated = await withSerializableTransaction(async tx => {
      await tx.bankReconciliation.updateMany({ where: { id: req.params.id }, data: { id: req.params.id } });
      const recon = await tx.bankReconciliation.findUnique({ where: { id: req.params.id }, include: { bankAccount: true } });
      if (!recon) throw reconciliationError("Reconciliation not found.", 404);
      if (recon.status !== "OPEN") throw reconciliationError("Only open reconciliations may be edited.");
      const line = await tx.bankReconciliationLine.findFirst({ where: { id: String(lineId), reconciliationId: recon.id } });
      if (!line) throw reconciliationError("Line not found in this reconciliation.", 404);
      const matched = req.body.isMatched !== false;
      const journalEntryId = req.body.journalEntryId || (req.body.journalEntryCode ? (await tx.journalEntry.findUnique({ where: { code: String(req.body.journalEntryCode).trim() }, select: { id: true } }))?.id : null);
      if (matched) {
        if (!journalEntryId) throw reconciliationError("A journal reference is required.", 400);
        // Lock the journal as well to serialize matches across separate reconciliation headers.
        await tx.journalEntry.updateMany({ where: { id: String(journalEntryId) }, data: { id: String(journalEntryId) } });
        await validateReconciliationMatch(tx, recon, line, String(journalEntryId));
      }
      const result = await tx.bankReconciliationLine.update({ where: { id: line.id }, data: { isMatched: matched, journalEntryId: matched ? String(journalEntryId) : null } });
      await logAudit("UPDATE", "BankReconciliation", recon.id, `${matched ? "Matched" : "Unmatched"} statement line ${line.id}`, actor, tx);
      return result;
    });
    res.json(updated);
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message })); }
});

// Explicit Finance-approved bank charges/interest are separate from reconciliation finalization.
router.post("/reconciliations/:id/adjustments", async (req, res) => {
  try {
    const actor = (req as any).user;
    if (!hasPermission(actor?.role, "finance", "approve")) return res.status(403).json({ error: "Finance approval permission is required." });
    const { lineId, category, evidenceReference } = req.body;
    if (!lineId || !["BANK_FEE", "BANK_INTEREST"].includes(category) || typeof evidenceReference !== "string" || evidenceReference.trim().length < 10) return res.status(400).json({ error: "Select a statement line and category, and provide the verified statement/evidence reference (at least 10 characters)." });
    const result = await withSerializableTransaction(async tx => {
      await tx.bankReconciliation.updateMany({where:{id:req.params.id},data:{id:req.params.id}});
      const recon = await tx.bankReconciliation.findUnique({where:{id:req.params.id},include:{bankAccount:{include:{glAccount:true}}}});
      if (!recon) throw reconciliationError("Reconciliation not found.",404);
      if (recon.status !== "OPEN") throw reconciliationError("Only open reconciliations allow adjustments.");
      const line = await tx.bankReconciliationLine.findFirst({where:{id:String(lineId),reconciliationId:recon.id}});
      if (!line) throw reconciliationError("Statement line not found.",404);
      const existing = await tx.journalEntry.findUnique({where:{referenceType_referenceId:{referenceType:"BANK_RECON_LINE",referenceId:line.id}},include:{lines:{include:{account:true}}}});
      if (existing) return {journalEntry:existing,idempotent:true};
      if (line.isMatched || line.journalEntryId) throw reconciliationError("This line already has matching evidence.");
      if (!Number.isFinite(line.amount) || line.amount === 0) throw reconciliationError("A finite non-zero statement movement is required.",400);
      if ((category === "BANK_FEE" && line.amount >= 0) || (category === "BANK_INTEREST" && line.amount <= 0)) throw reconciliationError("Adjustment category does not match the signed statement movement.",400);
      const account = recon.bankAccount.glAccount;
      if (!account?.isActive || account.type !== "ASSET") throw reconciliationError("An active bank asset GL account is required.");
      await tx.bankAccount.updateMany({where:{id:recon.bankAccountId},data:{id:recon.bankAccountId}});
      const amount = Math.abs(line.amount);
      const journalEntry = await postBalancedGlInTx({tx,jvPrefix:"JV-BANK",entryDate:line.transactionDate,
        description:`${category}: ${line.description}; evidence ${evidenceReference.trim()}`,referenceType:"BANK_RECON_LINE",referenceId:line.id,
        lines:category === "BANK_FEE" ? [{accountCode:"6050",debit:amount,credit:0,description:"Verified bank fee"},{accountCode:account.code,debit:0,credit:amount,description:"Bank fee payment"}]
          : [{accountCode:account.code,debit:amount,credit:0,description:"Verified bank interest"},{accountCode:"4090",debit:0,credit:amount,description:"Bank interest income"}],actor});
      await tx.financialAdjustment.create({data:{code:`BANK-${line.id}`,adjustmentType:category,partyName:recon.bankAccount.bankName,bankAccountId:recon.bankAccountId,amount,reason:evidenceReference.trim(),status:"POSTED",createdBy:actor.id,journalEntryId:journalEntry.id}});
      await tx.bankAccount.update({where:{id:recon.bankAccountId},data:{currentBalance:{increment:line.amount}}});
      await validateReconciliationMatch(tx,recon,line,journalEntry.id);
      await tx.bankReconciliationLine.update({where:{id:line.id},data:{isMatched:true,journalEntryId:journalEntry.id}});
      await logAudit("BANK_ADJUSTMENT_APPROVED","BankReconciliation",recon.id,JSON.stringify({lineId:line.id,category,evidenceReference:evidenceReference.trim(),journalEntryId:journalEntry.id}),actor,tx);
      return {journalEntry,idempotent:false};
    });
    res.json(maskEntity(result,actor.role));
  } catch (error: any) {sendRouteError(res, req, error, error?.httpStatus, "Unable to complete the request.", () => ({error:error.message}));}
});

router.post("/reconciliations/:id/finalize", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "approve")) return res.status(403).json({ error: "Finance approval permission is required." });
    const result = await withSerializableTransaction(async tx => {
      await tx.bankReconciliation.updateMany({ where: { id: req.params.id }, data: { id: req.params.id } });
      const recon = await tx.bankReconciliation.findUnique({ where: { id: req.params.id }, include: { bankAccount: true, lines: true } });
      if (!recon) throw reconciliationError("Reconciliation not found.", 404);
      if (recon.status !== "OPEN") throw reconciliationError("Reconciliation is already finalized.");
      if (!recon.lines.length || recon.lines.some(line => !line.isMatched || !line.journalEntryId)) throw reconciliationError("Match every statement line to posted bank evidence before finalizing.");
      for (const line of recon.lines) await validateReconciliationMatch(tx, recon, line, line.journalEntryId!);
      await tx.bankAccount.updateMany({ where: { id: recon.bankAccountId }, data: { id: recon.bankAccountId } });
      const bank = await tx.bankAccount.findUniqueOrThrow({ where: { id: recon.bankAccountId } });
      if (![recon.statementBalance, bank.currentBalance].every(Number.isFinite)) throw reconciliationError("Bank and statement balances must be finite.");
      const difference = roundHalala(recon.statementBalance - bank.currentBalance);
      if (Math.abs(difference) >= 0.01) throw reconciliationError("Unexplained difference remains. Post an approved, evidenced bank adjustment through Finance, then reconcile. Automatic balancing is prohibited.");
      const reconciliation = await tx.bankReconciliation.update({ where: { id: recon.id }, data: { bookBalance: bank.currentBalance,
        difference: 0, status: "RECONCILED", reconciledBy: actor?.name || actor?.email || role, reconciledAt: new Date() }, include: { bankAccount: true, lines: true } });
      await logAudit("UPDATE", "BankReconciliation", recon.id, `Finalized ${recon.code} against individually verified posted bank movements; no automatic adjustment`, actor, tx);
      return { reconciliation, journalEntry: null };
    });
    res.json(maskEntity(result, role));
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message })); }
});

async function validateActiveBankAccount(tx: any, bankAccountId: string) {
  const bank = await tx.bankAccount.findUnique({
    where: { id: bankAccountId },
    include: { glAccount: true },
  });
  if (!bank || !bank.isActive) {
    const err: any = new Error("Selected bank account does not exist or is inactive.");
    err.httpStatus = 400;
    err.code = "INVALID_BANK_ACCOUNT";
    throw err;
  }
  if (bank.glAccountId) {
    return await postingBank(tx, bankAccountId);
  }
  return bank;
}

function resolveBankGlCode(bank: any): string {
  return bank?.glAccount?.code || "1010";
}

// ============================================================================
// 2. POST-DATED CHEQUES (PDC) REGISTER & CLEARING / BOUNCE GL
// ============================================================================
router.get("/pdcs", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawPdcs, total] = await Promise.all([
      prisma.postDatedCheque.findMany({
        include: { bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } } },
        orderBy: [{ maturityDate: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.postDatedCheque.count(),
    ]);
    const { items: pdcs } = applyPaginationHeaders(res, rawPdcs, pagination.limit, total);
    res.json(maskEntity(pdcs, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list PDCs");
  }
});

router.post("/pdcs", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { direction, chequeNumber, bankName, bankAccountId, clientId, invoiceId, partyName, amount, issueDate, maturityDate, notes } = req.body;
    const dir = String(direction || "RECEIVABLE").toUpperCase();
    const amt = roundHalala(Number(amount || 0));
    if (!["RECEIVABLE", "PAYABLE"].includes(dir) || !chequeNumber || !bankName || !partyName || !Number.isSafeInteger(Math.round(amt*100)) || amt <= 0 || !maturityDate) {
      return res.status(400).json({ error: "direction (RECEIVABLE/PAYABLE), chequeNumber, bankName, partyName, positive amount, and maturityDate are required." });
    }
    if (dir === "RECEIVABLE" && !invoiceId) {
      return res.status(400).json({ error: "Receivable PDC must be linked to an issued invoice (invoiceId).", code: "PDC_INVOICE_REQUIRED" });
    }

    const code = await generateCode("PDC", "treasury");
    const result = await withSerializableTransaction(async (tx) => {
      const resolvedBankAccountId = bankAccountId ? String(bankAccountId).trim() : null;
      if (resolvedBankAccountId) {
        await validateActiveBankAccount(tx, resolvedBankAccountId);
      }

      let resolvedInvoiceId: string | null = null;
      let resolvedClientId: string | null = clientId ? String(clientId) : null;
      if (dir === "RECEIVABLE") {
        const inv = await tx.financeInvoice.findUnique({ where: { id: String(invoiceId) } });
        if (!inv) {
          throw Object.assign(new Error("Linked invoice not found for receivable PDC."), { httpStatus: 404, code: "PDC_INVOICE_NOT_FOUND" });
        }
        if (!inv.isIssued || inv.status === "CANCELLED" || inv.invoiceTypeCode === "381") {
          throw Object.assign(new Error("Receivable PDC must link to an active, issued customer invoice."), { httpStatus: 400, code: "PDC_INVALID_INVOICE" });
        }
        if (resolvedClientId && inv.clientId !== resolvedClientId) {
          throw Object.assign(new Error("Linked invoice does not belong to the specified client."), { httpStatus: 400, code: "PDC_CLIENT_MISMATCH" });
        }
        resolvedInvoiceId = inv.id;
        resolvedClientId = inv.clientId;
      }

      const pdc = await tx.postDatedCheque.create({
        data: {
          code,
          direction: dir,
          chequeNumber: String(chequeNumber).trim(),
          bankName: String(bankName).trim(),
          bankAccountId: resolvedBankAccountId,
          clientId: resolvedClientId,
          invoiceId: resolvedInvoiceId,
          partyName: String(partyName).trim(),
          amount: amt,
          issueDate: issueDate ? new Date(issueDate) : new Date(),
          maturityDate: new Date(maturityDate),
          status: dir === "RECEIVABLE" ? "RECEIVED" : "ISSUED",
          notes: notes ? String(notes).trim() : null,
        },
      });

      // Group 2e: For RECEIVABLE PDCs, do NOT credit AR (1200) before the cheque clears and allocates to the invoice.
      // For PAYABLE PDCs, retain Dr 2010 AP / Cr 2120 PDC Payable registration.
      let jv: any = null;
      if (dir === "PAYABLE") {
        jv = await postBalancedGlInTx({
          tx,
          jvPrefix: "JV-PDC",
          entryDate: pdc.issueDate,
          description: `${dir} PDC ${pdc.code} (#${pdc.chequeNumber}) — ${pdc.partyName}`,
          referenceType: "PDC_INIT",
          referenceId: pdc.id,
          lines: [
            { accountCode: "2010", debit: amt, credit: 0, description: `AP Settled by PDC ${pdc.chequeNumber}` },
            { accountCode: "2120", debit: 0, credit: amt, description: `PDC Payable ${pdc.chequeNumber}` },
          ],
          actor: actor || role,
        });
      } else {
        await logAudit("CREATE", "PostDatedCheque", pdc.id, `Registered Receivable PDC ${pdc.code} (#${pdc.chequeNumber}) linked to invoice ${resolvedInvoiceId}; AR untouched until clearance`, actor || role, tx);
      }

      const updated = await tx.postDatedCheque.update({
        where: { id: pdc.id },
        data: { ...(jv ? { journalEntryId: jv.id } : {}) },
        include: { bankAccount: true },
      });
      return { pdc: updated, journalEntry: jv };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to register PDC", () => ({ error: e.message || "Failed to register PDC", ...(e.code ? { code: e.code } : {}) }));
  }
});

router.put("/pdcs/:id/transition", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const nextStatus = String(req.body?.status || "").trim().toUpperCase();
    if (!["DEPOSITED", "CLEARED", "BOUNCED", "CANCELLED"].includes(nextStatus)) {
      return res.status(400).json({ error: "Allowed PDC transitions: DEPOSITED, CLEARED, BOUNCED, CANCELLED." });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const pdc = await tx.postDatedCheque.findUnique({ where: { id: req.params.id } });
      if (!pdc) {
        const err: any = new Error("PDC record not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (["CLEARED", "BOUNCED", "CANCELLED"].includes(pdc.status)) {
        const err: any = new Error(`PDC ${pdc.code} is already finalized in status ${pdc.status}.`);
        err.httpStatus = 409;
        throw err;
      }

      let jv: any = null;
      let createdPayment: any = null;
      if (nextStatus === "CLEARED") {
        const clearedBank = pdc.bankAccountId ? await validateActiveBankAccount(tx, pdc.bankAccountId) : null;
        const bankGlCode = resolveBankGlCode(clearedBank);

        if (pdc.direction === "RECEIVABLE") {
          const arCreditCode = pdc.journalEntryId ? "1120" : "1200";
          jv = await postBalancedGlInTx({
            tx,
            jvPrefix: "JV-PDCC",
            description: `PDC Cleared ${pdc.code} (#${pdc.chequeNumber}) — ${pdc.partyName}`,
            referenceType: "PDC_CLEAR",
            referenceId: pdc.id,
            lines: [
              { accountCode: bankGlCode, debit: pdc.amount, credit: 0, description: `Bank Deposit from Cleared PDC ${pdc.chequeNumber}` },
              { accountCode: arCreditCode, debit: 0, credit: pdc.amount, description: `AR Settlement on Cleared PDC ${pdc.chequeNumber}` },
            ],
            actor: actor || role,
          });

          if (pdc.invoiceId) {
            const inv = await tx.financeInvoice.findUnique({ where: { id: pdc.invoiceId } });
            if (!inv || inv.status === "CANCELLED") {
              throw Object.assign(new Error("Linked invoice is missing or cancelled."), { httpStatus: 409, code: "PDC_INVOICE_INVALID" });
            }
            const existingPayments = await tx.payment.findMany({
              where: { invoiceId: inv.id, status: { not: "VOIDED" } },
            });
            const paidBefore = roundHalala(existingPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
            const invGross = roundHalala(inv.grossAmount ?? (Number(inv.amount || 0) + Number(inv.vatAmount || 0)));
            const remaining = roundHalala(Math.max(0, invGross - paidBefore));
            if (pdc.amount > remaining + 0.005) {
              throw Object.assign(
                new Error(`PDC amount (SAR ${pdc.amount.toFixed(2)}) exceeds remaining invoice balance (SAR ${remaining.toFixed(2)}).`),
                { httpStatus: 409, code: "PDC_OVERPAYMENT_REJECTED" }
              );
            }
            const payDate = new Date();
            const payCode = `PAYM-PDC-${payDate.getFullYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
            createdPayment = await tx.payment.create({
              data: {
                code: payCode,
                invoiceId: inv.id,
                bankAccountId: pdc.bankAccountId || null,
                amount: pdc.amount,
                paymentMethod: "PDC",
                journalEntryId: jv.id,
                reference: pdc.chequeNumber,
                paymentDate: payDate,
                status: "POSTED",
                recordedById: actor?.id || null,
              },
            });
            const newTotalPaid = roundHalala(paidBefore + pdc.amount);
            const nextInvStatus = newTotalPaid >= invGross - 0.005 ? "PAID" : "PARTIAL";
            await tx.financeInvoice.update({
              where: { id: inv.id },
              data: { status: nextInvStatus },
            });
          }
        } else {
          jv = await postBalancedGlInTx({
            tx,
            jvPrefix: "JV-PDCC",
            description: `PDC Cleared ${pdc.code} (#${pdc.chequeNumber}) — ${pdc.partyName}`,
            referenceType: "PDC_CLEAR",
            referenceId: pdc.id,
            lines: [
              { accountCode: "2120", debit: pdc.amount, credit: 0, description: `Clear PDC Payable ${pdc.chequeNumber}` },
              { accountCode: bankGlCode, debit: 0, credit: pdc.amount, description: `Bank Disbursement for Cleared PDC ${pdc.chequeNumber}` },
            ],
            actor: actor || role,
          });
        }

        if (clearedBank && pdc.bankAccountId) {
          await tx.bankAccount.update({
            where: { id: pdc.bankAccountId },
            data: {
              currentBalance:
                pdc.direction === "RECEIVABLE" ? { increment: pdc.amount } : { decrement: pdc.amount },
            },
          });
        }
      } else if (nextStatus === "BOUNCED" || nextStatus === "CANCELLED") {
        // Only post GL reversal if an initial GL registration entry was posted (PAYABLE or legacy RECEIVABLE)
        if (pdc.direction === "PAYABLE" || pdc.journalEntryId) {
          jv = await postBalancedGlInTx({
            tx,
            jvPrefix: "JV-PDCB",
            description: `PDC ${nextStatus} Reversal ${pdc.code} (#${pdc.chequeNumber}) — ${pdc.partyName}`,
            referenceType: "PDC_REVERSE",
            referenceId: pdc.id,
            lines:
              pdc.direction === "RECEIVABLE"
                ? [
                    { accountCode: "1200", debit: pdc.amount, credit: 0, description: `Reinstate AR on ${nextStatus} PDC ${pdc.chequeNumber}` },
                    { accountCode: "1120", debit: 0, credit: pdc.amount, description: `Reverse PDC Receivable ${pdc.chequeNumber}` },
                  ]
                : [
                    { accountCode: "2120", debit: pdc.amount, credit: 0, description: `Reverse PDC Payable ${pdc.chequeNumber}` },
                    { accountCode: "2010", debit: 0, credit: pdc.amount, description: `Reinstate AP on ${nextStatus} PDC ${pdc.chequeNumber}` },
                  ],
            actor: actor || role,
          });
        } else {
          await logAudit("UPDATE", "PostDatedCheque", pdc.id, `Marked Receivable PDC ${pdc.code} (#${pdc.chequeNumber}) as ${nextStatus}; AR remained unallocated`, actor || role, tx);
        }
      }

      const updated = await tx.postDatedCheque.update({
        where: { id: pdc.id },
        data: {
          status: nextStatus,
          ...(jv ? { clearedJvId: jv.id } : {}),
          ...(createdPayment ? { paymentId: createdPayment.id } : {}),
        },
        include: { bankAccount: true },
      });

      return { pdc: updated, journalEntry: jv, payment: createdPayment };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to transition PDC", () => ({ error: e.message || "Failed to transition PDC", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 3. CASH ON DELIVERY (COD) COLLECTION & BANK SETTLEMENT WORKFLOW
// ============================================================================
router.get("/cod", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawItems, total] = await Promise.all([
      prisma.codShipment.findMany({
        include: { bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.codShipment.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list COD shipments");
  }
});

router.post("/cod", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { salesOrderId, deliveryNoteId, invoiceId, clientId, customerName, courierName, trackingNumber, codAmount, notes } = req.body;
    const amt = roundHalala(Number(codAmount || 0));
    if (!customerName || !courierName || amt <= 0) {
      return res.status(400).json({ error: "customerName, courierName, and positive codAmount are required." });
    }
    const code = await generateCode("COD", "treasury");
    const created = await prisma.codShipment.create({
      data: {
        code,
        salesOrderId: salesOrderId ? String(salesOrderId) : null,
        deliveryNoteId: deliveryNoteId ? String(deliveryNoteId) : null,
        invoiceId: invoiceId ? String(invoiceId) : null,
        clientId: clientId ? String(clientId) : null,
        customerName: String(customerName).trim(),
        courierName: String(courierName).trim(),
        trackingNumber: trackingNumber ? String(trackingNumber).trim() : null,
        codAmount: amt,
        status: "PENDING_COLLECTION",
        notes: notes ? String(notes).trim() : null,
      },
    });
    await logAudit("CREATE", "CodShipment", created.id, `Registered COD Shipment ${created.code} (${created.courierName}, SAR ${amt.toFixed(2)})`, actor || role);
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create COD shipment");
  }
});

router.put("/cod/:id/collect", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const result = await withSerializableTransaction(async (tx) => {
      const cod = await tx.codShipment.findUnique({ where: { id: req.params.id } });
      if (!cod) {
        const err: any = new Error("COD shipment not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (cod.status !== "PENDING_COLLECTION") {
        const err: any = new Error(`COD ${cod.code} cannot be collected from status ${cod.status}.`);
        err.httpStatus = 409;
        throw err;
      }

      const collectedAmt = roundHalala(Number(req.body?.collectedAmount ?? cod.codAmount));
      if (collectedAmt <= 0) {
        const err: any = new Error("collectedAmount must be positive.");
        err.httpStatus = 400;
        throw err;
      }

      // Dr 1150 COD Clearing Receivable / Cr 1200 Accounts Receivable
      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: "JV-CODC",
        description: `COD Collected by ${cod.courierName} for ${cod.code} (${cod.customerName})`,
        referenceType: "COD_COLLECT",
        referenceId: cod.id,
        lines: [
          { accountCode: "1150", debit: collectedAmt, credit: 0, description: `Courier COD Receivable (${cod.code})` },
          { accountCode: "1200", debit: 0, credit: collectedAmt, description: `Customer AR Collected via COD (${cod.code})` },
        ],
        actor: actor || role,
      });

      const updated = await tx.codShipment.update({
        where: { id: cod.id },
        data: {
          collectedAmount: collectedAmt,
          status: "COLLECTED_BY_COURIER",
          collectionJvId: jv.id,
          collectedAt: new Date(),
        },
      });
      return { cod: updated, journalEntry: jv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to collect COD shipment", () => ({ error: e.message || "Failed to collect COD shipment", ...(e.code ? { code: e.code } : {}) }));
  }
});

router.put("/cod/:id/settle", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { bankAccountId, courierFee } = req.body;
    const fee = roundHalala(Math.max(0, Number(courierFee || 0)));

    const result = await withSerializableTransaction(async (tx) => {
      const cod = await tx.codShipment.findUnique({ where: { id: req.params.id } });
      if (!cod) {
        const err: any = new Error("COD shipment not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (cod.status !== "COLLECTED_BY_COURIER") {
        const err: any = new Error(`COD ${cod.code} must be COLLECTED_BY_COURIER before bank settlement (current: ${cod.status}).`);
        err.httpStatus = 409;
        throw err;
      }

      const collected = roundHalala(cod.collectedAmount || cod.codAmount);
      const netBank = roundHalala(collected - fee);
      if (netBank <= 0) {
        const err: any = new Error("Courier fee cannot exceed collected COD amount.");
        err.httpStatus = 400;
        throw err;
      }

      const resolvedBankAccountId = bankAccountId ? String(bankAccountId).trim() : null;
      const settledBank = resolvedBankAccountId ? await validateActiveBankAccount(tx, resolvedBankAccountId) : null;
      const bankGlCode = resolveBankGlCode(settledBank);

      const glLines: Array<{ accountCode: string; debit: number; credit: number; description: string }> = [
        { accountCode: bankGlCode, debit: netBank, credit: 0, description: `COD Bank Settlement Net Deposit (${cod.code})` },
      ];
      if (fee > 0) {
        glLines.push({ accountCode: "6050", debit: fee, credit: 0, description: `Courier COD Collection Fee (${cod.code} - ${cod.courierName})` });
      }
      glLines.push({ accountCode: "1150", debit: 0, credit: collected, description: `Clear COD Clearing Receivable (${cod.code})` });

      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: "JV-CODS",
        description: `COD Bank Settlement ${cod.code} from ${cod.courierName} (Net SAR ${netBank.toFixed(2)}, Fee SAR ${fee.toFixed(2)})`,
        referenceType: "COD_SETTLE",
        referenceId: cod.id,
        lines: glLines,
        actor: actor || role,
      });

      if (settledBank && resolvedBankAccountId) {
        await tx.bankAccount.update({
          where: { id: resolvedBankAccountId },
          data: { currentBalance: { increment: netBank } },
        });
      }

      const updated = await tx.codShipment.update({
        where: { id: cod.id },
        data: {
          courierFee: fee,
          netSettlementAmount: netBank,
          bankAccountId: resolvedBankAccountId,
          settlementJvId: jv.id,
          status: "SETTLED_TO_BANK",
          settledAt: new Date(),
        },
        include: { bankAccount: true },
      });

      return { cod: updated, journalEntry: jv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to settle COD shipment", () => ({ error: e.message || "Failed to settle COD shipment", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 4. CUSTOMER REFUNDS & VENDOR ADJUSTMENTS
// ============================================================================
router.get("/adjustments", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawItems, total] = await Promise.all([
      prisma.financialAdjustment.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.financialAdjustment.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list financial adjustments");
  }
});

async function checkRefund(tx: any, invoiceId: string, amount: number, bankId: string, currentId?: string) {
  const fail = (message:string) => Object.assign(new Error(message), {httpStatus:409});
  const invoice = await tx.financeInvoice.findUnique({where:{id:invoiceId},include:{
    client:{select:{name:true}},payments:{select:{amount:true}},
    adjustmentNotes:{where:{isIssued:true,status:{not:"CANCELLED"}}},
  }});
  if (!invoice?.isIssued || invoice.invoiceTypeCode !== "388" || invoice.status === "CANCELLED")
    throw fail("Select an issued, active customer invoice.");
  const gross = (row:any) => roundHalala(row.grossAmount ?? (row.amount + (row.vatAmount ?? 0)));
  const due = invoice.adjustmentNotes.reduce((total:number, note:any) =>
    total + (note.invoiceTypeCode === "381" ? -gross(note) : gross(note)),gross(invoice));
  const paid = invoice.payments.reduce((n:number,p:any)=>n+p.amount,0);
  const posted = await tx.financialAdjustment.aggregate({where:{invoiceId,...(currentId?{id:{not:currentId}}:{}),adjustmentType:"CUSTOMER_REFUND",status:"POSTED"},_sum:{amount:true}});
  const available = roundHalala(paid - Math.max(0,due) - (posted._sum.amount || 0));
  if (!Number.isFinite(available) || amount <= 0 || amount > available) throw fail("Refund exceeds available invoice credit.");
  const bank = await validateActiveBankAccount(tx,bankId);
  if (!bank || bank.currentBalance < amount || bank.currency !== "SAR") throw fail("An active SAR bank with sufficient funds is required.");
  return {invoice,bank};
}

router.post("/adjustments/:id/:decision",async(req,res)=>{
  const actor=(req as any).user;
  if (!actor?.id || !hasPermission(actor.role,"finance","approve")) return res.status(403).json({error:"Finance approval required."});
  const decision=req.params.decision;
  if (!["approve","reject"].includes(decision)) return res.sendStatus(404);
  try {
    const result=await withSerializableTransaction(async tx=>{
      const adj=await tx.financialAdjustment.findUnique({where:{id:req.params.id}});
      if (!adj || adj.adjustmentType!=="CUSTOMER_REFUND" || adj.status!=="PENDING" || !adj.invoiceId || !adj.bankAccountId)
        throw Object.assign(new Error("No pending refund found."),{httpStatus:409});
      if (adj.createdBy===actor.id) throw Object.assign(new Error("A different approver is required."),{httpStatus:403});
      const claimed=await tx.financialAdjustment.updateMany({where:{id:adj.id,status:"PENDING"},data:{status:decision==="approve"?"POSTED":"REJECTED"}});
      if (!claimed.count) throw Object.assign(new Error("Already reviewed."),{httpStatus:409});
      await logAudit(decision.toUpperCase(),"FinancialAdjustment",adj.id,adj.code,actor,tx);
      if (decision==="reject") return {adjustment:{...adj,status:"REJECTED"},journalEntry:null};
      // The credit query counts posted refunds, so exclude this reservation until posting.
      const {bank,invoice}=await checkRefund(tx,adj.invoiceId,adj.amount,adj.bankAccountId,adj.id);
      if (invoice.clientId!==adj.clientId) throw Object.assign(new Error("Customer changed."),{httpStatus:409});
      const debit=await tx.bankAccount.updateMany({where:{id:bank.id,isActive:true,currentBalance:{gte:adj.amount}},data:{currentBalance:{decrement:adj.amount}}});
      if (!debit.count) throw Object.assign(new Error("Insufficient funds."),{httpStatus:409});
      const journalEntry=await postBalancedGlInTx({tx,jvPrefix:"JV-CRF",referenceType:"CUSTOMER_REFUND",referenceId:adj.id,
        description:`Customer refund ${adj.code} for ${invoice.code}: ${adj.reason}`,actor,
        lines:[{accountCode:"1200",debit:adj.amount,credit:0,description:adj.code},
          {accountCode:resolveBankGlCode(bank),debit:0,credit:adj.amount,description:adj.code}]});
      const adjustment=await tx.financialAdjustment.update({where:{id:adj.id},data:{journalEntryId:journalEntry.id}});
      return {adjustment,journalEntry};
    });
    res.json(maskEntity(result,actor.role));
  } catch(e:any){sendRouteError(res, req, e, e?.httpStatus, "Refund review failed.", () => ({error:e.httpStatus?e.message:"Refund review failed."}));}
});

router.post("/adjustments", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { adjustmentType, clientId, partyName, invoiceId, vendorBillId, bankAccountId, amount, reason } = req.body;
    const type = String(adjustmentType || "").toUpperCase();
    const amt = roundHalala(Number(amount || 0));
    if (!["CUSTOMER_REFUND", "VENDOR_ADJUSTMENT"].includes(type) || (type==="VENDOR_ADJUSTMENT" && !partyName) || !Number.isSafeInteger(Math.round(amt*100)) || amt <= 0 || !String(reason || "").trim()) {
      return res.status(400).json({ error: "adjustmentType (CUSTOMER_REFUND/VENDOR_ADJUSTMENT), partyName, positive amount, and reason are required." });
    }

    const code = await generateCode(type === "CUSTOMER_REFUND" ? "CREF" : "VADJ", "treasury");
    const result = await withSerializableTransaction(async (tx) => {
      const resolvedBankAccountId = bankAccountId ? String(bankAccountId).trim() : null;
      const adjBank = resolvedBankAccountId ? await validateActiveBankAccount(tx, resolvedBankAccountId) : null;
      if (type === "CUSTOMER_REFUND") {
        if (!actor?.id || !adjBank || !resolvedBankAccountId || vendorBillId || (!invoiceId && !req.body.invoiceCode))
          throw Object.assign(new Error("Select a bank and enter an invoice reference."),{httpStatus:400});
        const id=invoiceId || (await tx.financeInvoice.findUnique({where:{code:String(req.body.invoiceCode).trim()}}))?.id;
        if (!id) throw Object.assign(new Error("Invoice not found."),{httpStatus:404});
        const {invoice}=await checkRefund(tx,String(id),amt,resolvedBankAccountId);
        if (clientId && clientId!==invoice.clientId) throw Object.assign(new Error("Customer mismatch."),{httpStatus:400});
        const adjustment=await tx.financialAdjustment.create({data:{code,adjustmentType:type,clientId:invoice.clientId,
          partyName:invoice.client.name,invoiceId:invoice.id,bankAccountId:resolvedBankAccountId,amount:amt,
          reason:String(reason).trim(),status:"PENDING",createdBy:actor.id}});
        await logAudit("CREATE","FinancialAdjustment",adjustment.id,`Refund submitted against ${invoice.code}`,actor,tx);
        return {adjustment,journalEntry:null};
      }
      if (invoiceId) throw Object.assign(new Error("Unexpected customer invoice."),{httpStatus:400});

      if (vendorBillId) {
        if (type !== "VENDOR_ADJUSTMENT") {
          const err: any = new Error("vendorBillId is only valid for VENDOR_ADJUSTMENT adjustments.");
          err.httpStatus = 400;
          throw err;
        }
        const vb = await tx.vendorBill.findUnique({ where: { id: String(vendorBillId) } });
        if (!vb) {
          const err: any = new Error("Referenced vendor bill not found.");
          err.httpStatus = 404;
          throw err;
        }
        if (vb.status === "CANCELLED") {
          const err: any = new Error("Cannot post adjustment against a CANCELLED vendor bill.");
          err.httpStatus = 409;
          err.code = "VENDOR_BILL_CANCELLED";
          throw err;
        }
        if (!["APPROVED", "PAID"].includes(vb.status)) {
          const err: any = new Error(`Vendor bill must be APPROVED or PAID before posting a vendor adjustment (current status: ${vb.status}).`);
          err.httpStatus = 409;
          err.code = "INVALID_VENDOR_BILL_STATUS";
          throw err;
        }
      }

      const adj = await tx.financialAdjustment.create({
        data: {
          code,
          adjustmentType: type,
          clientId: clientId ? String(clientId) : null,
          partyName: String(partyName).trim(),
          invoiceId: invoiceId ? String(invoiceId) : null,
          vendorBillId: vendorBillId ? String(vendorBillId) : null,
          bankAccountId: resolvedBankAccountId,
          amount: amt,
          reason: String(reason).trim(),
          status: "POSTED",
          createdBy: actor?.name || actor?.email || role,
        },
      });

      const jv = await postBalancedGlInTx({
        tx, jvPrefix:"JV-VAD", description:`Vendor Adjustment ${adj.code} (${adj.partyName}): ${adj.reason}`,
        referenceType:type, referenceId:adj.id, actor,
        lines:[{accountCode:"2010",debit:amt,credit:0,description:`Vendor AP Debit Adjustment (${adj.code})`},
          {accountCode:"5010",debit:0,credit:amt,description:`Vendor Rebate / Cost Reduction (${adj.code})`}]
      });

      const updated = await tx.financialAdjustment.update({
        where: { id: adj.id },
        data: { journalEntryId: jv.id },
      });
      return { adjustment: updated, journalEntry: jv };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to post financial adjustment", () => ({ error: e.message || "Failed to post financial adjustment", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 5. MULTI-CURRENCY EXCHANGE RATES & REALIZED FX GAIN/LOSS SETTLEMENTS
// ============================================================================
router.get("/currencies", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const rates = await prisma.currencyRate.findMany({ orderBy: { currencyCode: "asc" } });
    const settlements = await prisma.fxSettlement.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
    res.json(maskEntity({ rates, settlements }, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load multi-currency data");
  }
});

router.post("/currencies", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { currencyCode, currencyName, rateToSar, source } = req.body;
    const code = String(currencyCode || "").trim().toUpperCase();
    const rate = Number(rateToSar || 0);
    if (!/^[A-Z]{3}$/.test(code) || !Number.isFinite(rate) || rate <= 0) {
      return res.status(400).json({ error: "3-letter currencyCode (e.g. USD, EUR) and positive rateToSar are required." });
    }
    const saved = await prisma.currencyRate.upsert({
      where: { currencyCode: code },
      update: {
        currencyName: String(currencyName || code).trim(),
        rateToSar: rate,
        effectiveDate: new Date(),
        source: String(source || "Manual Treasury Rate").trim(),
      },
      create: {
        currencyCode: code,
        currencyName: String(currencyName || code).trim(),
        rateToSar: rate,
        effectiveDate: new Date(),
        source: String(source || "Manual Treasury Rate").trim(),
      },
    });
    await logAudit("UPDATE", "CurrencyRate", saved.id, `Updated FX Rate 1 ${saved.currencyCode} = ${saved.rateToSar} SAR`, actor || role);
    res.status(201).json(saved);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to save currency rate");
  }
});

router.post("/fx/settle", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { direction, referenceType, referenceId, partyName, currencyCode, foreignAmount, bookingRate, settlementRate } = req.body;
    const dir = String(direction || "RECEIVABLE").toUpperCase();
    const cur = String(currencyCode || "USD").trim().toUpperCase();
    const fAmt = roundHalala(Number(foreignAmount || 0));
    const bRate = Number(bookingRate || 0);
    const sRate = Number(settlementRate || 0);
    if (!["RECEIVABLE", "PAYABLE"].includes(dir) || !partyName || fAmt <= 0 || bRate <= 0 || sRate <= 0) {
      return res.status(400).json({ error: "direction, partyName, positive foreignAmount, bookingRate, and settlementRate are required." });
    }

    const bookedSar = roundHalala(fAmt * bRate);
    const settledSar = roundHalala(fAmt * sRate);
    // RECEIVABLE: receiving MORE SAR than booked => FX Gain (+); receiving LESS => FX Loss (-)
    // PAYABLE:    paying LESS SAR than booked   => FX Gain (+); paying MORE     => FX Loss (-)
    const fxGainLossSar = dir === "RECEIVABLE" ? roundHalala(settledSar - bookedSar) : roundHalala(bookedSar - settledSar);

    const code = await generateCode("FXS", "treasury");
    const result = await withSerializableTransaction(async (tx) => {
      const fx = await tx.fxSettlement.create({
        data: {
          code,
          direction: dir,
          referenceType: String(referenceType || "INVOICE").toUpperCase(),
          referenceId: referenceId ? String(referenceId) : null,
          partyName: String(partyName).trim(),
          currencyCode: cur,
          foreignAmount: fAmt,
          bookingRate: bRate,
          settlementRate: sRate,
          bookedSar,
          settledSar,
          fxGainLossSar,
          createdBy: actor?.name || actor?.email || role,
        },
      });

      const lines: Array<{ accountCode: string; debit: number; credit: number; description: string }> = [];
      if (dir === "RECEIVABLE") {
        lines.push({ accountCode: "1010", debit: settledSar, credit: 0, description: `FX Receipt ${fAmt} ${cur} @ ${sRate}` });
        lines.push({ accountCode: "1200", debit: 0, credit: bookedSar, description: `Settle FX AR ${fAmt} ${cur} @ ${bRate}` });
      } else {
        lines.push({ accountCode: "2010", debit: bookedSar, credit: 0, description: `Settle FX AP ${fAmt} ${cur} @ ${bRate}` });
        lines.push({ accountCode: "1010", debit: 0, credit: settledSar, description: `FX Disbursement ${fAmt} ${cur} @ ${sRate}` });
      }

      if (fxGainLossSar > 0) {
        lines.push({ accountCode: "4090", debit: 0, credit: fxGainLossSar, description: `Realized FX Gain (${fx.code})` });
      } else if (fxGainLossSar < 0) {
        lines.push({ accountCode: "6090", debit: Math.abs(fxGainLossSar), credit: 0, description: `Realized FX Loss (${fx.code})` });
      }

      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: "JV-FX",
        description: `Multi-Currency FX Settlement ${fx.code} (${fAmt} ${cur}, Book ${bRate} -> Settle ${sRate}, ${fxGainLossSar >= 0 ? "Gain" : "Loss"} SAR ${Math.abs(fxGainLossSar).toFixed(2)})`,
        referenceType: "FX_SETTLEMENT",
        referenceId: fx.id,
        lines,
        actor: actor || role,
      });

      const updated = await tx.fxSettlement.update({
        where: { id: fx.id },
        data: { journalEntryId: jv.id },
      });
      return { fxSettlement: updated, journalEntry: jv };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to post FX settlement", () => ({ error: e.message || "Failed to post FX settlement", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 6. FISCAL YEARS, PERIOD LOCKING, YEAR-END CLOSING & BUDGET VS. ACTUAL
// ============================================================================
router.get("/fiscal-years", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawYears, total] = await Promise.all([
      prisma.fiscalYear.findMany({
        include: {
          periods: { orderBy: { periodNumber: "asc" } },
          budgets: { include: { account: { select: { id: true, code: true, name: true, type: true } } } },
        },
        orderBy: [{ startDate: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.fiscalYear.count(),
    ]);
    const { items: years } = applyPaginationHeaders(res, rawYears, pagination.limit, total);
    res.json(maskEntity(years, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list fiscal years");
  }
});

router.post("/fiscal-years", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const yearNum = Number(req.body?.year || new Date().getFullYear());
    if (!Number.isInteger(yearNum) || yearNum < 2020 || yearNum > 2100) {
      return res.status(400).json({ error: "Valid integer year (e.g. 2026) is required." });
    }
    const code = `FY-${yearNum}`;
    const existing = await prisma.fiscalYear.findUnique({ where: { code } });
    if (existing) return res.status(409).json({ error: `Fiscal year ${code} already exists.` });

    const startDate = new Date(Date.UTC(yearNum, 0, 1, 0, 0, 0));
    const endDate = new Date(Date.UTC(yearNum, 11, 31, 23, 59, 59, 999));

    const periods = Array.from({ length: 12 }, (_, idx) => {
      const mStart = new Date(Date.UTC(yearNum, idx, 1, 0, 0, 0));
      const mEnd = new Date(Date.UTC(yearNum, idx + 1, 0, 23, 59, 59, 999));
      return {
        periodNumber: idx + 1,
        name: `${yearNum}-${String(idx + 1).padStart(2, "0")}`,
        startDate: mStart,
        endDate: mEnd,
        isLocked: false,
      };
    });

    const fy = await prisma.fiscalYear.create({
      data: {
        code,
        name: `Fiscal Year ${yearNum}`,
        startDate,
        endDate,
        status: "OPEN",
        periods: { create: periods },
      },
      include: { periods: { orderBy: { periodNumber: "asc" } } },
    });

    await logAudit("CREATE", "FiscalYear", fy.id, `Initialized ${fy.code} with 12 monthly accounting periods`, actor || role);
    res.status(201).json(fy);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create fiscal year");
  }
});

const EXECUTIVE_FISCAL_ROLES = new Set(["Admin", "System Admin", "MD", "MD / Executive Director"]);

router.post("/periods/:id/unlock-request", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!EXECUTIVE_FISCAL_ROLES.has(role)) {
      return res.status(403).json({ error: "Only Admin or MD / Executive Director may request unlocking an accounting period.", code: "ADMIN_OR_MD_REQUIRED" });
    }
    const reason = String(req.body?.reason || "").trim();
    if (!reason) {
      return res.status(400).json({ error: "A reason is required to request unlocking an accounting period.", code: "REASON_REQUIRED" });
    }
    const period = await prisma.accountingPeriod.findUnique({
      where: { id: req.params.id },
      include: { fiscalYear: true },
    });
    if (!period) return res.status(404).json({ error: "Accounting period not found." });
    if (period.fiscalYear.status === "CLOSED") {
      return res.status(409).json({ error: `Cannot unlock period ${period.name}: Fiscal Year ${period.fiscalYear.code} is permanently CLOSED.` });
    }
    if (!period.isLocked) {
      return res.status(409).json({ error: `Period ${period.name} is already unlocked.` });
    }
    const updated = await prisma.accountingPeriod.update({
      where: { id: period.id },
      data: { unlockRequestedById: actor?.id || role, unlockReason: reason },
    });
    await logAudit("UPDATE", "AccountingPeriod", updated.id, `Requested unlock of Accounting Period ${updated.name}; reason: ${reason}`, actor || role);
    res.json(updated);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to request accounting period unlock");
  }
});

router.put("/periods/:id/lock", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "approve") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const period = await prisma.accountingPeriod.findUnique({
      where: { id: req.params.id },
      include: { fiscalYear: true },
    });
    if (!period) return res.status(404).json({ error: "Accounting period not found." });

    const lock = req.body?.isLocked !== undefined ? Boolean(req.body.isLocked) : true;
    if (!lock) {
      if (period.fiscalYear.status === "CLOSED") {
        return res.status(409).json({ error: `Cannot unlock period ${period.name}: Fiscal Year ${period.fiscalYear.code} is permanently CLOSED.` });
      }
      if (!EXECUTIVE_FISCAL_ROLES.has(role)) {
        return res.status(403).json({ error: "Only Admin or MD / Executive Director may unlock an accounting period.", code: "ADMIN_OR_MD_REQUIRED" });
      }
      const reason = String(req.body?.reason || period.unlockReason || "").trim();
      if (!reason) {
        return res.status(400).json({ error: "A reason is required to unlock an accounting period.", code: "REASON_REQUIRED" });
      }
      if (!period.unlockRequestedById) {
        return res.status(403).json({ error: "Period unlock requires an independent unlock request and second approver.", code: "PERIOD_UNLOCK_SECOND_APPROVER_REQUIRED" });
      }
      if (actor?.id && period.unlockRequestedById === actor.id) {
        return res.status(403).json({ error: "Segregation of Duties violation: a different Admin or MD approver must approve period unlock.", code: "PERIOD_UNLOCK_SECOND_APPROVER_REQUIRED" });
      }

      const updated = await prisma.accountingPeriod.update({
        where: { id: period.id },
        data: {
          isLocked: false,
          lockedBy: null,
          lockedAt: null,
          unlockRequestedById: null,
          unlockReason: null,
        },
      });
      await logAudit("UPDATE", "AccountingPeriod", updated.id, `Approved unlock of Accounting Period ${updated.name} (requestedBy: ${period.unlockRequestedById}); reason: ${reason}`, actor || role);
      return res.json(updated);
    }

    const updated = await prisma.accountingPeriod.update({
      where: { id: period.id },
      data: {
        isLocked: true,
        lockedBy: actor?.name || actor?.email || role,
        lockedAt: new Date(),
        unlockRequestedById: null,
        unlockReason: null,
      },
    });
    await logAudit("UPDATE", "AccountingPeriod", updated.id, `Locked Accounting Period ${updated.name}`, actor || role);
    res.json(updated);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to update accounting period lock");
  }
});

router.post("/fiscal-years/:id/close-request", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!EXECUTIVE_FISCAL_ROLES.has(role)) {
      return res.status(403).json({ error: "Only Admin or MD / Executive Director may initiate fiscal year close.", code: "ADMIN_OR_MD_REQUIRED" });
    }
    const reason = String(req.body?.reason || "").trim();
    if (!reason) {
      return res.status(400).json({ error: "A closing reason is required to initiate fiscal year close.", code: "REASON_REQUIRED" });
    }
    const fy = await prisma.fiscalYear.findUnique({ where: { id: req.params.id } });
    if (!fy) return res.status(404).json({ error: "Fiscal year not found." });
    if (fy.status === "CLOSED") return res.status(409).json({ error: `Fiscal year ${fy.code} is already CLOSED.` });

    const updated = await prisma.fiscalYear.update({
      where: { id: fy.id },
      data: { closeRequestedById: actor?.id || role, closeReason: reason },
    });
    await logAudit("UPDATE", "FiscalYear", updated.id, `Requested close of Fiscal Year ${updated.code}; reason: ${reason}`, actor || role);
    res.json(updated);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to request fiscal year close");
  }
});

router.post("/fiscal-years/:id/close", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!EXECUTIVE_FISCAL_ROLES.has(role)) {
      return res.status(403).json({ error: "Only Admin or MD / Executive Director may execute fiscal year close.", code: "ADMIN_OR_MD_REQUIRED" });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const fy = await tx.fiscalYear.findUnique({
        where: { id: req.params.id },
        include: { periods: true },
      });
      if (!fy) {
        const err: any = new Error("Fiscal year not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (fy.status === "CLOSED") {
        const err: any = new Error(`Fiscal year ${fy.code} is already CLOSED.`);
        err.httpStatus = 409;
        throw err;
      }
      const closeReason = String(req.body?.reason || fy.closeReason || "").trim();
      if (!closeReason) {
        throw Object.assign(new Error("A reason is required to close a fiscal year."), { httpStatus: 400, code: "REASON_REQUIRED" });
      }
      if (!fy.closeRequestedById) {
        throw Object.assign(new Error("Fiscal year close requires an independent close request and second approver."), { httpStatus: 403, code: "FISCAL_CLOSE_SECOND_APPROVER_REQUIRED" });
      }
      if (actor?.id && fy.closeRequestedById === actor.id) {
        throw Object.assign(new Error("Segregation of Duties violation: a different Admin or MD approver must approve fiscal year close."), { httpStatus: 403, code: "FISCAL_CLOSE_SECOND_APPROVER_REQUIRED" });
      }

      await AccountingAutomationService.ensureChartOfAccounts(tx);

      // Compute P&L revenue and expense balances within this fiscal year from POSTED JVs
      const plAccounts = await tx.account.findMany({
        where: { type: { in: ["REVENUE", "EXPENSE"] } },
        include: {
          lines: {
            where: {
              journalEntry: {
                status: { in: ["POSTED", "REVERSED"] },
                entryDate: { gte: fy.startDate, lte: fy.endDate },
              },
            },
          },
        },
        orderBy: { code: "asc" },
      });

      const closingLines: Array<{ account: any; debit: number; credit: number; description: string }> = [];
      let totalRevenue = 0;
      let totalExpense = 0;

      for (const acc of plAccounts) {
        const sumDr = roundHalala(acc.lines.reduce((s, l) => s + Number(l.debit || 0), 0));
        const sumCr = roundHalala(acc.lines.reduce((s, l) => s + Number(l.credit || 0), 0));
        if (acc.type === "REVENUE") {
          const netRev = roundHalala(sumCr - sumDr);
          if (netRev > 0) {
            totalRevenue = roundHalala(totalRevenue + netRev);
            closingLines.push({ account: acc, debit: netRev, credit: 0, description: `Close ${acc.code} ${acc.name} for ${fy.code}` });
          } else if (netRev < 0) {
            totalRevenue = roundHalala(totalRevenue + netRev);
            closingLines.push({ account: acc, debit: 0, credit: Math.abs(netRev), description: `Close ${acc.code} ${acc.name} for ${fy.code}` });
          }
        } else {
          const netExp = roundHalala(sumDr - sumCr);
          if (netExp > 0) {
            totalExpense = roundHalala(totalExpense + netExp);
            closingLines.push({ account: acc, debit: 0, credit: netExp, description: `Close ${acc.code} ${acc.name} for ${fy.code}` });
          } else if (netExp < 0) {
            totalExpense = roundHalala(totalExpense + netExp);
            closingLines.push({ account: acc, debit: Math.abs(netExp), credit: 0, description: `Close ${acc.code} ${acc.name} for ${fy.code}` });
          }
        }
      }

      const netIncome = roundHalala(totalRevenue - totalExpense);
      let closingJv: any = null;

      if (closingLines.length > 0) {
        const reAcc =
          (await tx.account.findUnique({ where: { code: "3020" } })) ||
          (await tx.account.findUnique({ where: { code: "3010" } }));
        if (!reAcc) {
          const err: any = new Error("GL_ACCOUNT_MISSING: Account 3020 (Retained Earnings) is required for fiscal year closing.");
          err.httpStatus = 500;
          throw err;
        }
        if (netIncome > 0) {
          closingLines.push({ account: reAcc, debit: 0, credit: netIncome, description: `Transfer ${fy.code} Net Income to Retained Earnings` });
        } else if (netIncome < 0) {
          closingLines.push({ account: reAcc, debit: Math.abs(netIncome), credit: 0, description: `Transfer ${fy.code} Net Loss to Retained Earnings` });
        }

        const jvCode = await AccountingAutomationService.generateJvCode("JV-CLOSE", tx);

        closingJv = await postJournalEntry(tx, {
          code: jvCode,
          entryDate: fy.endDate,
          description: `SOCPA Fiscal Year-End Closing Entry for ${fy.code} (Net Income: SAR ${netIncome.toFixed(2)})`,
          referenceType: "FISCAL_CLOSE",
          referenceId: fy.id,
          lines: closingLines.map((l) => ({
            accountId: l.account.id,
            debit: l.debit,
            credit: l.credit,
            description: l.description,
          })),
          actor: actor || role,
        });
      }

      // Lock all 12 periods and close Fiscal Year
      await tx.accountingPeriod.updateMany({
        where: { fiscalYearId: fy.id },
        data: { isLocked: true, lockedBy: actor?.name || actor?.email || role, lockedAt: new Date() },
      });

      const closedFy = await tx.fiscalYear.update({
        where: { id: fy.id },
        data: {
          status: "CLOSED",
          closingJournalEntryId: closingJv?.id || null,
          closedBy: actor?.name || actor?.email || role,
          closedAt: new Date(),
        },
        include: { periods: { orderBy: { periodNumber: "asc" } } },
      });

      await logAudit("UPDATE", "FiscalYear", fy.id, `Closed Fiscal Year ${fy.code} (requestedBy: ${fy.closeRequestedById}, reason: ${closeReason}, Revenue: ${totalRevenue}, Expense: ${totalExpense}, Net Income: ${netIncome})`, actor || role, tx);
      return { fiscalYear: closedFy, summary: { totalRevenue, totalExpense, netIncome }, closingJournalEntry: closingJv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to close fiscal year", () => ({ error: e.message || "Failed to close fiscal year", ...(e.code ? { code: e.code } : {}) }));
  }
});

router.post("/budgets", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { fiscalYearId, accountId, annualAmount, notes } = req.body;
    const amt = roundHalala(Number(annualAmount || 0));
    if (!fiscalYearId || !accountId || amt < 0) {
      return res.status(400).json({ error: "fiscalYearId, accountId, and non-negative annualAmount are required." });
    }

    const budget = await prisma.glBudget.upsert({
      where: { fiscalYearId_accountId: { fiscalYearId: String(fiscalYearId), accountId: String(accountId) } },
      update: { annualAmount: amt, notes: notes ? String(notes).trim() : null },
      create: {
        fiscalYearId: String(fiscalYearId),
        accountId: String(accountId),
        annualAmount: amt,
        notes: notes ? String(notes).trim() : null,
      },
      include: {
        account: { select: { id: true, code: true, name: true, type: true } },
        fiscalYear: { select: { id: true, code: true, name: true } },
      },
    });
    await logAudit("UPDATE", "GlBudget", budget.id, `Set ${budget.fiscalYear.code} budget for ${budget.account.code} to SAR ${amt.toFixed(2)}`, actor || role);
    res.status(201).json(maskEntity(budget, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to save GL budget");
  }
});

router.get("/budgets/variance", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });

    const fyId = req.query.fiscalYearId ? String(req.query.fiscalYearId) : null;
    const fy = fyId
      ? await prisma.fiscalYear.findUnique({ where: { id: fyId } })
      : await prisma.fiscalYear.findFirst({ orderBy: { startDate: "desc" } });

    if (!fy) {
      return res.json({ fiscalYear: null, rows: [], totals: { budgeted: 0, actual: 0, variance: 0 } });
    }

    const budgets = await prisma.glBudget.findMany({
      where: { fiscalYearId: fy.id },
      include: {
        account: { select: { id: true, code: true, name: true, type: true } },
      },
      orderBy: [{ account: { code: "asc" } }, { id: "asc" }],
      take: 1000,
    });

    const accountIds = budgets.map((b) => b.accountId);
    const groupedLines = accountIds.length > 0
      ? await prisma.journalEntryLine.groupBy({
          by: ["accountId"],
          where: {
            accountId: { in: accountIds },
            journalEntry: {
              status: { in: ["POSTED", "REVERSED"] },
              referenceType: { not: "FISCAL_CLOSE" },
              entryDate: { gte: fy.startDate, lte: fy.endDate },
            },
          },
          _sum: { debit: true, credit: true },
        })
      : [];
    const sumsByAccount = new Map(groupedLines.map((g) => [g.accountId, g._sum]));

    let totalBudgeted = 0;
    let totalActual = 0;
    const rows = budgets.map((b) => {
      const sums = sumsByAccount.get(b.accountId);
      const sumDr = roundHalala(Number(sums?.debit || 0));
      const sumCr = roundHalala(Number(sums?.credit || 0));
      const actual = b.account.type === "REVENUE" ? roundHalala(sumCr - sumDr) : roundHalala(sumDr - sumCr);
      const budgeted = roundHalala(b.annualAmount);
      const variance = roundHalala(budgeted - actual);
      const utilizationPct = budgeted > 0 ? Number(((actual / budgeted) * 100).toFixed(1)) : 0;

      totalBudgeted = roundHalala(totalBudgeted + budgeted);
      totalActual = roundHalala(totalActual + actual);

      return {
        budgetId: b.id,
        accountId: b.accountId,
        accountCode: b.account.code,
        accountName: b.account.name,
        accountType: b.account.type,
        budgeted,
        actual,
        variance,
        utilizationPct,
        status: actual > budgeted && b.account.type === "EXPENSE" ? "OVER_BUDGET" : "ON_TRACK",
      };
    });

    res.json(
      maskEntity(
        {
          fiscalYear: { id: fy.id, code: fy.code, name: fy.name, status: fy.status },
          rows,
          totals: {
            budgeted: totalBudgeted,
            actual: totalActual,
            variance: roundHalala(totalBudgeted - totalActual),
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to calculate Budget vs. Actual");
  }
});

// ============================================================================
// 7. CONFIGURABLE TAX CODES (VAT / WHT / ZAKAT) & CONTRACT ADVANCE / IPC / RETENTION
// ============================================================================
router.get("/tax-codes", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawCodes, total] = await Promise.all([
      prisma.taxCode.findMany({
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.taxCode.count(),
    ]);
    const { items: codes } = applyPaginationHeaders(res, rawCodes, pagination.limit, total);
    res.json(codes);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list tax codes");
  }
});

router.post("/tax-codes", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { code, name, taxType, rate, zatcaCategory, glAccountCode } = req.body;
    const cleanCode = String(code || "").trim().toUpperCase();
    const type = String(taxType || "VAT").trim().toUpperCase();
    const numRate = Number(rate);
    if (!cleanCode || !name || !["VAT", "WHT", "ZAKAT"].includes(type) || !Number.isFinite(numRate) || numRate < 0 || numRate > 1) {
      return res.status(400).json({ error: "code, name, taxType (VAT/WHT/ZAKAT), and rate (0..1) are required." });
    }

    const saved = await prisma.taxCode.upsert({
      where: { code: cleanCode },
      update: {
        name: String(name).trim(),
        taxType: type,
        rate: numRate,
        zatcaCategory: zatcaCategory ? String(zatcaCategory).trim().toUpperCase() : null,
        glAccountCode: glAccountCode ? String(glAccountCode).trim() : null,
        isActive: true,
      },
      create: {
        code: cleanCode,
        name: String(name).trim(),
        taxType: type,
        rate: numRate,
        zatcaCategory: zatcaCategory ? String(zatcaCategory).trim().toUpperCase() : null,
        glAccountCode: glAccountCode ? String(glAccountCode).trim() : null,
        isActive: true,
      },
    });
    await logAudit("UPDATE", "TaxCode", saved.id, `Configured Tax Code ${saved.code} (${saved.taxType} ${(saved.rate * 100).toFixed(2)}%)`, actor || role);
    res.status(201).json(saved);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to save tax code");
  }
});

router.get("/contract-billing", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawItems, total] = await Promise.all([
      prisma.contractBillingLedger.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.contractBillingLedger.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list contract billing ledger");
  }
});

const ContractBillingCreateSchema = z
  .object({
    contractId: z.string().trim().min(1, "contractId is required.").max(100),
    clientId: z.string().trim().min(1).max(100).optional().nullable(),
    entryType: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
      z.enum(["ADVANCE_PAYMENT", "IPC_PROGRESS", "RETENTION_RELEASE"])
    ),
    invoiceId: z.string().trim().min(1).max(100).optional().nullable(),
    bankAccountId: z.string().trim().min(1).max(100).optional().nullable(),
    amount: z
      .number()
      .finite("amount must be a finite number.")
      .positive("amount must be greater than zero.")
      .max(1e12, "amount exceeds maximum allowed limit.")
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
        message: "amount must have at most 2 decimal places.",
      }),
    // Accepted in schema so callers supplying vatRate have it explicitly ignored in favor of settings.vatRate
    vatRate: z.unknown().optional(),
    retentionPct: z.number().finite().min(0).max(50).optional(),
    progressPct: z.number().finite().min(0).max(100).optional(),
    notes: z.string().trim().max(1000).optional().nullable(),
    legacyReason: z.string().trim().min(10, "legacyReason must be 10 to 500 characters.").max(500).optional(),
  })
  .strict();

const ContractBillingApproveSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
  })
  .strict();

async function computeApprovedContractAdvances(tx: any, contractId: string, excludeLedgerId?: string): Promise<number> {
  const [ledgerAdvances, linkedProjects] = await Promise.all([
    tx.contractBillingLedger.findMany({
      where: {
        contractId,
        entryType: "ADVANCE_PAYMENT",
        status: "POSTED",
        ...(excludeLedgerId ? { id: { not: excludeLedgerId } } : {}),
      },
      select: { amount: true, invoiceId: true },
    }),
    tx.project.findMany({
      where: { contractId },
      select: { id: true },
    }),
  ]);

  let total = 0;
  const ledgerInvoiceIds = new Set<string>();
  for (const row of ledgerAdvances) {
    total += Number(row.amount || 0);
    if (row.invoiceId) ledgerInvoiceIds.add(row.invoiceId);
  }

  if (linkedProjects.length > 0) {
    const claimAdvances = await tx.invoiceRequest.findMany({
      where: {
        projectId: { in: linkedProjects.map((p: any) => p.id) },
        requestType: "ADVANCE_PAYMENT",
        status: { in: ["APPROVED", "INVOICED"] },
      },
      select: {
        amount: true,
        invoices: { where: { status: { not: "CANCELLED" } }, select: { id: true } },
      },
    });
    for (const claim of claimAdvances) {
      const mirrored = (claim.invoices || []).some((inv: any) => inv?.id && ledgerInvoiceIds.has(inv.id));
      if (!mirrored) {
        total += Number(claim.amount || 0);
      }
    }
  }

  return roundHalala(total);
}

router.post("/contract-billing", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const parsedResult = ContractBillingCreateSchema.safeParse(req.body);
    if (!parsedResult.success) {
      return res.status(400).json({
        error: formatZodValidationError(parsedResult.error),
        code: "INVALID_CONTRACT_BILLING_INPUT",
      });
    }

    const parsed = parsedResult.data;
    const type = parsed.entryType;
    const contractId = parsed.contractId;
    const baseAmt = roundHalala(parsed.amount);

    const rawIdempotencyKey =
      (req.headers["idempotency-key"] as string) ||
      (req.headers["x-idempotency-key"] as string) ||
      undefined;
    const idempotencyKey = rawIdempotencyKey ? String(rawIdempotencyKey).trim() : undefined;

    if (type === "ADVANCE_PAYMENT") {
      if (!idempotencyKey || idempotencyKey.length > 200) {
        return res.status(400).json({
          error: "Supply an Idempotency-Key header (1-200 characters) for advance payments.",
          code: "IDEMPOTENCY_KEY_REQUIRED",
        });
      }
      if (!parsed.bankAccountId) {
        return res.status(400).json({
          error: "Select an active bankAccountId for advance payments.",
          code: "BANK_ACCOUNT_REQUIRED",
        });
      }
    } else if (idempotencyKey && idempotencyKey.length > 200) {
      return res.status(400).json({
        error: "Idempotency-Key must be at most 200 characters.",
        code: "INVALID_IDEMPOTENCY_KEY",
      });
    }

    // Always read VAT rate from system settings — ignore any vatRate supplied in the request body.
    const settings = await getSystemSettings();
    const systemVatRate = Number(settings.vatRate ?? 0.15);

    const canonicalPayload = JSON.stringify({
      contractId,
      clientId: parsed.clientId ?? null,
      entryType: type,
      invoiceId: parsed.invoiceId ?? null,
      bankAccountId: parsed.bankAccountId ?? null,
      amount: baseAmt.toFixed(2),
      retentionPct: parsed.retentionPct ?? null,
      progressPct: parsed.progressPct ?? null,
      notes: parsed.notes ?? null,
      legacyReason: parsed.legacyReason ?? null,
    });
    const requestFingerprint = crypto.createHash("sha256").update(canonicalPayload).digest("hex");
    const idemScope = "contract-billing";

    const result = await withSerializableTransaction(async (tx) => {
      // 1. Pre-lock idempotency lookup
      if (idempotencyKey) {
        const existingIdem = await tx.paymentIdempotencyRecord.findUnique({
          where: {
            invoiceId_idempotencyKey: {
              invoiceId: idemScope,
              idempotencyKey,
            },
          },
        });
        if (existingIdem) {
          if (existingIdem.requestFingerprint !== requestFingerprint) {
            throw Object.assign(
              new Error(`Idempotency key '${idempotencyKey}' was already used with a different contract billing payload.`),
              { httpStatus: 409, code: "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH" }
            );
          }
          const stored = JSON.parse(existingIdem.responsePayload);
          return { ...stored, idempotentReplay: true, _httpStatus: existingIdem.responseStatus || 201 };
        }
      }

      // 2. Lock parent contract row to serialize concurrent advances and releases
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "Contract" WHERE "id" = ${contractId} FOR UPDATE`;
      }
      const locked = await tx.contract.updateMany({ where: { id: contractId }, data: { updatedAt: new Date() } });
      if (!locked.count) throw Object.assign(new Error("Contract not found"), { httpStatus: 404 });

      // 3. Post-lock idempotency re-check to protect against concurrent races
      if (idempotencyKey) {
        const existingAfterLock = await tx.paymentIdempotencyRecord.findUnique({
          where: {
            invoiceId_idempotencyKey: {
              invoiceId: idemScope,
              idempotencyKey,
            },
          },
        });
        if (existingAfterLock) {
          if (existingAfterLock.requestFingerprint !== requestFingerprint) {
            throw Object.assign(
              new Error(`Idempotency key '${idempotencyKey}' was already used with a different contract billing payload.`),
              { httpStatus: 409, code: "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH" }
            );
          }
          const stored = JSON.parse(existingAfterLock.responsePayload);
          return { ...stored, idempotentReplay: true, _httpStatus: existingAfterLock.responseStatus || 201 };
        }
      }

      const contract = await tx.contract.findUnique({
        where: { id: contractId },
        select: { id: true, code: true, clientId: true, value: true },
      });
      if (!contract) throw Object.assign(new Error("Contract not found"), { httpStatus: 404 });

      // 4. Block IPC_PROGRESS and RETENTION_RELEASE bypasses; route to project claims workflow.
      //    Only allow legacy path for Admin on a contract with NO linked Project AND a written legacyReason.
      if (type === "IPC_PROGRESS" || type === "RETENTION_RELEASE") {
        const linkedProjects = await tx.project.findMany({
          where: { contractId },
          select: { id: true },
        });
        const isAdmin = ["Admin", "System Admin"].includes(role);
        if (linkedProjects.length > 0 || !isAdmin || !parsed.legacyReason) {
          throw Object.assign(
            new Error("Progress billing and retention release are created from the project claims workflow."),
            { httpStatus: 409, code: "USE_PROJECT_CLAIMS" }
          );
        }

        const vatAmt = type === "IPC_PROGRESS" ? roundHalala(baseAmt * systemVatRate) : 0;
        const grossAmt = roundHalala(baseAmt + vatAmt);
        const retPct = type === "IPC_PROGRESS" ? (parsed.retentionPct ?? 10) : 0;
        const retentionHeld = type === "IPC_PROGRESS" ? roundHalala(baseAmt * (retPct / 100)) : 0;

        if (type === "IPC_PROGRESS") {
          if (!(contract.value > 0)) {
            throw Object.assign(new Error("Contract value must be positive before posting progress billing."), {
              httpStatus: 400,
              code: "INVALID_CONTRACT_VALUE",
            });
          }
          const existingIpcs = await tx.contractBillingLedger.findMany({
            where: { contractId, entryType: "IPC_PROGRESS", status: { in: ["POSTED", "RELEASED"] } },
            select: { amount: true },
          });
          const priorTotal = roundHalala(existingIpcs.reduce((s: number, e: any) => s + Number(e.amount || 0), 0));
          if (priorTotal + baseAmt > contract.value + 0.005) {
            throw Object.assign(
              new Error("Progress billing exceeds the contract value."),
              { httpStatus: 400, code: "IPC_EXCEEDS_CONTRACT_VALUE" }
            );
          }
        } else {
          const retention = await getAvailableRetention(tx, { contractId });
          if (baseAmt > retention.available + 0.005) {
            throw Object.assign(
              new Error("Retention release exceeds the contract's available held retention."),
              { httpStatus: 400, code: "RETENTION_RELEASE_EXCEEDS_HELD" }
            );
          }
        }

        const selectedBank = parsed.bankAccountId ? await postingBank(tx, parsed.bankAccountId) : null;
        const combinedNotes = parsed.notes
          ? `${parsed.notes} | [Legacy Admin Reason: ${parsed.legacyReason}]`
          : `[Legacy Admin Reason: ${parsed.legacyReason}]`;
        const code = await generateCode(type === "IPC_PROGRESS" ? "IPC" : "RET", "treasury", undefined, tx);
        const rec = await tx.contractBillingLedger.create({
          data: {
            code,
            contractId,
            clientId: parsed.clientId || contract.clientId || null,
            entryType: type,
            invoiceId: parsed.invoiceId || null,
            bankAccountId: selectedBank?.id || null,
            amount: baseAmt,
            vatAmount: vatAmt,
            retentionPct: retPct,
            retentionHeld,
            progressPct: parsed.progressPct ?? 0,
            status: type === "RETENTION_RELEASE" ? "RELEASED" : "POSTED",
            notes: combinedNotes,
            createdBy: actor?.name || actor?.email || role,
            createdById: actor?.id || null,
          },
        });

        let glLines: Array<{ accountCode: string; debit: number; credit: number; description: string }>;
        if (type === "IPC_PROGRESS") {
          const arCollectible = roundHalala(grossAmt - retentionHeld);
          glLines = [
            { accountCode: "1200", debit: arCollectible, credit: 0, description: `Legacy IPC Progress Receivable (${rec.code})` },
            ...(retentionHeld > 0
              ? [{ accountCode: "1260", debit: retentionHeld, credit: 0, description: `Contract Retention Holdback ${retPct}% (${rec.code})` }]
              : []),
            { accountCode: "4010", debit: 0, credit: baseAmt, description: `Legacy IPC Progress Revenue (${rec.code})` },
            ...(vatAmt > 0 ? [{ accountCode: "2050", debit: 0, credit: vatAmt, description: `ZATCA IPC VAT Output (${rec.code})` }] : []),
          ];
        } else {
          const debitAccountCode = selectedBank?.glAccount?.code || "1010";
          glLines = [
            { accountCode: debitAccountCode, debit: baseAmt, credit: 0, description: `Legacy Retention Cash Release (${rec.code})` },
            { accountCode: "1260", debit: 0, credit: baseAmt, description: `Clear Contract Retention Receivable (${rec.code})` },
          ];
          if (selectedBank) {
            await tx.bankAccount.update({
              where: { id: selectedBank.id },
              data: { currentBalance: { increment: baseAmt } },
            });
          }
        }

        const jv = await postBalancedGlInTx({
          tx,
          jvPrefix: "JV-CBL",
          description: `Legacy Contract Billing (${type}) ${rec.code} — SAR ${baseAmt.toFixed(2)}`,
          referenceType: "CONTRACT_BILLING",
          referenceId: rec.id,
          lines: glLines,
          actor: actor || role,
        });

        const updated = await tx.contractBillingLedger.update({
          where: { id: rec.id },
          data: { journalEntryId: jv.id },
        });
        await logAudit(
          "CREATE",
          "ContractBillingLedger",
          updated.id,
          `Legacy projectless contract billing (${type}) ${updated.code} for contract ${contract.code}: ${parsed.legacyReason}`,
          actor || role,
          tx
        );

        const payload = { record: updated, journalEntry: jv };
        if (idempotencyKey) {
          await tx.paymentIdempotencyRecord.create({
            data: {
              invoiceId: idemScope,
              idempotencyKey,
              requestFingerprint,
              status: "COMPLETED",
              responseStatus: 201,
              responsePayload: JSON.stringify(payload),
            },
          });
        }
        return { ...payload, _httpStatus: 201 };
      }

      // 5. ADVANCE_PAYMENT workflow: active bank account, system settings VAT, contract cap, PENDING_APPROVAL (no GL until second-person approval)
      const bank = await postingBank(tx, parsed.bankAccountId);
      if (!bank) {
        throw Object.assign(new Error("Select an active bank account."), {
          httpStatus: 400,
          code: "BANK_ACCOUNT_REQUIRED",
        });
      }

      if (!(contract.value > 0)) {
        throw Object.assign(new Error("Contract value must be positive before recording an advance payment."), {
          httpStatus: 400,
          code: "INVALID_CONTRACT_VALUE",
        });
      }

      const approvedAdvances = await computeApprovedContractAdvances(tx, contractId);
      const remainingUncovered = roundHalala(Math.max(0, contract.value - approvedAdvances));
      if (baseAmt > contract.value + 0.005 || baseAmt > remainingUncovered + 0.005) {
        throw Object.assign(
          new Error(
            `Advance amount (SAR ${baseAmt.toFixed(2)}) exceeds remaining uncovered contract value (SAR ${remainingUncovered.toFixed(2)}).`
          ),
          { httpStatus: 400, code: "ADVANCE_EXCEEDS_CONTRACT_VALUE" }
        );
      }

      const vatAmt = roundHalala(baseAmt * systemVatRate);
      const code = await generateCode("ADV", "treasury", undefined, tx);
      const rec = await tx.contractBillingLedger.create({
        data: {
          code,
          contractId,
          clientId: parsed.clientId || contract.clientId || null,
          entryType: "ADVANCE_PAYMENT",
          invoiceId: parsed.invoiceId || null,
          bankAccountId: bank.id,
          amount: baseAmt,
          vatAmount: vatAmt,
          retentionPct: 0,
          retentionHeld: 0,
          progressPct: parsed.progressPct ?? 0,
          status: "PENDING_APPROVAL",
          journalEntryId: null,
          notes: parsed.notes || null,
          createdBy: actor?.name || actor?.email || role,
          createdById: actor?.id || null,
        },
      });

      await logAudit(
        "CREATE",
        "ContractBillingLedger",
        rec.id,
        `Created pending advance payment ${rec.code} on contract ${contract.code} (SAR ${baseAmt.toFixed(2)} + VAT SAR ${vatAmt.toFixed(2)}, bank ${bank.code}) awaiting second-person approval`,
        actor || role,
        tx
      );

      const responsePayload = { record: rec, journalEntry: null };
      await tx.paymentIdempotencyRecord.create({
        data: {
          invoiceId: idemScope,
          idempotencyKey: idempotencyKey!,
          requestFingerprint,
          status: "COMPLETED",
          responseStatus: 201,
          responsePayload: JSON.stringify(responsePayload),
        },
      });

      return { ...responsePayload, _httpStatus: 201 };
    });

    const httpStatus = (result as any)._httpStatus || 201;
    const { _httpStatus, ...body } = result as any;
    res.status(httpStatus).json(maskEntity(body, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to process contract billing entry", () => ({
      error: e.message || "Failed to process contract billing entry",
      ...(e.code ? { code: e.code } : {}),
    }));
  }
});

router.post("/contract-billing/:id/approve", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Finance approval authority is required." });
    }

    const bodyCheck = ContractBillingApproveSchema.safeParse(req.body ?? {});
    if (!bodyCheck.success) {
      return res.status(400).json({
        error: formatZodValidationError(bodyCheck.error),
        code: "INVALID_APPROVAL_INPUT",
      });
    }

    const entryId = String(req.params.id || "").trim();
    if (!entryId) {
      return res.status(400).json({ error: "Contract billing entry ID is required." });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "ContractBillingLedger" WHERE "id" = ${entryId} FOR UPDATE`;
      }

      const existing = await tx.contractBillingLedger.findUnique({ where: { id: entryId } });
      if (!existing) {
        throw Object.assign(new Error("Contract billing entry not found."), { httpStatus: 404 });
      }
      if (existing.entryType !== "ADVANCE_PAYMENT") {
        throw Object.assign(new Error("Only pending advance payment entries can be approved here."), {
          httpStatus: 400,
          code: "INVALID_ENTRY_TYPE",
        });
      }
      if (existing.status !== "PENDING_APPROVAL") {
        throw Object.assign(new Error(`Advance payment ${existing.code} has already been processed (${existing.status}).`), {
          httpStatus: 409,
          code: "ALREADY_PROCESSED",
        });
      }

      // Segregation of Duties: approver must be a different authenticated user than the creator
      const actorId = actor?.id ? String(actor.id) : null;
      const sameCreatorById = Boolean(actorId && existing.createdById && actorId === existing.createdById);
      const sameCreatorByIdentity = Boolean(
        !existing.createdById &&
          ((actor?.email && existing.createdBy === actor.email) || (actor?.name && existing.createdBy === actor.name))
      );
      if (!actorId || sameCreatorById || sameCreatorByIdentity) {
        throw Object.assign(
          new Error("Segregation of Duties: the creator of an advance payment cannot approve it."),
          { httpStatus: 403, code: "SOD_VIOLATION" }
        );
      }

      // Lock parent contract before re-checking remaining uncovered contract value
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "Contract" WHERE "id" = ${existing.contractId} FOR UPDATE`;
      }
      const lockedContract = await tx.contract.updateMany({
        where: { id: existing.contractId },
        data: { updatedAt: new Date() },
      });
      if (!lockedContract.count) {
        throw Object.assign(new Error("Parent contract not found."), { httpStatus: 404 });
      }

      const contract = await tx.contract.findUnique({
        where: { id: existing.contractId },
        select: { id: true, code: true, value: true },
      });
      if (!contract || !(contract.value > 0)) {
        throw Object.assign(new Error("Parent contract has no valid positive contract value."), {
          httpStatus: 409,
          code: "INVALID_CONTRACT_VALUE",
        });
      }

      const approvedAdvances = await computeApprovedContractAdvances(tx, existing.contractId, existing.id);
      const remainingUncovered = roundHalala(Math.max(0, contract.value - approvedAdvances));
      if (existing.amount > contract.value + 0.005 || existing.amount > remainingUncovered + 0.005) {
        throw Object.assign(
          new Error(
            `Advance amount (SAR ${existing.amount.toFixed(2)}) exceeds remaining uncovered contract value (SAR ${remainingUncovered.toFixed(2)}).`
          ),
          { httpStatus: 409, code: "ADVANCE_EXCEEDS_CONTRACT_VALUE" }
        );
      }

      const bank = await postingBank(tx, existing.bankAccountId);
      if (!bank) {
        throw Object.assign(new Error("Advance payment requires an active bank account before posting."), {
          httpStatus: 409,
          code: "BANK_ACCOUNT_REQUIRED",
        });
      }

      const baseAmt = roundHalala(existing.amount);
      const vatAmt = roundHalala(existing.vatAmount || 0);
      const grossAmt = roundHalala(baseAmt + vatAmt);

      const glLines = [
        {
          accountCode: bank.glAccount.code,
          debit: grossAmt,
          credit: 0,
          description: `Customer Advance Received in Bank ${bank.code} (${existing.code})`,
        },
        {
          accountCode: "2150",
          debit: 0,
          credit: baseAmt,
          description: `Unearned Customer Advance Liability (${existing.code})`,
        },
        ...(vatAmt > 0
          ? [{ accountCode: "2050", debit: 0, credit: vatAmt, description: `ZATCA Advance VAT Output (${existing.code})` }]
          : []),
      ];

      const approvalNote = bodyCheck.data.note;
      const updatedNotes = approvalNote
        ? existing.notes
          ? `${existing.notes} | [Approval Note: ${approvalNote}]`
          : `[Approval Note: ${approvalNote}]`
        : existing.notes;

      const claimed = await tx.contractBillingLedger.updateMany({
        where: { id: existing.id, status: "PENDING_APPROVAL" },
        data: {
          status: "POSTED",
          approvedById: actorId,
          approvedBy: actor?.name || actor?.email || role,
          approvedAt: new Date(),
          notes: updatedNotes,
        },
      });
      if (claimed.count !== 1) {
        throw Object.assign(new Error(`Advance payment ${existing.code} has already been processed.`), {
          httpStatus: 409,
          code: "ALREADY_PROCESSED",
        });
      }

      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: "JV-CBL",
        description: `Contract Advance Payment ${existing.code} — SAR ${baseAmt.toFixed(2)} (Bank ${bank.code})`,
        referenceType: "CONTRACT_BILLING",
        referenceId: existing.id,
        lines: glLines,
        actor: actor || role,
      });

      await tx.bankAccount.update({
        where: { id: bank.id },
        data: { currentBalance: { increment: grossAmt } },
      });

      const updated = await tx.contractBillingLedger.update({
        where: { id: existing.id },
        data: {
          journalEntryId: jv.id,
        },
      });

      await logAudit(
        "APPROVE",
        "ContractBillingLedger",
        updated.id,
        `Approved and posted advance payment ${updated.code} (SAR ${baseAmt.toFixed(2)} + VAT SAR ${vatAmt.toFixed(2)}) to bank ${bank.code} (GL ${bank.glAccount.code}, JV ${jv.code})`,
        actor || role,
        tx
      );

      return { record: updated, journalEntry: jv };
    });

    res.status(200).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to approve contract advance payment", () => ({
      error: e.message || "Failed to approve contract advance payment",
      ...(e.code ? { code: e.code } : {}),
    }));
  }
});

export default router;
