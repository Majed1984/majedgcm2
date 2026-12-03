import express from "express";
import {
  prisma,
  generateCode,
  hasPermission,
  maskEntity,
  logAudit,
  roundHalala,
  withSerializableTransaction,
} from "../utils";
import { AccountingAutomationService } from "../services/accounting-automation.service";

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
  const jv = await tx.journalEntry.create({
    data: {
      code: jvCode,
      entryDate,
      description,
      referenceType,
      referenceId,
      status: "POSTED",
      totalDebit,
      totalCredit,
      lines: {
        create: resolvedLines.map((l) => ({
          accountId: l.account.id,
          debit: l.debit,
          credit: l.credit,
          description: l.description,
        })),
      },
    },
    include: { lines: { include: { account: true } } },
  });

  for (const l of resolvedLines) {
    const isDebitNormal = l.account.type === "ASSET" || l.account.type === "EXPENSE";
    const delta = roundHalala(isDebitNormal ? l.debit - l.credit : l.credit - l.debit);
    if (delta !== 0) {
      await tx.account.update({
        where: { id: l.account.id },
        data: { balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) } },
      });
    }
  }

  await logAudit("CREATE", "JournalEntry", jv.id, `${jv.code}: ${description} (SAR ${totalDebit.toFixed(2)})`, actor, tx);
  return jv;
}

// ============================================================================
// 1. BANK ACCOUNTS & BANK RECONCILIATION
// ============================================================================
router.get("/banks", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const banks = await prisma.bankAccount.findMany({
      include: {
        glAccount: { select: { id: true, code: true, name: true, balance: true } },
        _count: { select: { payments: true, vendorBills: true, pdcs: true, reconciliations: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    res.json(maskEntity(banks, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list bank accounts", message: e.message });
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

    const code = await generateCode("BankAccount", "treasury");
    const openBal = roundHalala(Number(openingBalance || 0));
    const defaultGl = glAccountId
      ? await prisma.account.findUnique({ where: { id: String(glAccountId) } })
      : await prisma.account.findUnique({ where: { code: "1010" } });

    const bank = await prisma.bankAccount.create({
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

    await logAudit("CREATE", "BankAccount", bank.id, `Created Bank Account ${bank.code} (${bank.bankName} - ${bank.accountName})`, actor || role);
    res.status(201).json(maskEntity(bank, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to create bank account", message: e.message });
  }
});

router.get("/reconciliations", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const items = await prisma.bankReconciliation.findMany({
      include: {
        bankAccount: { select: { id: true, code: true, bankName: true, accountName: true, currentBalance: true } },
        lines: { orderBy: { transactionDate: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(items, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list bank reconciliations", message: e.message });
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
    const bank = await prisma.bankAccount.findUnique({ where: { id: String(bankAccountId) } });
    if (!bank) return res.status(404).json({ error: "Bank account not found." });

    const stmtBal = roundHalala(Number(statementBalance));
    const bookBal = roundHalala(Number(bank.currentBalance || 0));
    const diff = roundHalala(stmtBal - bookBal);
    const code = await generateCode("BankRecon", "treasury");

    const parsedLines = Array.isArray(lines)
      ? lines.map((l: any) => ({
          transactionDate: new Date(l.transactionDate || statementDate),
          description: String(l.description || "Statement Line").trim(),
          reference: l.reference ? String(l.reference).trim() : null,
          amount: roundHalala(Number(l.amount || 0)),
          isMatched: Boolean(l.isMatched),
          journalEntryId: l.journalEntryId ? String(l.journalEntryId) : null,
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

    await logAudit("CREATE", "BankReconciliation", recon.id, `Opened Bank Reconciliation ${recon.code} for ${bank.bankName} (Stmt: ${stmtBal}, Book: ${bookBal}, Diff: ${diff})`, actor || role);
    res.status(201).json(maskEntity(recon, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to create bank reconciliation", message: e.message });
  }
});

router.put("/reconciliations/:id/match-line", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { lineId, isMatched, journalEntryId } = req.body;
    if (!lineId) return res.status(400).json({ error: "lineId is required." });

    const recon = await prisma.bankReconciliation.findUnique({
      where: { id: req.params.id },
    });
    if (!recon) {
      return res.status(404).json({ error: "Bank reconciliation not found." });
    }
    if (recon.status === "RECONCILED") {
      return res.status(409).json({
        error: `Bank reconciliation ${recon.code} is already RECONCILED and cannot be modified.`,
        code: "RECONCILIATION_LOCKED",
      });
    }

    const line = await prisma.bankReconciliationLine.findUnique({
      where: { id: String(lineId) },
    });
    if (!line || line.reconciliationId !== req.params.id) {
      return res.status(404).json({ error: "Reconciliation line not found for this bank reconciliation." });
    }

    const updated = await prisma.bankReconciliationLine.update({
      where: { id: line.id },
      data: {
        isMatched: isMatched !== undefined ? Boolean(isMatched) : true,
        ...(journalEntryId !== undefined ? { journalEntryId: journalEntryId || null } : {}),
      },
    });
    res.json(maskEntity(updated, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to match reconciliation line", message: e.message });
  }
});

router.post("/reconciliations/:id/finalize", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "approve") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const postAdjustmentGl = req.body?.postAdjustmentGl !== false;
    const result = await withSerializableTransaction(async (tx) => {
      const recon = await tx.bankReconciliation.findUnique({
        where: { id: req.params.id },
        include: { bankAccount: true, lines: true },
      });
      if (!recon) {
        const err: any = new Error("Bank reconciliation not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (recon.status === "RECONCILED") {
        const err: any = new Error(`Bank reconciliation ${recon.code} is already RECONCILED.`);
        err.httpStatus = 409;
        throw err;
      }

      const liveBank = await tx.bankAccount.findUnique({ where: { id: recon.bankAccountId } });
      if (!liveBank) {
        const err: any = new Error("Linked bank account not found.");
        err.httpStatus = 404;
        throw err;
      }

      const liveBookBalance = roundHalala(Number(liveBank.currentBalance || 0));
      const diff = roundHalala(recon.statementBalance - liveBookBalance);
      let adjustmentJv: any = null;
      if (postAdjustmentGl && Math.abs(diff) >= 0.01) {
        const absDiff = Math.abs(diff);
        // Negative difference (bank < book) => Bank charges (Dr 6050 / Cr 1010)
        // Positive difference (bank > book) => Interest / Other income (Dr 1010 / Cr 4010)
        adjustmentJv = await postBalancedGlInTx({
          tx,
          jvPrefix: "JV-BR",
          entryDate: recon.statementDate,
          description: `Bank Reconciliation Adjustment (${recon.code}) for ${liveBank.bankName}`,
          referenceType: "BANK_RECON",
          referenceId: recon.id,
          lines:
            diff < 0
              ? [
                  { accountCode: "6050", debit: absDiff, credit: 0, description: `Bank Charges & Fees (${recon.code})` },
                  { accountCode: "1010", debit: 0, credit: absDiff, description: `Bank Balance Reduction (${recon.code})` },
                ]
              : [
                  { accountCode: "1010", debit: absDiff, credit: 0, description: `Bank Credit / Interest (${recon.code})` },
                  { accountCode: "4010", debit: 0, credit: absDiff, description: `Bank Credit Adjustment (${recon.code})` },
                ],
          actor: actor || role,
        });

        await tx.bankAccount.update({
          where: { id: recon.bankAccountId },
          data: { currentBalance: { increment: diff } },
        });
      }

      await tx.bankReconciliationLine.updateMany({
        where: { reconciliationId: recon.id },
        data: { isMatched: true },
      });

      const finalized = await tx.bankReconciliation.update({
        where: { id: recon.id },
        data: {
          bookBalance: postAdjustmentGl ? recon.statementBalance : liveBookBalance,
          difference: postAdjustmentGl ? 0 : diff,
          status: "RECONCILED",
          reconciledBy: actor?.name || actor?.email || role,
          reconciledAt: new Date(),
        },
        include: { bankAccount: true, lines: true },
      });

      await logAudit("UPDATE", "BankReconciliation", recon.id, `Finalized Bank Reconciliation ${recon.code}${adjustmentJv ? ` with GL ${adjustmentJv.code}` : ""}`, actor || role, tx);
      return { reconciliation: finalized, journalEntry: adjustmentJv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to finalize bank reconciliation", ...(e.code ? { code: e.code } : {}) });
  }
});

// ============================================================================
// 2. POST-DATED CHEQUES (PDC) REGISTER & CLEARING / BOUNCE GL
// ============================================================================
router.get("/pdcs", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const pdcs = await prisma.postDatedCheque.findMany({
      include: { bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } } },
      orderBy: { maturityDate: "asc" },
    });
    res.json(maskEntity(pdcs, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list PDCs", message: e.message });
  }
});

router.post("/pdcs", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { direction, chequeNumber, bankName, bankAccountId, clientId, partyName, amount, issueDate, maturityDate, notes } = req.body;
    const dir = String(direction || "RECEIVABLE").toUpperCase();
    const amt = roundHalala(Number(amount || 0));
    if (!["RECEIVABLE", "PAYABLE"].includes(dir) || !chequeNumber || !bankName || !partyName || amt <= 0 || !maturityDate) {
      return res.status(400).json({ error: "direction (RECEIVABLE/PAYABLE), chequeNumber, bankName, partyName, positive amount, and maturityDate are required." });
    }

    const code = await generateCode("PDC", "treasury");
    const result = await withSerializableTransaction(async (tx) => {
      const pdc = await tx.postDatedCheque.create({
        data: {
          code,
          direction: dir,
          chequeNumber: String(chequeNumber).trim(),
          bankName: String(bankName).trim(),
          bankAccountId: bankAccountId ? String(bankAccountId) : null,
          clientId: clientId ? String(clientId) : null,
          partyName: String(partyName).trim(),
          amount: amt,
          issueDate: issueDate ? new Date(issueDate) : new Date(),
          maturityDate: new Date(maturityDate),
          status: dir === "RECEIVABLE" ? "RECEIVED" : "ISSUED",
          notes: notes ? String(notes).trim() : null,
        },
      });

      // Register PDC GL:
      // RECEIVABLE: Dr 1120 PDC Receivable / Cr 1200 AR
      // PAYABLE:    Dr 2010 AP / Cr 2120 PDC Payable
      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: "JV-PDC",
        entryDate: pdc.issueDate,
        description: `${dir} PDC ${pdc.code} (#${pdc.chequeNumber}) — ${pdc.partyName}`,
        referenceType: "PDC_INIT",
        referenceId: pdc.id,
        lines:
          dir === "RECEIVABLE"
            ? [
                { accountCode: "1120", debit: amt, credit: 0, description: `PDC Receivable ${pdc.chequeNumber}` },
                { accountCode: "1200", debit: 0, credit: amt, description: `AR Settled by PDC ${pdc.chequeNumber}` },
              ]
            : [
                { accountCode: "2010", debit: amt, credit: 0, description: `AP Settled by PDC ${pdc.chequeNumber}` },
                { accountCode: "2120", debit: 0, credit: amt, description: `PDC Payable ${pdc.chequeNumber}` },
              ],
        actor: actor || role,
      });

      const updated = await tx.postDatedCheque.update({
        where: { id: pdc.id },
        data: { journalEntryId: jv.id },
        include: { bankAccount: true },
      });
      return { pdc: updated, journalEntry: jv };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to register PDC", ...(e.code ? { code: e.code } : {}) });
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
      if (nextStatus === "CLEARED") {
        jv = await postBalancedGlInTx({
          tx,
          jvPrefix: "JV-PDCC",
          description: `PDC Cleared ${pdc.code} (#${pdc.chequeNumber}) — ${pdc.partyName}`,
          referenceType: "PDC_CLEAR",
          referenceId: pdc.id,
          lines:
            pdc.direction === "RECEIVABLE"
              ? [
                  { accountCode: "1010", debit: pdc.amount, credit: 0, description: `Bank Deposit from Cleared PDC ${pdc.chequeNumber}` },
                  { accountCode: "1120", debit: 0, credit: pdc.amount, description: `Clear PDC Receivable ${pdc.chequeNumber}` },
                ]
              : [
                  { accountCode: "2120", debit: pdc.amount, credit: 0, description: `Clear PDC Payable ${pdc.chequeNumber}` },
                  { accountCode: "1010", debit: 0, credit: pdc.amount, description: `Bank Disbursement for Cleared PDC ${pdc.chequeNumber}` },
                ],
          actor: actor || role,
        });

        if (pdc.bankAccountId) {
          await tx.bankAccount.update({
            where: { id: pdc.bankAccountId },
            data: {
              currentBalance:
                pdc.direction === "RECEIVABLE" ? { increment: pdc.amount } : { decrement: pdc.amount },
            },
          });
        }
      } else if (nextStatus === "BOUNCED" || nextStatus === "CANCELLED") {
        // Re-instate AR or AP and reverse PDC sub-ledger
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
      }

      const updated = await tx.postDatedCheque.update({
        where: { id: pdc.id },
        data: { status: nextStatus, ...(jv ? { clearedJvId: jv.id } : {}) },
        include: { bankAccount: true },
      });

      return { pdc: updated, journalEntry: jv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to transition PDC", ...(e.code ? { code: e.code } : {}) });
  }
});

// ============================================================================
// 3. CASH ON DELIVERY (COD) COLLECTION & BANK SETTLEMENT WORKFLOW
// ============================================================================
router.get("/cod", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const items = await prisma.codShipment.findMany({
      include: { bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(items, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list COD shipments", message: e.message });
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
    res.status(500).json({ error: "Failed to create COD shipment", message: e.message });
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
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to collect COD shipment", ...(e.code ? { code: e.code } : {}) });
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

      if (cod.invoiceId) {
        const linkedInv = await tx.financeInvoice.findUnique({ where: { id: cod.invoiceId } });
        if (linkedInv) {
          if (linkedInv.status === "PAID") {
            const err: any = new Error(`Linked invoice ${linkedInv.code} is already PAID.`);
            err.httpStatus = 409;
            err.code = "INVOICE_ALREADY_PAID";
            throw err;
          }
          const invGross = roundHalala(
            Number(linkedInv.grossAmount || (Number(linkedInv.amount || 0) + Number(linkedInv.vatAmount || 0)))
          );
          if (collected >= invGross - 0.01) {
            await tx.financeInvoice.update({
              where: { id: linkedInv.id },
              data: { status: "PAID" },
            });
          }
        }
      }

      const glLines: Array<{ accountCode: string; debit: number; credit: number; description: string }> = [
        { accountCode: "1010", debit: netBank, credit: 0, description: `COD Bank Settlement Net Deposit (${cod.code})` },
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

      if (bankAccountId) {
        await tx.bankAccount.update({
          where: { id: String(bankAccountId) },
          data: { currentBalance: { increment: netBank } },
        });
      }

      const updated = await tx.codShipment.update({
        where: { id: cod.id },
        data: {
          courierFee: fee,
          netSettlementAmount: netBank,
          bankAccountId: bankAccountId ? String(bankAccountId) : null,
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
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to settle COD shipment", ...(e.code ? { code: e.code } : {}) });
  }
});

// ============================================================================
// 4. CUSTOMER REFUNDS & VENDOR ADJUSTMENTS
// ============================================================================
router.get("/adjustments", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const items = await prisma.financialAdjustment.findMany({ orderBy: { createdAt: "desc" } });
    res.json(maskEntity(items, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list financial adjustments", message: e.message });
  }
});

router.post("/adjustments", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { adjustmentType, clientId, partyName, invoiceId, vendorBillId, bankAccountId, amount, reason } = req.body;
    const type = String(adjustmentType || "").toUpperCase();
    const amt = roundHalala(Number(amount || 0));
    if (!["CUSTOMER_REFUND", "VENDOR_ADJUSTMENT"].includes(type) || !partyName || amt <= 0 || !String(reason || "").trim()) {
      return res.status(400).json({ error: "adjustmentType (CUSTOMER_REFUND/VENDOR_ADJUSTMENT), partyName, positive amount, and reason are required." });
    }

    const code = await generateCode(type === "CUSTOMER_REFUND" ? "CREF" : "VADJ", "treasury");
    const result = await withSerializableTransaction(async (tx) => {
      const adj = await tx.financialAdjustment.create({
        data: {
          code,
          adjustmentType: type,
          clientId: clientId ? String(clientId) : null,
          partyName: String(partyName).trim(),
          invoiceId: invoiceId ? String(invoiceId) : null,
          vendorBillId: vendorBillId ? String(vendorBillId) : null,
          bankAccountId: bankAccountId ? String(bankAccountId) : null,
          amount: amt,
          reason: String(reason).trim(),
          status: "POSTED",
          createdBy: actor?.name || actor?.email || role,
        },
      });

      // CUSTOMER_REFUND:   Dr 1200 AR / Cr 1010 Cash & Bank (refunds credit balance/overpayment to customer)
      // VENDOR_ADJUSTMENT: Dr 2010 AP / Cr 5010 Direct Costs (vendor rebate / debit memo reducing payable)
      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: type === "CUSTOMER_REFUND" ? "JV-CRF" : "JV-VAD",
        description: `${type === "CUSTOMER_REFUND" ? "Customer Refund" : "Vendor Adjustment"} ${adj.code} (${adj.partyName}): ${adj.reason}`,
        referenceType: type,
        referenceId: adj.id,
        lines:
          type === "CUSTOMER_REFUND"
            ? [
                { accountCode: "1200", debit: amt, credit: 0, description: `Customer Refund Debit AR (${adj.code})` },
                { accountCode: "1010", debit: 0, credit: amt, description: `Bank Refund Disbursement (${adj.code})` },
              ]
            : [
                { accountCode: "2010", debit: amt, credit: 0, description: `Vendor AP Debit Adjustment (${adj.code})` },
                { accountCode: "5010", debit: 0, credit: amt, description: `Vendor Rebate / Cost Reduction (${adj.code})` },
              ],
        actor: actor || role,
      });

      if (type === "CUSTOMER_REFUND" && bankAccountId) {
        await tx.bankAccount.update({
          where: { id: String(bankAccountId) },
          data: { currentBalance: { decrement: amt } },
        });
      }

      const updated = await tx.financialAdjustment.update({
        where: { id: adj.id },
        data: { journalEntryId: jv.id },
      });
      return { adjustment: updated, journalEntry: jv };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to post financial adjustment", ...(e.code ? { code: e.code } : {}) });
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
    res.status(500).json({ error: "Failed to load multi-currency data", message: e.message });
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
    res.status(500).json({ error: "Failed to save currency rate", message: e.message });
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
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to post FX settlement", ...(e.code ? { code: e.code } : {}) });
  }
});

// ============================================================================
// 6. FISCAL YEARS, PERIOD LOCKING, YEAR-END CLOSING & BUDGET VS. ACTUAL
// ============================================================================
router.get("/fiscal-years", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const years = await prisma.fiscalYear.findMany({
      include: {
        periods: { orderBy: { periodNumber: "asc" } },
        budgets: { include: { account: { select: { id: true, code: true, name: true, type: true } } } },
      },
      orderBy: { startDate: "desc" },
    });
    res.json(maskEntity(years, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list fiscal years", message: e.message });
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
    res.status(500).json({ error: "Failed to create fiscal year", message: e.message });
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
    if (!lock && period.fiscalYear.status === "CLOSED") {
      return res.status(409).json({ error: `Cannot unlock period ${period.name}: Fiscal Year ${period.fiscalYear.code} is permanently CLOSED.` });
    }

    const updated = await prisma.accountingPeriod.update({
      where: { id: period.id },
      data: {
        isLocked: lock,
        lockedBy: lock ? actor?.name || actor?.email || role : null,
        lockedAt: lock ? new Date() : null,
      },
    });
    await logAudit("UPDATE", "AccountingPeriod", updated.id, `${lock ? "Locked" : "Unlocked"} Accounting Period ${updated.name}`, actor || role);
    res.json(updated);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to update accounting period lock", message: e.message });
  }
});

router.post("/fiscal-years/:id/close", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "approve") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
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

        const totalDr = roundHalala(closingLines.reduce((s, l) => s + l.debit, 0));
        const totalCr = roundHalala(closingLines.reduce((s, l) => s + l.credit, 0));
        const jvCode = await AccountingAutomationService.generateJvCode("JV-CLOSE", tx);

        closingJv = await tx.journalEntry.create({
          data: {
            code: jvCode,
            entryDate: fy.endDate,
            description: `SOCPA Fiscal Year-End Closing Entry for ${fy.code} (Net Income: SAR ${netIncome.toFixed(2)})`,
            referenceType: "FISCAL_CLOSE",
            referenceId: fy.id,
            status: "POSTED",
            totalDebit: totalDr,
            totalCredit: totalCr,
            lines: {
              create: closingLines.map((l) => ({
                accountId: l.account.id,
                debit: l.debit,
                credit: l.credit,
                description: l.description,
              })),
            },
          },
          include: { lines: { include: { account: true } } },
        });

        for (const l of closingLines) {
          const isDebitNormal = l.account.type === "ASSET" || l.account.type === "EXPENSE";
          const delta = roundHalala(isDebitNormal ? l.debit - l.credit : l.credit - l.debit);
          if (delta !== 0) {
            await tx.account.update({
              where: { id: l.account.id },
              data: { balance: delta > 0 ? { increment: delta } : { decrement: Math.abs(delta) } },
            });
          }
        }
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

      await logAudit("UPDATE", "FiscalYear", fy.id, `Closed Fiscal Year ${fy.code} (Revenue: ${totalRevenue}, Expense: ${totalExpense}, Net Income: ${netIncome})`, actor || role, tx);
      return { fiscalYear: closedFy, summary: { totalRevenue, totalExpense, netIncome }, closingJournalEntry: closingJv };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to close fiscal year" });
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
    res.status(500).json({ error: "Failed to save GL budget", message: e.message });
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
        account: {
          include: {
            lines: {
              where: {
                journalEntry: {
                  status: { in: ["POSTED", "REVERSED"] },
                  referenceType: { not: "FISCAL_CLOSE" },
                  entryDate: { gte: fy.startDate, lte: fy.endDate },
                },
              },
            },
          },
        },
      },
      orderBy: { account: { code: "asc" } },
    });

    let totalBudgeted = 0;
    let totalActual = 0;
    const rows = budgets.map((b) => {
      const sumDr = roundHalala(b.account.lines.reduce((s, l) => s + Number(l.debit || 0), 0));
      const sumCr = roundHalala(b.account.lines.reduce((s, l) => s + Number(l.credit || 0), 0));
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
    res.status(500).json({ error: "Failed to calculate Budget vs. Actual", message: e.message });
  }
});

// ============================================================================
// 7. CONFIGURABLE TAX CODES (VAT / WHT / ZAKAT) & CONTRACT ADVANCE / IPC / RETENTION
// ============================================================================
router.get("/tax-codes", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const codes = await prisma.taxCode.findMany({ orderBy: { code: "asc" } });
    res.json(codes);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list tax codes", message: e.message });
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
    res.status(500).json({ error: "Failed to save tax code", message: e.message });
  }
});

router.get("/contract-billing", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) return res.status(403).json({ error: "Access denied" });
    const items = await prisma.contractBillingLedger.findMany({ orderBy: { createdAt: "desc" } });
    res.json(maskEntity(items, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to list contract billing ledger", message: e.message });
  }
});

router.post("/contract-billing", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "edit")) return res.status(403).json({ error: "Access denied" });

    const { contractId, clientId, entryType, invoiceId, amount, vatRate, retentionPct, progressPct, notes } = req.body;
    const type = String(entryType || "").toUpperCase();
    const baseAmt = roundHalala(Number(amount || 0));
    if (!contractId || !["ADVANCE_PAYMENT", "IPC_PROGRESS", "RETENTION_RELEASE"].includes(type) || baseAmt <= 0) {
      return res.status(400).json({ error: "contractId, entryType (ADVANCE_PAYMENT/IPC_PROGRESS/RETENTION_RELEASE), and positive amount are required." });
    }

    const rate = vatRate !== undefined && vatRate !== null && vatRate !== ""
      ? Number(vatRate)
      : type === "RETENTION_RELEASE" ? 0 : 0.15;
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
      return res.status(400).json({ error: "vatRate must be a valid decimal between 0 and 1 (e.g., 0.15 for 15%)." });
    }
    const vatAmt = roundHalala(baseAmt * rate);
    const grossAmt = roundHalala(baseAmt + vatAmt);
    const rawRetPct = retentionPct !== undefined && retentionPct !== null && retentionPct !== ""
      ? Number(retentionPct)
      : 10;
    if (!Number.isFinite(rawRetPct) || rawRetPct < 0 || rawRetPct > 50) {
      return res.status(400).json({ error: "retentionPct must be a number between 0 and 50." });
    }
    const retPct = type === "IPC_PROGRESS" ? rawRetPct : 0;
    const retentionHeld = type === "IPC_PROGRESS" ? roundHalala(baseAmt * (retPct / 100)) : 0;

    const code = await generateCode(type === "ADVANCE_PAYMENT" ? "ADV" : type === "IPC_PROGRESS" ? "IPC" : "RET", "treasury");
    const result = await withSerializableTransaction(async (tx) => {
      if (type === "RETENTION_RELEASE") {
        const priorEntries = await tx.contractBillingLedger.findMany({
          where: { contractId: String(contractId) },
          select: { entryType: true, retentionHeld: true, amount: true },
        });
        const totalHeld = roundHalala(
          priorEntries
            .filter((e) => e.entryType === "IPC_PROGRESS")
            .reduce((s, e) => s + Number(e.retentionHeld || 0), 0)
        );
        const totalReleased = roundHalala(
          priorEntries
            .filter((e) => e.entryType === "RETENTION_RELEASE")
            .reduce((s, e) => s + Number(e.amount || 0), 0)
        );
        const availableRetention = roundHalala(Math.max(0, totalHeld - totalReleased));
        if (baseAmt > availableRetention + 0.01) {
          const err: any = new Error(
            `Retention release (SAR ${baseAmt.toFixed(2)}) exceeds available held retention (SAR ${availableRetention.toFixed(2)}) for this contract.`
          );
          err.httpStatus = 400;
          err.code = "RETENTION_RELEASE_EXCEEDS_HELD";
          throw err;
        }
      }

      const rec = await tx.contractBillingLedger.create({
        data: {
          code,
          contractId: String(contractId),
          clientId: clientId ? String(clientId) : null,
          entryType: type,
          invoiceId: invoiceId ? String(invoiceId) : null,
          amount: baseAmt,
          vatAmount: vatAmt,
          retentionPct: retPct,
          retentionHeld,
          progressPct: Number(progressPct || 0),
          status: type === "RETENTION_RELEASE" ? "RELEASED" : "POSTED",
          notes: notes ? String(notes).trim() : null,
          createdBy: actor?.name || actor?.email || role,
        },
      });

      let glLines: Array<{ accountCode: string; debit: number; credit: number; description: string }> = [];
      if (type === "ADVANCE_PAYMENT") {
        // Dr 1010 Cash (Gross) / Cr 2150 Customer Advances (Net) + Cr 2050 VAT Output
        glLines = [
          { accountCode: "1010", debit: grossAmt, credit: 0, description: `Customer Advance Received (${rec.code})` },
          { accountCode: "2150", debit: 0, credit: baseAmt, description: `Unearned Customer Advance Liability (${rec.code})` },
          ...(vatAmt > 0 ? [{ accountCode: "2050", debit: 0, credit: vatAmt, description: `ZATCA Advance VAT Output (${rec.code})` }] : []),
        ];
      } else if (type === "IPC_PROGRESS") {
        // Dr 1200 AR (Gross - Retention) + Dr 1260 Contract Retention Receivable (Retention) / Cr 4010 Revenue (Net) + Cr 2050 VAT Output
        const arCollectible = roundHalala(grossAmt - retentionHeld);
        glLines = [
          { accountCode: "1200", debit: arCollectible, credit: 0, description: `IPC Progress Receivable (${rec.code})` },
          ...(retentionHeld > 0 ? [{ accountCode: "1260", debit: retentionHeld, credit: 0, description: `Contract Retention Holdback ${retPct}% (${rec.code})` }] : []),
          { accountCode: "4010", debit: 0, credit: baseAmt, description: `IPC Progress Revenue (${rec.code})` },
          ...(vatAmt > 0 ? [{ accountCode: "2050", debit: 0, credit: vatAmt, description: `ZATCA IPC VAT Output (${rec.code})` }] : []),
        ];
      } else {
        // RETENTION_RELEASE: Dr 1010 Cash / Cr 1260 Contract Retention Receivable
        glLines = [
          { accountCode: "1010", debit: baseAmt, credit: 0, description: `Retention Cash Release (${rec.code})` },
          { accountCode: "1260", debit: 0, credit: baseAmt, description: `Clear Contract Retention Receivable (${rec.code})` },
        ];
      }

      const jv = await postBalancedGlInTx({
        tx,
        jvPrefix: "JV-CBL",
        description: `Contract Billing (${type}) ${rec.code} — SAR ${baseAmt.toFixed(2)}`,
        referenceType: "CONTRACT_BILLING",
        referenceId: rec.id,
        lines: glLines,
        actor: actor || role,
      });

      const updated = await tx.contractBillingLedger.update({
        where: { id: rec.id },
        data: { journalEntryId: jv.id },
      });
      return { record: updated, journalEntry: jv };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    res.status(e.httpStatus || 500).json({ error: e.message || "Failed to post contract billing entry", ...(e.code ? { code: e.code } : {}) });
  }
});

export default router;
