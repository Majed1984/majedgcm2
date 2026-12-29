import { sendRouteError, sendServerError } from "../lib/http-runtime";
import { postingBank } from "../services/posting-bank";
import { submitFiscalDocument } from "../services/fiscal-documents";
import { sanitizeAuditLogsForRole } from "./audit";
import express from "express";
import crypto from "crypto";
import { z } from "zod";
import {
  prisma,
  hasPermission,
  shouldMask,
  maskEntity,
  logAudit,
  roundHalala,
  getSystemSettings,
  withSerializableTransaction,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders,
  parseBoundedDateRange,
} from "../utils";
import { zatcaProvider, UblInvoiceLineInput } from "../lib/zatcaProvider";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateInvoiceHtml } from "../lib/templates/invoicePdfTemplate";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { postJournalEntry } from "../services/journal-posting";

const router = express.Router();

// Approve one external bank settlement. The processor reference is the retry key.
router.post("/pos-settlements/approve", async (req, res) => {
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, "finance", "approve")) return res.sendStatus(403);
  const { amount, bankAccountId, reference } = req.body || {};
  if (typeof reference !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{4,99}$/.test(reference) ||
      typeof bankAccountId !== "string" || !bankAccountId ||
      !Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(Math.round(amount*100)) || roundHalala(amount) !== amount)
    return res.status(400).json({ error: "Supply a bank, processor reference and positive settlement amount in SAR." });
  const referenceId = reference.toUpperCase();
  const conflict = (message: string) => Object.assign(new Error(message), { httpStatus: 409 });
  try {
    const entry = await withSerializableTransaction(async tx => {
      const referenceType = "POS_SETTLEMENT";
      const description = `POS settlement ${referenceId} to bank ${bankAccountId}`;
      const existing = await tx.journalEntry.findUnique({
        where: { referenceType_referenceId: { referenceType, referenceId } }
      });
      if (existing) {
        if (existing.description !== description || existing.totalDebit !== amount || existing.status !== "POSTED")
          throw conflict("Processor reference already used for a different settlement.");
        return existing;
      }
      const now = new Date();
      await AccountingAutomationService.assertAccountingPeriodOpen(now, tx);
      const bank = await tx.bankAccount.findUnique({ where: { id: bankAccountId }, include: { glAccount: true } });
      const clearing = await tx.account.findUnique({ where: { code: "1025" } });
      const gl = bank?.glAccount;
      if (!bank?.isActive || !gl?.isActive || gl.type !== "ASSET" || !clearing?.isActive ||
          clearing.id === gl.id || [bank, gl, clearing].some(row => row.currency !== "SAR"))
        throw conflict("An active SAR bank and distinct clearing account are required.");
      const reserved = await tx.account.updateMany({
        where: { id: clearing.id, balance: { gte: amount } }, data: { balance: { decrement: amount } }
      });
      if (reserved.count !== 1) throw conflict("Settlement exceeds the available clearing balance.");
      const posted = await postJournalEntry(tx, {
        code: await AccountingAutomationService.generateJvCode("JV-POS-SET", tx),
        referenceType,
        referenceId,
        entryDate: now,
        description,
        lines: [
          { accountId: gl.id, debit: amount, credit: 0 },
          { accountId: clearing.id, debit: 0, credit: amount },
        ],
        actor,
        auditAction: "APPROVE",
        auditDetails: description,
        updateAccountBalances: false,
      });
      await tx.account.update({ where: { id: gl.id }, data: { balance: { increment: amount } } });
      await tx.bankAccount.update({ where: { id: bank.id }, data: { currentBalance: { increment: amount } } });
      return posted;
    });
    res.json(entry);
  } catch (e: any) {
    if ([409,423].includes(e.httpStatus)) return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message }));
    if (e.code === "P2002") return res.sendStatus(409);
    sendServerError(res, req, e, "Unable to post settlement");
  }
});

// A symbol keeps the original exception out of serialized issuance outcomes.
const submissionFailure = Symbol("submissionFailure");
const submissionMessage = "Fiscal submission did not complete locally. Inspect the durable document before retrying an uncertain gateway outcome.";
export interface DurableIssuanceOutcome {
  [submissionFailure]?: unknown;
  httpStatus: number;
  ok: boolean;
  errorBody?: Record<string, any>;
  invoice?: any;
  journalEntry?: any;
  uuid?: string;
  invoiceHash?: string;
  previousInvoiceHash?: string;
  qrCode?: string;
  ublXml?: string;
  clearanceStatus?: string;
  simulationMode?: boolean;
  complianceStatus?: string;
  warnings?: string[];
  recoveredFromAcceptedSubmission?: boolean;
}

export function sendIssuanceError(res: express.Response, req: express.Request, outcome: DurableIssuanceOutcome, draftNote?: unknown) {
  if (submissionFailure in outcome) return sendServerError(res, req, outcome[submissionFailure], submissionMessage);
  return res.status(outcome.httpStatus).json(draftNote ? { ...outcome.errorBody, draftNote } : outcome.errorBody);
}

/**
 * Shared durable invoice issuance and post-gateway recovery coordinator.
 *
 * State Machine:
 *   DRAFT | REJECTED | FAILED_RETRYABLE
 *     --[atomic updateMany claim]--> CLAIMED
 *     --[gateway accepted]---------> SUBMITTED_ACCEPTED (persists UUID, Hash, QR, Signed XML immediately)
 *     --[atomic GL + finalization]-> ISSUED
 *
 * If a process crashes or the local database fails after the gateway accepts the invoice
 * (invoice is in SUBMITTED_ACCEPTED), retrying issuance recovers from the persisted
 * accepted artifacts without resubmitting to the ZATCA gateway or duplicating GL entries.
 */
export async function executeDurableInvoiceIssuance(params: {
  invoiceId: string;
  user: any;
  role: string;
  alreadyIssuedStatusCode?: number;
  simulatePostGatewayDbFailure?: boolean;
}): Promise<DurableIssuanceOutcome> {
  const {
    invoiceId,
    user,
    role,
    alreadyIssuedStatusCode = 400,
    simulatePostGatewayDbFailure = false,
  } = params;

  let inv = await prisma.financeInvoice.findUnique({
    where: { id: invoiceId },
    include: {
      client: true,
      request: { include: { project: true } },
      lines: { orderBy: { lineNumber: "asc" } },
    },
  });

  if (!inv) {
    return {
      httpStatus: 404,
      ok: false,
      errorBody: { error: "Invoice not found" },
    };
  }

  if (inv.status === "CANCELLED") {
    return {
      httpStatus: 400,
      ok: false,
      errorBody: { error: "Cannot issue a cancelled invoice" },
    };
  }

  // The private outbox is authoritative even if writing the invoice projection failed after acceptance.
  const acceptedDocument = await prisma.fiscalDocument.findFirst({ where: { invoiceId, state: "ACCEPTED" }, orderBy: { counter: "desc" } });
  if (acceptedDocument?.responseJson && inv.issuanceStatus !== "ISSUED") {
    const accepted = JSON.parse(acceptedDocument.responseJson);
    await prisma.financeInvoice.update({ where: { id: invoiceId }, data: { issuanceStatus: "SUBMITTED_ACCEPTED", zatcaUuid: acceptedDocument.id,
      icv: acceptedDocument.counter, zatcaInvoiceHash: accepted.invoiceHash, zatcaPreviousInvoiceHash: accepted.previousInvoiceHash,
      zatcaQrCode: accepted.qrCode, zatcaSignedXml: accepted.clearedInvoiceXml, zatcaClearanceStatus: accepted.status,
      zatcaComplianceStatus: accepted.complianceStatus, zatcaGatewayResponse: acceptedDocument.responseJson } });
    inv = (await prisma.financeInvoice.findUnique({ where: { id: invoiceId }, include: { client: true, request: { include: { project: true } }, lines: { orderBy: { lineNumber: "asc" } } } }))!;
  }
  // 1. Check if already fully issued
  if (
    inv.isIssued &&
    inv.issuanceStatus === "ISSUED" &&
    (inv.zatcaClearanceStatus === "CLEARED" || inv.zatcaClearanceStatus === "REPORTED")
  ) {
    return {
      httpStatus: alreadyIssuedStatusCode,
      ok: false,
      errorBody: {
        error: "Invoice has already been issued and cleared/reported. Issued tax invoices are immutable.",
        code: "INVOICE_ALREADY_ISSUED",
      },
    };
  }

  // Helper to execute Step E (Atomic Finalization + Unique GL Posting + Mandatory Audit)
  const finalizeAcceptedSubmission = async (
    acceptedArtifacts: {
      uuid: string;
      invoiceHash: string;
      previousInvoiceHash: string;
      qrCode: string;
      status: string;
      complianceStatus: string;
      simulationMode: boolean;
      clearedInvoiceXml: string;
      clearedAt: string;
      warningMessages?: string[];
      baseAmount: number;
      vatAmount: number;
      grossAmount: number;
    },
    isRecovery: boolean
  ): Promise<DurableIssuanceOutcome> => {
    if (simulatePostGatewayDbFailure && process.env.NODE_ENV !== "production") {
      throw new Error("SIMULATED_POST_GATEWAY_PERSISTENCE_FAILURE: Database write failed after gateway acceptance.");
    }

    const finalized = await withSerializableTransaction(async (tx) => {
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "FinanceInvoice" WHERE "id" = ${inv.id} FOR UPDATE`;
      }
      // Acquire immediate write lock on FinanceInvoice row first to prevent SHARED->RESERVED deadlocks
      await tx.financeInvoice.updateMany({
        where: { id: inv.id },
        data: { updatedAt: new Date() },
      });

      // A recovery request may have read SUBMITTED_ACCEPTED before another finalizer committed.
      // Re-read under the write lock so only one request finalizes and audits issuance.
      const current = await tx.financeInvoice.findUniqueOrThrow({ where: { id: inv.id } });
      if(current.isIssued || current.issuanceStatus === 'ISSUED') return { alreadyIssued: true as const };
      const fiscalDocument = await tx.fiscalDocument.findUnique({where:{id:acceptedArtifacts.uuid},select:{issuedAt:true}});
      const postingDate = fiscalDocument?.issuedAt || new Date(acceptedArtifacts.clearedAt || Date.now());
      await AccountingAutomationService.assertAccountingPeriodOpen(postingDate, tx);

      const arAccount = await tx.account.findUnique({ where: { code: "1200" } });
      const revAccount = await tx.account.findUnique({ where: { code: "4010" } });
      const vatAccount = await tx.account.findUnique({ where: { code: "2050" } });

      if (!arAccount || !revAccount || !vatAccount || !arAccount.isActive || !revAccount.isActive || !vatAccount.isActive) {
        throw new Error(
          "GL_ACCOUNT_MISSING: Required SOCPA General Ledger accounts (1200 Accounts Receivable, 4010 Revenue, 2050 VAT Output) are missing or inactive. Cannot finalize invoice issuance without GL posting."
        );
      }

      // Enforce unique accounting posting reference (referenceType='INVOICE', referenceId=inv.id)
      let jv = await tx.journalEntry.findUnique({
        where: {
          referenceType_referenceId: {
            referenceType: "INVOICE",
            referenceId: inv.id,
          },
        },
        include: { lines: true },
      });

      if (!jv) {
        const isCreditNote = inv.invoiceTypeCode === "381";
        const isDebitNote = inv.invoiceTypeCode === "383";
        const linkedRequest =
          !isCreditNote && !isDebitNote && inv.requestId
            ? await tx.invoiceRequest.findUnique({
                where: { id: inv.requestId },
                include: { project: { select: { contractId: true } } },
              })
            : null;
        const reqType = String(linkedRequest?.requestType || "").toUpperCase();
        const isFidicType = [
          "ADVANCE_PAYMENT",
          "RETENTION_RELEASE",
          "PROGRESS",
          "PROGRESS_BILLING",
          "MILESTONE_COMPLETION",
        ].includes(reqType);
        const hasFidicDeductions =
          Number(linkedRequest?.retentionDeducted || 0) > 0 ||
          Number(linkedRequest?.advanceDeducted || 0) > 0;
        const useFidicGl =
          Boolean(linkedRequest) &&
          (reqType === "ADVANCE_PAYMENT" ||
            reqType === "RETENTION_RELEASE" ||
            (isFidicType && hasFidicDeductions) ||
            hasFidicDeductions);

        if (useFidicGl && linkedRequest) {
          const actorLabel =
            typeof user === "string"
              ? user
              : user?.email || user?.name || role || "Finance Manager";
          jv = (await AccountingAutomationService.postInvoiceClearedAndIssued({
            invoiceId: inv.id,
            performedByRole: actorLabel,
            txClient: tx,
            entryDate: postingDate,
            baseAmount: acceptedArtifacts.baseAmount,
            vatAmount: acceptedArtifacts.vatAmount,
            grossAmount: acceptedArtifacts.grossAmount,
          })) as any;
        } else {
        const jvPrefix = isCreditNote ? "JV-CN" : isDebitNote ? "JV-DN" : "JV-INV";
        const jvCode = await AccountingAutomationService.generateJvCode(jvPrefix, tx);
        const jvLines = isCreditNote
          ? [
              ...(acceptedArtifacts.baseAmount > 0
                ? [{ accountId: revAccount.id, debit: acceptedArtifacts.baseAmount, credit: 0, description: `Debit Revenue reversal for Credit Note ${inv.code}` }]
                : []),
              ...(acceptedArtifacts.vatAmount > 0
                ? [{ accountId: vatAccount.id, debit: acceptedArtifacts.vatAmount, credit: 0, description: `Debit VAT Output reversal for Credit Note ${inv.code}` }]
                : []),
              { accountId: arAccount.id, debit: 0, credit: acceptedArtifacts.grossAmount, description: `Credit Accounts Receivable reduction for Credit Note ${inv.code}` },
            ]
          : [
              { accountId: arAccount.id, debit: acceptedArtifacts.grossAmount, credit: 0, description: `Debit Accounts Receivable (Gross Inc. VAT) for ${isDebitNote ? "Debit Note" : "Invoice"} ${inv.code}` },
              ...(acceptedArtifacts.baseAmount > 0
                ? [{ accountId: revAccount.id, debit: 0, credit: acceptedArtifacts.baseAmount, description: `Credit Contracting Revenue (Net Ex-VAT) for ${isDebitNote ? "Debit Note" : "Invoice"} ${inv.code}` }]
                : []),
              ...(acceptedArtifacts.vatAmount > 0
                ? [{ accountId: vatAccount.id, debit: 0, credit: acceptedArtifacts.vatAmount, description: `Credit VAT Output Tax Payable to ZATCA for ${isDebitNote ? "Debit Note" : "Invoice"} ${inv.code}` }]
                : []),
            ];

        jv = await postJournalEntry(tx, {
          code: jvCode,
          entryDate: postingDate,
          description: isCreditNote
            ? `ZATCA Credit Note (381) revenue & VAT reversal for ${inv.code}`
            : isDebitNote
              ? `ZATCA Debit Note (383) AR & VAT adjustment for ${inv.code}`
              : `Automated revenue recognition & VAT accrual for Invoice ${inv.code}`,
          referenceType: "INVOICE",
          referenceId: inv.id,
          lines: jvLines,
          actor: user || role || "Finance Manager",
        });
        }
      }

      const updatedInv = await tx.financeInvoice.update({
        where: { id: inv.id },
        data: {
          isIssued: true,
          issuanceStatus: "ISSUED",
          issuanceClaimToken: null,
          status: inv.status === "DRAFT" ? "UNPAID" : inv.status,
          vatAmount: acceptedArtifacts.vatAmount,
          grossAmount: acceptedArtifacts.grossAmount,
          zatcaUuid: acceptedArtifacts.uuid,
          zatcaInvoiceHash: acceptedArtifacts.invoiceHash,
          zatcaPreviousInvoiceHash: acceptedArtifacts.previousInvoiceHash,
          zatcaQrCode: acceptedArtifacts.qrCode,
          zatcaClearanceStatus: acceptedArtifacts.status,
          zatcaComplianceStatus: acceptedArtifacts.complianceStatus,
          zatcaSignedXml: acceptedArtifacts.clearedInvoiceXml,
          zatcaSubmittedAt: new Date(acceptedArtifacts.clearedAt || Date.now()),
          zatcaXmlUrl: `/api/finance/invoices/${inv.id}/ubl-xml`,
        },
        include: {
          client: true,
          lines: { orderBy: { lineNumber: "asc" } },
        },
      });

      await logAudit(
        isRecovery ? "RECOVER_ISSUANCE" : "UPDATE",
        "FinanceInvoice",
        inv.id,
        `${isRecovery ? "Recovered and finalized" : "Issued"} Customer Invoice ${inv.code} (Net SAR ${acceptedArtifacts.baseAmount.toFixed(2)}, VAT SAR ${acceptedArtifacts.vatAmount.toFixed(2)}, Gross SAR ${acceptedArtifacts.grossAmount.toFixed(2)}). ZATCA Status: ${updatedInv.zatcaClearanceStatus} [UUID: ${acceptedArtifacts.uuid}].`,
        user || role,
        tx
      );

      return { issuedInvoice: updatedInv, journalEntry: jv };
    });

    if('alreadyIssued' in finalized) return { httpStatus: alreadyIssuedStatusCode, ok: false, errorBody: { error: 'Invoice has already been issued. Issued tax invoices are immutable.', code: 'INVOICE_ALREADY_ISSUED' } };
    const { issuedInvoice, journalEntry } = finalized;
    return {
      httpStatus: 200,
      ok: true,
      invoice: issuedInvoice,
      journalEntry,
      uuid: acceptedArtifacts.uuid,
      invoiceHash: acceptedArtifacts.invoiceHash,
      previousInvoiceHash: acceptedArtifacts.previousInvoiceHash,
      qrCode: acceptedArtifacts.qrCode,
      ublXml: acceptedArtifacts.clearedInvoiceXml,
      clearanceStatus: acceptedArtifacts.status,
      simulationMode: acceptedArtifacts.simulationMode,
      complianceStatus: acceptedArtifacts.complianceStatus,
      warnings: acceptedArtifacts.warningMessages || [],
      recoveredFromAcceptedSubmission: isRecovery,
    };
  };

  // 2. Recovery Path: If gateway already accepted the submission in an earlier attempt
  //    (issuanceStatus === 'SUBMITTED_ACCEPTED' and artifacts are stored), complete finalization
  //    without re-calling the external gateway or regenerating UUID/XML/hash.
  if (
    inv.issuanceStatus === "SUBMITTED_ACCEPTED" &&
    inv.zatcaUuid &&
    inv.zatcaInvoiceHash &&
    inv.zatcaQrCode &&
    inv.zatcaSignedXml
  ) {
    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);
    const baseAmt = roundHalala(inv.amount);
    const vatAmt = inv.vatAmount !== null && inv.vatAmount !== undefined ? roundHalala(inv.vatAmount) : roundHalala(baseAmt * vatRate);
    const grossAmt = inv.grossAmount !== null && inv.grossAmount !== undefined ? roundHalala(inv.grossAmount) : roundHalala(baseAmt + vatAmt);

    let parsedGateway: any = {};
    try {
      if (inv.zatcaGatewayResponse) parsedGateway = JSON.parse(inv.zatcaGatewayResponse);
    } catch {
      // ignore parse error
    }

    return await finalizeAcceptedSubmission(
      {
        uuid: inv.zatcaUuid,
        invoiceHash: inv.zatcaInvoiceHash,
        previousInvoiceHash: inv.zatcaPreviousInvoiceHash || "",
        qrCode: inv.zatcaQrCode,
        status: inv.zatcaClearanceStatus || "CLEARED",
        complianceStatus: inv.zatcaComplianceStatus || "SIMULATED_SANDBOX",
        simulationMode: parsedGateway.simulationMode ?? true,
        clearedInvoiceXml: inv.zatcaSignedXml,
        clearedAt: inv.zatcaSubmittedAt ? inv.zatcaSubmittedAt.toISOString() : new Date().toISOString(),
        warningMessages: parsedGateway.warningMessages || [],
        baseAmount: baseAmt,
        vatAmount: vatAmt,
        grossAmount: grossAmt,
      },
      true
    );
  }

  // 3. Atomic Database Claim: Only one concurrent request can transition DRAFT/REJECTED/FAILED_RETRYABLE -> CLAIMED
  try {
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date());
  } catch (e: any) {
    if (e?.statusCode === 423 || e?.httpStatus === 423) {
      return {
        httpStatus: 423,
        ok: false,
        errorBody: { error: e.message, code: e.code || "ACCOUNTING_PERIOD_LOCKED" },
      };
    }
    throw e;
  }

  const claimToken = crypto.randomUUID();
  const staleClaimCutoff = new Date(Date.now() - 60_000);

  const claimUpdate = await withSerializableTransaction(async (tx) => {
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);
    return await tx.financeInvoice.updateMany({
      where: {
        id: inv.id,
        isIssued: false,
        OR: [
          { issuanceStatus: { in: ["DRAFT", "REJECTED", "FAILED_RETRYABLE"] } },
          { issuanceStatus: "CLAIMED", issuanceClaimedAt: { lt: staleClaimCutoff } },
        ],
      },
      data: {
        issuanceStatus: "CLAIMED",
        issuanceClaimToken: claimToken,
        issuanceClaimedAt: new Date(),
      },
    });
  });

  if (claimUpdate.count === 0) {
    const latest = await prisma.financeInvoice.findUnique({ where: { id: inv.id } });
    if (latest?.isIssued || latest?.issuanceStatus === "ISSUED") {
      return {
        httpStatus: alreadyIssuedStatusCode,
        ok: false,
        errorBody: {
          error: "Invoice has already been issued and cleared/reported. Issued tax invoices are immutable.",
          code: "INVOICE_ALREADY_ISSUED",
        },
      };
    }
    return {
      httpStatus: 409,
      ok: false,
      errorBody: {
        error: "Invoice issuance is currently in progress by another concurrent request.",
        code: "INVOICE_ISSUANCE_IN_PROGRESS",
      },
    };
  }

  // 4. Prepare authoritative line items and party registration/address data
  const settings = await getSystemSettings();
  const vatRate = Number(settings.vatRate ?? 0.15);

  let storedLines = inv.lines || [];
  if (storedLines.length === 0) {
    // Backfill authoritative single line if invoice was created via direct Prisma call without lines
    const baseAmt = roundHalala(inv.amount);
    const lineVat = roundHalala(baseAmt * vatRate);
    const lineGross = roundHalala(baseAmt + lineVat);
    const defaultDesc =
      inv.request?.description ||
      (inv.request?.project?.title
        ? `Contracting Services - ${inv.request.project.title}`
        : `Invoice ${inv.code} Contracting Services`);

    const createdLine = await prisma.financeInvoiceLine.create({
      data: {
        invoiceId: inv.id,
        lineNumber: 1,
        name: defaultDesc,
        description: defaultDesc,
        quantity: 1,
        unitCode: "PCE",
        unitPrice: baseAmt,
        vatRate,
        lineExtensionAmount: baseAmt,
        taxAmount: lineVat,
        roundingAmount: lineGross,
      },
    });
    storedLines = [createdLine];
  }

  const ublLines: UblInvoiceLineInput[] = storedLines.map((l, idx) => ({
    id: String(l.lineNumber || idx + 1),
    name: l.description || l.name,
    quantity: roundHalala(l.quantity),
    unitCode: l.unitCode || "PCE",
    unitPrice: roundHalala(l.unitPrice),
    taxCategoryCode: l.taxCategoryCode || "S",
    vatRate: Number(l.vatRate ?? vatRate),
    taxExemptionReasonCode: l.taxExemptionReasonCode || null,
    taxExemptionReason: l.taxExemptionReason || null,
    lineExtensionAmount: roundHalala(l.lineExtensionAmount),
    taxAmount: roundHalala(l.taxAmount),
    roundingAmount: roundHalala(l.roundingAmount),
  }));

  const computedNet = roundHalala(
    ublLines.reduce((sum, l) => roundHalala(sum + roundHalala(l.lineExtensionAmount ?? roundHalala(l.quantity * l.unitPrice))), 0)
  );
  const computedVat = roundHalala(
    ublLines.reduce((sum, l) => {
      const ext = roundHalala(l.lineExtensionAmount ?? roundHalala(l.quantity * l.unitPrice));
      const rate = l.taxCategoryCode && l.taxCategoryCode !== "S" ? 0 : (l.vatRate ?? vatRate);
      return roundHalala(sum + roundHalala(ext * rate));
    }, 0)
  );
  const baseAmount = roundHalala(inv.amount);
  const vatAmount = computedVat;
  const grossAmount = roundHalala(baseAmount + vatAmount);

  // Enforce accounting period lock BEFORE calling external ZATCA gateway so locked periods never submit to Fatoora
  try {
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date());
  } catch (periodErr: any) {
    await prisma.financeInvoice.updateMany({
      where: { id: inv.id, issuanceClaimToken: claimToken },
      data: { issuanceStatus: "DRAFT", issuanceClaimToken: null },
    });
    if (periodErr?.httpStatus !== 423 && periodErr?.statusCode !== 423) throw periodErr;
    return {
      ok: false,
      httpStatus: 423,
      errorBody: { error: periodErr?.message || "Accounting period is locked.", code: periodErr?.code || "ACCOUNTING_PERIOD_LOCKED" },
    };
  }

  const origInv = inv.originalInvoiceId ? await prisma.financeInvoice.findUnique({ where: { id: inv.originalInvoiceId }, select: { code: true } }) : null;
  // UUID, counter, timestamp and previous hash are reserved by the shared fiscal outbox.
  let icv: number;
  const isSimplifiedB2C = inv.invoiceSubtype === "0200000";
  const invoiceTypeCode = (["388", "381", "383"].includes(inv.invoiceTypeCode || "") ? inv.invoiceTypeCode : "388") as "388" | "381" | "383";
  const invoiceSubtype = (isSimplifiedB2C ? "0200000" : "0100000") as "0100000" | "0200000";

  // 5. Submit to ZATCA Provider: B2B (0100000) -> Clearance API; B2C (0200000) -> Reporting API
  let clearanceResult;
  try {
    const providerPayload = {
      id: inv.id,
      code: inv.code,
      invoiceTypeCode,
      invoiceSubtype,
      billingReferenceId: origInv?.code,
      adjustmentReason: inv.adjustmentReason || undefined,
      clientId: inv.clientId,
      amount: baseAmount,
      vatAmount,
      issueDate: new Date(),
      sellerName: settings.companyName,
      vatRegistrationNumber: settings.vatRegistrationNumber || settings.vatNumber,
      sellerCrNumber: settings.crNumber,
      sellerStreet: settings.street || settings.address,
      sellerBuildingNumber: settings.buildingNumber,
      sellerCity: settings.city,
      sellerPostalZone: settings.postalZone || settings.postalCode,
      clientName: inv.client?.name || "",
      clientVatNumber: inv.client?.vatNumber || "",
      clientStreet: inv.client?.street || "",
      clientBuildingNumber: inv.client?.buildingNumber || "",
      clientCity: inv.client?.city || "",
      clientPostalZone: inv.client?.postalZone || "",
      lines: ublLines,
      strictValidation: !isSimplifiedB2C,
    };

    clearanceResult = await submitFiscalDocument(providerPayload, isSimplifiedB2C);
    icv = (await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: clearanceResult.uuid } })).counter ?? 0;
  } catch (zatcaErr: any) {
    await prisma.financeInvoice.update({
      where: { id: inv.id },
      data: {
        isIssued: false,
        status: "DRAFT",
        issuanceStatus: ["FISCAL_OUTCOME_UNCERTAIN", "FISCAL_ARTIFACT_MISMATCH"].includes(zatcaErr.code) ? "RECOVERY_REQUIRED" : "FAILED_RETRYABLE",
        issuanceClaimToken: null,
        zatcaSubmittedAt: new Date(),
      },
    });
    await logAudit(
      "ZATCA_SUBMISSION_FAILED",
      "FinanceInvoice",
      inv.id,
      `ZATCA clearance provider failed for Invoice ${inv.code}: ${zatcaErr.message}. State set to FAILED_RETRYABLE.`,
      user || role
    );
    const status = zatcaErr?.httpStatus;
    if (!Number.isInteger(status) || status < 400 || status >= 500 || /^P\d{4}$/.test(zatcaErr?.code)) {
      return { ok: false, httpStatus: 500, [submissionFailure]: zatcaErr };
    }
    return {
      httpStatus: status,
      ok: false,
      errorBody: {
        error: submissionMessage,
        code: zatcaErr.code || "ZATCA_PROVIDER_FAILURE",
      },
    };
  }

  if (clearanceResult.status === "REJECTED") {
    const rejectedInv = await prisma.financeInvoice.update({
      where: { id: inv.id },
      data: {
        isIssued: false,
        status: "DRAFT",
        issuanceStatus: "REJECTED",
        issuanceClaimToken: null,
        zatcaUuid: clearanceResult.uuid,
        zatcaInvoiceHash: clearanceResult.invoiceHash || null,
        zatcaPreviousInvoiceHash: clearanceResult.previousInvoiceHash,
        zatcaClearanceStatus: "REJECTED",
        zatcaComplianceStatus: "REJECTED",
        zatcaGatewayResponse: JSON.stringify(clearanceResult),
        zatcaSubmittedAt: new Date(),
      },
    });
    await logAudit(
      "ZATCA_CLEARANCE_REJECTED",
      "FinanceInvoice",
      inv.id,
      `ZATCA rejected Invoice ${inv.code}: ${clearanceResult.rejectionReason || "Validation error"}. Issuance halted.`,
      user || role
    );
    return {
      httpStatus: 422,
      ok: false,
      errorBody: {
        success: false,
        error: clearanceResult.rejectionReason || "ZATCA clearance rejected. Invoice cannot be issued.",
        code: "ZATCA_CLEARANCE_REJECTED",
        clearanceStatus: "REJECTED",
        errors: clearanceResult.errors || clearanceResult.errorMessages || [],
        errorMessages: clearanceResult.errorMessages || [],
        warnings: clearanceResult.warningMessages || [],
        invoice: maskEntity(rejectedInv, role),
      },
    };
  }

  // 6. Immediately persist SUBMITTED_ACCEPTED and all accepted gateway artifacts BEFORE GL finalization
  //    so that if local GL posting or finalization fails, retry will recover without re-submitting to ZATCA.
  const acceptedXml = clearanceResult.clearedInvoiceXml || "";
  await withSerializableTransaction(async (tx) => {
    await tx.financeInvoice.update({
      where: { id: inv.id },
      data: {
        issuanceStatus: "SUBMITTED_ACCEPTED",
        icv,
        vatAmount,
        grossAmount,
        zatcaUuid: clearanceResult.uuid,
        zatcaInvoiceHash: clearanceResult.invoiceHash,
        zatcaPreviousInvoiceHash: clearanceResult.previousInvoiceHash,
        zatcaQrCode: clearanceResult.qrCode,
        zatcaClearanceStatus: clearanceResult.status,
        zatcaComplianceStatus: clearanceResult.complianceStatus,
        zatcaSignedXml: acceptedXml,
        zatcaGatewayResponse: JSON.stringify(clearanceResult),
        zatcaSubmittedAt: new Date(clearanceResult.clearedAt || Date.now()),
        zatcaXmlUrl: `/api/finance/invoices/${inv.id}/ubl-xml`,
      },
    });
  });

  // 7. Run Finalization Transaction (GL posting + marking ISSUED + mandatory audit)
  return await finalizeAcceptedSubmission(
    {
      uuid: clearanceResult.uuid,
      invoiceHash: clearanceResult.invoiceHash,
      previousInvoiceHash: clearanceResult.previousInvoiceHash,
      qrCode: clearanceResult.qrCode,
      status: clearanceResult.status,
      complianceStatus: clearanceResult.complianceStatus,
      simulationMode: clearanceResult.simulationMode,
      clearedInvoiceXml: acceptedXml,
      clearedAt: clearanceResult.clearedAt || new Date().toISOString(),
      warningMessages: clearanceResult.warningMessages || [],
      baseAmount: computedNet > 0 ? baseAmount : baseAmount,
      vatAmount,
      grossAmount,
    },
    false
  );
}

function parseOptionalPagination(query: any): {
  paginated: boolean;
  page: number;
  pageSize: number;
  skip: number;
} {
  const hasPage = query?.page !== undefined && String(query.page).trim() !== "";
  const isPaginatedFlag = String(query?.paginated || "").toLowerCase() === "true";
  if (!hasPage && !isPaginatedFlag) {
    return { paginated: false, page: 1, pageSize: 50, skip: 0 };
  }
  const rawPage = Number(query?.page ?? 1);
  const rawPageSize = Number(query?.pageSize ?? query?.limit ?? 50);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const pageSize = Number.isInteger(rawPageSize) && rawPageSize >= 1 ? Math.min(rawPageSize, 100) : 50;
  return { paginated: true, page, pageSize, skip: (page - 1) * pageSize };
}

router.get("/export", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") || shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied. Financial clearance required to export finance records." });
    }

    const dateRange = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (dateRange.error) {
      return res.status(400).json({ error: dateRange.error });
    }
    const dateFilter: any = {};
    if (dateRange.startDate) {
      dateFilter.gte = dateRange.startDate;
    }
    if (dateRange.endDate) {
      dateFilter.lte = dateRange.endDate;
    }

    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);
    const pagination = parsePagination(req, { defaultLimit: 500, maxLimit: 5000 });
    const exportWhere: any = {
      isIssued: true,
      status: { not: "CANCELLED" },
      ...(Object.keys(dateFilter).length > 0
        ? {
            OR: [
              { zatcaSubmittedAt: dateFilter },
              { zatcaSubmittedAt: null, createdAt: dateFilter },
            ],
          }
        : {}),
    };

    const [rawInvoices, total] = await Promise.all([
      prisma.financeInvoice.findMany({
        where: exportWhere,
        include: {
          client: true,
          payments: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.financeInvoice.count({ where: exportWhere }),
    ]);
    const { items: invoices } = applyPaginationHeaders(res, rawInvoices, pagination.limit, total);

    const headers = ["Date", "Invoice Number", "Customer", "Net Amount", "VAT", "Gross Total", "Status", "Total Paid"];
    const csvRows = [];
    csvRows.push(headers.join(","));

    for (const inv of invoices) {
      const sign = String(inv.invoiceTypeCode || "388") === "381" ? -1 : 1;
      const effectiveDate = inv.zatcaSubmittedAt || inv.createdAt;
      const date = effectiveDate.toISOString().split("T")[0];
      const invNumber = inv.code;
      const customer = `"${(inv.client?.name || "").replace(/"/g, '""')}"`;
      const rawNet = Number(inv.amount || 0);
      const rawVat = inv.vatAmount !== null && inv.vatAmount !== undefined ? Number(inv.vatAmount) : roundHalala(rawNet * vatRate);
      const rawGross = inv.grossAmount !== null && inv.grossAmount !== undefined ? Number(inv.grossAmount) : roundHalala(rawNet + rawVat);
      const netAmt = roundHalala(sign * rawNet);
      const vatAmt = roundHalala(sign * rawVat);
      const grossAmt = roundHalala(sign * rawGross);
      const status = inv.status;
      const totalPaid = roundHalala(inv.payments.reduce((sum, p) => sum + p.amount, 0)).toFixed(2);

      csvRows.push([date, invNumber, customer, netAmt.toFixed(2), vatAmt.toFixed(2), grossAmt.toFixed(2), status, totalPaid].join(","));
    }

    const csvData = csvRows.join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="finance_export_${new Date().toISOString().split("T")[0]}.csv"`);
    return res.send(csvData);
  } catch (e: any) {
    console.error(e);
    return sendServerError(res, req, e, "Request failed");
  }
});

router.get("/invoices", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const include = {
      client: true,
      request: true,
      payments: {
        include: { bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } } },
      },
      lines: { orderBy: { lineNumber: "asc" as const } },
    };

    const { paginated, page, pageSize, skip } = parseOptionalPagination(req.query);
    if (paginated) {
      const [total, items] = await Promise.all([
        prisma.financeInvoice.count(),
        prisma.financeInvoice.findMany({
          include,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take: pageSize,
        }),
      ]);
      return res.json({ items: maskEntity(items, role), total, page, pageSize });
    }

    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawItems, total] = await Promise.all([
      prisma.financeInvoice.findMany({
        include,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.financeInvoice.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch invoices");
  }
});

// Wave C3: Live AR & AP Aging Analytics + Treasury Bank vs GL Cash Position
router.get("/aging", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view AR/AP aging." });
    }
    const now = new Date();
    const maskFin = shouldMask(role, "finance_totals");

    const dateRange = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (dateRange.error) {
      return res.status(400).json({ error: dateRange.error });
    }
    const createdAtFilter: any = {};
    if (dateRange.startDate) createdAtFilter.gte = dateRange.startDate;
    if (dateRange.endDate) createdAtFilter.lte = dateRange.endDate;

    const [invoices, vendorBills, bankAccounts, cashAcc] = await Promise.all([
      prisma.financeInvoice.findMany({
        where: {
          status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] },
          invoiceTypeCode: { not: "381" },
          ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
        },
        include: { client: true, payments: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 5000,
      }),
      prisma.vendorBill.findMany({
        where: {
          status: "APPROVED",
          ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
        },
        include: { po: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 5000,
      }),
      prisma.bankAccount.findMany({ where: { isActive: true }, orderBy: [{ code: "asc" }, { id: "asc" }], take: 500 }),
      prisma.account.findUnique({ where: { code: "1010" } }),
    ]);

    const issuedAdjustments = invoices.length > 0
      ? await prisma.financeInvoice.findMany({
          where: {
            originalInvoiceId: { in: invoices.map((i) => i.id) },
            isIssued: true,
            status: { not: "CANCELLED" },
          },
          select: { originalInvoiceId: true, invoiceTypeCode: true, amount: true, vatAmount: true, grossAmount: true },
          take: 10000,
        })
      : [];

    const arBuckets = { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, days90Plus: 0, totalOutstanding: 0 };
    const arByClientMap = new Map<string, { clientId: string; clientName: string; invoiceCount: number; outstanding: number; oldestDays: number }>();

    for (const inv of invoices) {
      const baseGross = roundHalala(Number(inv.grossAmount ?? (Number(inv.amount || 0) + Number(inv.vatAmount || 0))));
      const invAdjs = issuedAdjustments.filter((n) => n.originalInvoiceId === inv.id);
      const creditedGross = roundHalala(invAdjs.filter((n) => n.invoiceTypeCode === "381").reduce((s, n) => s + roundHalala(Number(n.grossAmount ?? (Number(n.amount || 0) + Number(n.vatAmount || 0)))), 0));
      const debitedGross = roundHalala(invAdjs.filter((n) => n.invoiceTypeCode === "383").reduce((s, n) => s + roundHalala(Number(n.grossAmount ?? (Number(n.amount || 0) + Number(n.vatAmount || 0)))), 0));
      const gross = roundHalala(Math.max(0, baseGross - creditedGross + debitedGross));
      const paid = roundHalala((inv.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0));
      const due = roundHalala(Math.max(0, gross - paid));
      if (due <= 0.01) continue;

      const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(inv.createdAt).getTime()) / 86400000));
      arBuckets.totalOutstanding = roundHalala(arBuckets.totalOutstanding + due);
      if (ageDays <= 0) arBuckets.current = roundHalala(arBuckets.current + due);
      else if (ageDays <= 30) arBuckets.days1to30 = roundHalala(arBuckets.days1to30 + due);
      else if (ageDays <= 60) arBuckets.days31to60 = roundHalala(arBuckets.days31to60 + due);
      else if (ageDays <= 90) arBuckets.days61to90 = roundHalala(arBuckets.days61to90 + due);
      else arBuckets.days90Plus = roundHalala(arBuckets.days90Plus + due);

      const cKey = inv.clientId;
      const existing = arByClientMap.get(cKey) || {
        clientId: inv.clientId,
        clientName: inv.client?.name || "Client",
        invoiceCount: 0,
        outstanding: 0,
        oldestDays: 0,
      };
      existing.invoiceCount += 1;
      existing.outstanding = roundHalala(existing.outstanding + due);
      existing.oldestDays = Math.max(existing.oldestDays, ageDays);
      arByClientMap.set(cKey, existing);
    }

    const apBuckets = { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, days90Plus: 0, totalPayable: 0 };
    const apBySupplierMap = new Map<string, { supplierName: string; billCount: number; payable: number; oldestDays: number }>();

    for (const vb of vendorBills) {
      const amt = roundHalala(Number(vb.totalAmount || 0));
      if (amt <= 0.01) continue;
      const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(vb.createdAt).getTime()) / 86400000));
      apBuckets.totalPayable = roundHalala(apBuckets.totalPayable + amt);
      if (ageDays <= 0) apBuckets.current = roundHalala(apBuckets.current + amt);
      else if (ageDays <= 30) apBuckets.days1to30 = roundHalala(apBuckets.days1to30 + amt);
      else if (ageDays <= 60) apBuckets.days31to60 = roundHalala(apBuckets.days31to60 + amt);
      else if (ageDays <= 90) apBuckets.days61to90 = roundHalala(apBuckets.days61to90 + amt);
      else apBuckets.days90Plus = roundHalala(apBuckets.days90Plus + amt);

      const sKey = vb.supplierName || "Vendor";
      const existing = apBySupplierMap.get(sKey) || {
        supplierName: sKey,
        billCount: 0,
        payable: 0,
        oldestDays: 0,
      };
      existing.billCount += 1;
      existing.payable = roundHalala(existing.payable + amt);
      existing.oldestDays = Math.max(existing.oldestDays, ageDays);
      apBySupplierMap.set(sKey, existing);
    }

    const treasuryBanksTotal = roundHalala(bankAccounts.reduce((s, b) => s + Number(b.currentBalance || 0), 0));
    const glCashBalance = roundHalala(Number(cashAcc?.balance || 0));

    res.json({
      ar: {
        buckets: maskFin ? "Restricted" : arBuckets,
        byClient: Array.from(arByClientMap.values())
          .sort((a, b) => b.outstanding - a.outstanding)
          .map((r) => ({ ...r, outstanding: maskFin ? "Restricted" : r.outstanding })),
      },
      ap: {
        buckets: maskFin ? "Restricted" : apBuckets,
        bySupplier: Array.from(apBySupplierMap.values())
          .sort((a, b) => b.payable - a.payable)
          .map((r) => ({ ...r, payable: maskFin ? "Restricted" : r.payable })),
      },
      cashPosition: {
        treasuryBanksTotal: maskFin ? "Restricted" : treasuryBanksTotal,
        glCashBalance: maskFin ? "Restricted" : glCashBalance,
        bankCount: bankAccounts.length,
      },
    });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to compute AR/AP aging");
  }
});

router.post("/invoices", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { clientId, amount, requestId, invoiceReadyRecordId, lines: rawLines } = req.body;
    if (!clientId) {
      return res.status(400).json({ error: "Client is required" });
    }

    // Workstream 2: Require an approved billing source (requestId or invoiceReadyRecordId) with matching client and amount
    if (!requestId && !invoiceReadyRecordId) {
      return res.status(400).json({
        error: "An approved billing source (requestId or invoiceReadyRecordId) is required before creating a customer invoice.",
        code: "BILLING_SOURCE_REQUIRED",
      });
    }

    let approvedSourceClientId: string | null = null;
    let approvedSourceAmount: number | null = null;
    let resolvedRequestId: string | null = requestId || null;
    let resolvedIrrId: string | null = invoiceReadyRecordId || null;

    if (requestId) {
      const invReq = await prisma.invoiceRequest.findUnique({
        where: { id: requestId },
        include: { project: { include: { contract: true } } },
      });
      if (!invReq) {
        return res.status(404).json({ error: "Source billing request not found", code: "BILLING_SOURCE_NOT_FOUND" });
      }
      if (invReq.status !== "APPROVED") {
        return res.status(400).json({
          error: `Source billing request must be APPROVED before invoicing (current status: ${invReq.status}).`,
          code: "BILLING_SOURCE_NOT_APPROVED",
        });
      }
      const dupReqInv = await prisma.financeInvoice.findFirst({
        where: { requestId, status: { not: "CANCELLED" } },
      });
      if (dupReqInv) {
        return res.status(400).json({
          error: "An active invoice already exists for this billing request.",
          code: "DUPLICATE_BILLING_SOURCE_INVOICE",
        });
      }
      // Cross-check paired InvoiceReadyRecord created when this InvoiceRequest was approved
      const pairedIrr = await prisma.invoiceReadyRecord.findFirst({
        where: { source_key: requestId },
      });
      if (pairedIrr) {
        if (pairedIrr.status === "INVOICED") {
          return res.status(400).json({
            error: "The paired invoice-ready record for this billing request has already been invoiced.",
            code: "DUPLICATE_BILLING_SOURCE_INVOICE",
          });
        }
        const dupPairedInv = await prisma.financeInvoice.findFirst({
          where: { invoiceReadyRecordId: pairedIrr.id, status: { not: "CANCELLED" } },
        });
        if (dupPairedInv) {
          return res.status(400).json({
            error: "An active invoice already exists for this billing request's invoice-ready record.",
            code: "DUPLICATE_BILLING_SOURCE_INVOICE",
          });
        }
        if (!resolvedIrrId) {
          resolvedIrrId = pairedIrr.id;
        }
      }
      approvedSourceClientId = invReq.project?.clientId || invReq.project?.contract?.clientId || null;
      approvedSourceAmount = roundHalala(Number(invReq.amount || 0));
    }

    if (invoiceReadyRecordId) {
      const irr = await prisma.invoiceReadyRecord.findUnique({
        where: { id: invoiceReadyRecordId },
        include: { Project: { include: { contract: true } }, client: true },
      });
      if (!irr) {
        return res.status(404).json({ error: "Invoice-ready record not found", code: "BILLING_SOURCE_NOT_FOUND" });
      }
      if (!["PENDING", "READY"].includes(irr.status)) {
        return res.status(400).json({
          error: `Invoice-ready record is not eligible for invoicing (current status: ${irr.status}).`,
          code: "BILLING_SOURCE_NOT_APPROVED",
        });
      }
      const dupIrrInv = await prisma.financeInvoice.findFirst({
        where: { invoiceReadyRecordId, status: { not: "CANCELLED" } },
      });
      if (dupIrrInv) {
        return res.status(400).json({
          error: "An active invoice already exists for this invoice-ready record.",
          code: "DUPLICATE_BILLING_SOURCE_INVOICE",
        });
      }
      // Cross-check paired InvoiceRequest if source_key points to one
      if (irr.source_key && !resolvedRequestId) {
        const pairedReq = await prisma.invoiceRequest.findUnique({
          where: { id: irr.source_key },
        });
        if (pairedReq) {
          if (pairedReq.status === "INVOICED") {
            return res.status(400).json({
              error: "The source billing request for this invoice-ready record has already been invoiced.",
              code: "DUPLICATE_BILLING_SOURCE_INVOICE",
            });
          }
          const dupPairedReqInv = await prisma.financeInvoice.findFirst({
            where: { requestId: pairedReq.id, status: { not: "CANCELLED" } },
          });
          if (dupPairedReqInv) {
            return res.status(400).json({
              error: "An active invoice already exists for the source billing request.",
              code: "DUPLICATE_BILLING_SOURCE_INVOICE",
            });
          }
          resolvedRequestId = pairedReq.id;
        }
      }
      const irrClient =
        irr.clientId ||
        irr.client_id ||
        (irr.Project as any)?.clientId ||
        (irr.Project as any)?.contract?.clientId ||
        null;
      const irrAmt = roundHalala(
        Number(irr.amount || irr.billing_amount || irr.total_billable_amount || irr.total_billing || 0)
      );
      if (approvedSourceClientId && irrClient && approvedSourceClientId !== irrClient) {
        return res.status(400).json({
          error: "Client mismatch between requestId and invoiceReadyRecordId.",
          code: "BILLING_SOURCE_CLIENT_MISMATCH",
        });
      }
      approvedSourceClientId = irrClient || approvedSourceClientId;
      approvedSourceAmount = irrAmt > 0 ? irrAmt : approvedSourceAmount;
    }

    if (approvedSourceClientId && approvedSourceClientId !== clientId) {
      return res.status(400).json({
        error: `Invoice clientId (${clientId}) does not match the approved billing source client (${approvedSourceClientId}).`,
        code: "BILLING_SOURCE_CLIENT_MISMATCH",
      });
    }

    const settings = await getSystemSettings();
    const defaultVatRate = Number(settings.vatRate ?? 0.15);

    let normalizedLines: Array<{
      lineNumber: number;
      materialId?: string | null;
      name: string;
      description: string;
      quantity: number;
      unitCode: string;
      unitPrice: number;
      taxCategoryCode: string;
      vatRate: number;
      taxExemptionReasonCode?: string | null;
      taxExemptionReason?: string | null;
      discountAmount: number;
      lineExtensionAmount: number;
      taxAmount: number;
      roundingAmount: number;
    }> = [];

    let parsedAmount = parseFloat(amount);

    if (Array.isArray(rawLines) && rawLines.length > 0) {
      for (let i = 0; i < rawLines.length; i++) {
        const rl = rawLines[i];
        const desc = String(rl.description || rl.name || "").trim();
        const lineName = String(rl.name || rl.description || "").trim();
        const qty = Number(rl.quantity);
        const unitPrice = Number(rl.unitPrice);
        const rawCat = String(rl.taxCategoryCode || "S").trim().toUpperCase();
        const taxCategoryCode = ["S", "Z", "E", "O"].includes(rawCat) ? rawCat : "S";
        const lineVatRate = taxCategoryCode !== "S"
          ? 0
          : (rl.vatRate !== undefined ? Number(rl.vatRate) : defaultVatRate);
        const discountAmt = roundHalala(Math.max(0, Number(rl.discountAmount || 0)));

        if (!desc) {
          return res.status(400).json({ error: `Invoice line #${i + 1} requires a description.` });
        }
        if (isNaN(qty) || qty <= 0) {
          return res.status(400).json({ error: `Invoice line #${i + 1} quantity must be greater than zero.` });
        }
        if (isNaN(unitPrice) || unitPrice < 0) {
          return res.status(400).json({ error: `Invoice line #${i + 1} unitPrice cannot be negative.` });
        }

        const lineExt = roundHalala(Math.max(0, qty * unitPrice - discountAmt));
        const lineTax = roundHalala(lineExt * lineVatRate);
        const lineRounding = roundHalala(lineExt + lineTax);

        normalizedLines.push({
          lineNumber: i + 1,
          materialId: rl.materialId || null,
          name: lineName || desc,
          description: desc,
          quantity: roundHalala(qty),
          unitCode: String(rl.unitCode || "PCE").trim(),
          unitPrice: roundHalala(unitPrice),
          taxCategoryCode,
          vatRate: lineVatRate,
          taxExemptionReasonCode: taxCategoryCode !== "S"
            ? String(rl.taxExemptionReasonCode || (taxCategoryCode === "Z" ? "VATEX-SA-32" : taxCategoryCode === "E" ? "VATEX-SA-29" : "VATEX-SA-OOS")).trim()
            : null,
          taxExemptionReason: taxCategoryCode !== "S"
            ? String(rl.taxExemptionReason || "Statutory KSA VAT Category Exemption").trim()
            : null,
          discountAmount: discountAmt,
          lineExtensionAmount: lineExt,
          taxAmount: lineTax,
          roundingAmount: lineRounding,
        });
      }

      const sumNet = roundHalala(normalizedLines.reduce((s, l) => roundHalala(s + l.lineExtensionAmount), 0));
      if (!isNaN(parsedAmount) && parsedAmount > 0 && Math.abs(roundHalala(parsedAmount) - sumNet) > 0.01) {
        return res.status(400).json({
          error: `Invoice amount (${roundHalala(parsedAmount).toFixed(2)}) does not match sum of line net amounts (${sumNet.toFixed(2)}).`,
          code: "LINE_TOTAL_MISMATCH",
        });
      }
      parsedAmount = sumNet;
    } else {
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        if (approvedSourceAmount && approvedSourceAmount > 0) {
          parsedAmount = approvedSourceAmount;
        }
      }
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ error: "Invoice amount must be greater than zero" });
      }
      parsedAmount = roundHalala(parsedAmount);
      const lineTax = roundHalala(parsedAmount * defaultVatRate);
      const lineRounding = roundHalala(parsedAmount + lineTax);
      const defaultDesc = String(req.body.description || "Contracting Services & Supply");
      normalizedLines = [
        {
          lineNumber: 1,
          materialId: null,
          name: defaultDesc,
          description: defaultDesc,
          quantity: 1,
          unitCode: "PCE",
          unitPrice: parsedAmount,
          taxCategoryCode: "S",
          vatRate: defaultVatRate,
          taxExemptionReasonCode: null,
          taxExemptionReason: null,
          discountAmount: 0,
          lineExtensionAmount: parsedAmount,
          taxAmount: lineTax,
          roundingAmount: lineRounding,
        },
      ];
    }

    if (approvedSourceAmount !== null && approvedSourceAmount > 0 && Math.abs(parsedAmount - approvedSourceAmount) > 0.01) {
      return res.status(400).json({
        error: `Invoice net amount (SAR ${parsedAmount.toFixed(2)}) does not match approved billing source amount (SAR ${approvedSourceAmount.toFixed(2)}).`,
        code: "BILLING_SOURCE_AMOUNT_MISMATCH",
      });
    }

    const totalVat = roundHalala(normalizedLines.reduce((s, l) => roundHalala(s + l.taxAmount), 0));
    const totalGross = roundHalala(parsedAmount + totalVat);

    const year = new Date().getFullYear();
    const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    const code = req.body.code || `INV-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

    const inv = await withSerializableTransaction(async (tx) => {
      // Re-read the live source graph in the same transaction that consumes it.
      // A ready-record alone is not proof that its timesheet or request was approved.
      const rejectSource = (message: string, code = "BILLING_SOURCE_NOT_APPROVED") => {
        const err: any = new Error(message);
        err.httpStatus = 400;
        err.code = code;
        throw err;
      };
      const isPostgres = /^postgres(?:ql)?:\/\//.test(process.env.DATABASE_URL || "");
      if (isPostgres && resolvedIrrId) {
        await tx.$queryRaw`SELECT "id" FROM "InvoiceReadyRecord" WHERE "id" = ${resolvedIrrId} FOR UPDATE`;
      }
      const liveIrr = resolvedIrrId
        ? await tx.invoiceReadyRecord.findUnique({
            where: { id: resolvedIrrId },
            include: { group_timesheet: true, Project: { include: { contract: true } } },
          })
        : null;
      if (resolvedIrrId && !liveIrr) rejectSource("Invoice-ready source no longer exists.");
      if (liveIrr) {
        if (isPostgres && liveIrr.group_timesheet_id) {
          await tx.$queryRaw`SELECT "id" FROM "GroupTimesheet" WHERE "id" = ${liveIrr.group_timesheet_id} FOR UPDATE`;
          liveIrr.group_timesheet = await tx.groupTimesheet.findUnique({ where: { id: liveIrr.group_timesheet_id } });
        }
        if (!["PENDING", "READY"].includes(liveIrr.status)) {
          rejectSource("Invoice-ready source is no longer eligible for invoicing.");
        }
        if (liveIrr.group_timesheet_id &&
            !["APPROVED", "PROCESSED"].includes(liveIrr.group_timesheet?.status)) {
          rejectSource("The source timesheet must be approved before invoicing.");
        }
        const pairedRequest = liveIrr.source_key
          ? await tx.invoiceRequest.findUnique({ where: { id: liveIrr.source_key } })
          : null;
        if (pairedRequest) {
          if (resolvedRequestId && resolvedRequestId !== pairedRequest.id) {
            rejectSource("The billing request does not match the invoice-ready source.");
          }
          resolvedRequestId = pairedRequest.id;
        }
      }
      if (isPostgres && resolvedRequestId) {
        await tx.$queryRaw`SELECT "id" FROM "InvoiceRequest" WHERE "id" = ${resolvedRequestId} FOR UPDATE`;
      }
      const liveRequest = resolvedRequestId
        ? await tx.invoiceRequest.findUnique({
            where: { id: resolvedRequestId },
            include: { project: { include: { contract: true } } },
          })
        : null;
      if (resolvedRequestId && (!liveRequest || liveRequest.status !== "APPROVED")) {
        rejectSource("The source billing request must still be APPROVED before invoicing.");
      }
      const liveSources = [
        ...(liveRequest ? [{
          client: liveRequest.project?.clientId || liveRequest.project?.contract?.clientId,
          amount: Number(liveRequest.amount || 0),
        }] : []),
        ...(liveIrr ? [{
          client: liveIrr.clientId || liveIrr.client_id || liveIrr.Project?.clientId || liveIrr.Project?.contract?.clientId,
          amount: Number(liveIrr.amount || liveIrr.billing_amount || liveIrr.total_billable_amount || liveIrr.total_billing || 0),
        }] : []),
      ];
      for (const source of liveSources) {
        if (source.client && source.client !== clientId) {
          rejectSource("Invoice client does not match its current billing source.", "BILLING_SOURCE_CLIENT_MISMATCH");
        }
        if (source.amount > 0 && Math.abs(roundHalala(source.amount) - parsedAmount) > 0.01) {
          rejectSource("Invoice amount does not match its current billing source.", "BILLING_SOURCE_AMOUNT_MISMATCH");
        }
      }
      // Check the resolved identities, including sources discovered through pairing.
      if (resolvedRequestId) {
        const dupReq = await tx.financeInvoice.findFirst({
          where: { requestId: resolvedRequestId, status: { not: "CANCELLED" } },
        });
        if (dupReq) {
          const err: any = new Error("An active invoice already exists for this billing request.");
          err.httpStatus = 400;
          err.code = "DUPLICATE_BILLING_SOURCE_INVOICE";
          throw err;
        }
      }
      if (resolvedIrrId) {
        const dupIrr = await tx.financeInvoice.findFirst({
          where: { invoiceReadyRecordId: resolvedIrrId, status: { not: "CANCELLED" } },
        });
        if (dupIrr) {
          const err: any = new Error("An active invoice already exists for this invoice-ready record.");
          err.httpStatus = 400;
          err.code = "DUPLICATE_BILLING_SOURCE_INVOICE";
          throw err;
        }
      }

      const invoiceSubtype = req.body.classification === "SIMPLIFIED_B2C" || req.body.invoiceSubtype === "0200000"
        ? "0200000"
        : "0100000";

      const created = await tx.financeInvoice.create({
        data: {
          code,
          clientId,
          requestId: resolvedRequestId,
          invoiceReadyRecordId: resolvedIrrId,
          invoiceTypeCode: "388",
          invoiceSubtype,
          amount: parsedAmount,
          vatAmount: totalVat,
          grossAmount: totalGross,
          status: "DRAFT",
          issuanceStatus: "DRAFT",
          isIssued: false,
          lines: {
            create: normalizedLines,
          },
        },
        include: {
          lines: { orderBy: { lineNumber: "asc" } },
        },
      });

      if (resolvedRequestId) {
        const linkedReq = await tx.invoiceRequest.update({
          where: { id: resolvedRequestId },
          data: { status: "INVOICED" },
        });
        if (linkedReq.milestoneId) {
          await tx.milestone.updateMany({
            where: { id: linkedReq.milestoneId },
            data: { invoiceStatus: "INVOICED" },
          });
        }
      }

      if (resolvedIrrId) {
        await tx.invoiceReadyRecord.update({
          where: { id: resolvedIrrId },
          data: { status: "INVOICED", financeInvoiceId: created.id },
        });
      }

      await logAudit(
        "CREATE",
        "FinanceInvoice",
        created.id,
        `Created Customer Invoice Draft ${created.code} for SAR ${created.amount.toLocaleString()} (Net Ex-VAT), VAT SAR ${totalVat.toFixed(2)}, Gross SAR ${totalGross.toFixed(2)} with ${normalizedLines.length} line(s)`,
        user || role,
        tx
      );
      return created;
    });

    res.json(maskEntity(inv, role));
  } catch (e: any) {
    if (e.httpStatus) {
      return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code }));
    }
    sendServerError(res, req, e, "Failed to create Invoice");
  }
});

// Wave M4: Expose approved/processed unbilled T&M GroupTimesheets directly to Finance Manager
router.get("/invoicing/approved-timesheets", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const timesheets = await prisma.groupTimesheet.findMany({
      where: {
        status: { in: ["APPROVED", "PROCESSED"] },
        billingStatus: { notIn: ["INVOICED", "NOT_APPLICABLE"] },
        invoice_records: { some: { status: { in: ["PENDING", "READY"] }, financeInvoiceId: null } },
      },
      include: {
        deployment_group: { select: { id: true, code: true, name: true } },
        manpower_requirement: {
          select: {
            id: true,
            code: true,
            request_title: true,
            client: { select: { id: true, code: true, name: true } },
            project: { select: { id: true, code: true, title: true, billingModel: true } },
          },
        },
        invoice_records: {
          where: { status: { in: ["PENDING", "READY"] }, financeInvoiceId: null },
          select: { id: true, total_billable_amount: true, total_billing: true, amount: true },
        },
      },
      orderBy: { period_end: "desc" },
      take: 100,
    });
    res.json(maskEntity(timesheets, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load billable group timesheets");
  }
});

// Phase M3: 1-Click Consolidated Group Timesheet -> ZATCA Draft Invoice (trade-grouped HUR lines)
router.post("/invoices/from-timesheet/:id", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "create") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: Finance permission required to generate consolidated invoices." });
    }

    const timesheetId = req.params.id;
    const ts = await prisma.groupTimesheet.findUnique({
      where: { id: timesheetId },
      include: {
        deployment_group: true,
        manpower_requirement: true,
        workers: {
          include: { worker: true, deployment_group_worker: true },
        },
        invoice_records: {
          include: { worker: true },
        },
      },
    });

    if (!ts) {
      return res.status(404).json({ error: "Group timesheet not found." });
    }
    if (!["APPROVED", "PROCESSED"].includes(ts.status)) {
      return res.status(400).json({
        error: `Group timesheet ${ts.code} must be APPROVED before generating a consolidated ZATCA invoice (current status: ${ts.status}).`,
        code: "TIMESHEET_NOT_APPROVED",
      });
    }
    if ((ts as any).billingStatus === "INVOICED") {
      return res.status(400).json({
        error: `Group timesheet ${ts.code} has already been billed.`,
        code: "DUPLICATE_TIMESHEET_INVOICE",
      });
    }

    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);
    const periodLabel = `${new Date(ts.period_start).toISOString().split("T")[0]} to ${new Date(ts.period_end).toISOString().split("T")[0]}`;

    const result = await withSerializableTransaction(async (tx) => {
      const existingInv = await tx.financeInvoice.findFirst({
        where: { groupTimesheetId: ts.id, status: { not: "CANCELLED" } },
      });
      if (existingInv) {
        const err: any = new Error(`Consolidated invoice ${existingInv.code} already exists for timesheet ${ts.code}.`);
        err.httpStatus = 400;
        err.code = "DUPLICATE_TIMESHEET_INVOICE";
        err.existingInvoiceId = existingInv.id;
        err.existingInvoiceCode = existingInv.code;
        throw err;
      }

      const eligibleIrrs = await tx.invoiceReadyRecord.findMany({
        where: {
          group_timesheet_id: ts.id,
          status: { in: ["PENDING", "READY"] },
          financeInvoiceId: null,
        },
        include: { worker: true },
      });

      if (eligibleIrrs.length === 0) {
        const err: any = new Error(`No pending InvoiceReadyRecords remain for timesheet ${ts.code}.`);
        err.httpStatus = 400;
        err.code = "NO_PENDING_READY_RECORDS";
        throw err;
      }

      const eligibleWorkerIds = new Set(eligibleIrrs.map((r) => r.worker_id).filter(Boolean));

      // Group approved billable hours by Trade + Regular/Overtime + Unit Price using UN/ECE "HUR"
      const bucketMap = new Map<string, { trade: string; rateType: "Regular" | "Overtime"; unitPrice: number; hours: number; workerCount: number }>();

      for (const gtw of ts.workers) {
        if (!eligibleWorkerIds.has(gtw.worker_id)) continue;
        const trade = gtw.deployment_group_worker?.trade || gtw.worker?.trade || "Skilled Manpower";
        const regRate = roundHalala(Number(gtw.deployment_group_worker?.client_regular_rate || 0));
        const otRate = roundHalala(Number(gtw.deployment_group_worker?.client_overtime_rate || 0));

        if (gtw.approved_regular_hours > 0 && regRate > 0) {
          const key = `${trade}|REG|${regRate}`;
          const existing = bucketMap.get(key) || { trade, rateType: "Regular" as const, unitPrice: regRate, hours: 0, workerCount: 0 };
          existing.hours = roundHalala(existing.hours + gtw.approved_regular_hours);
          existing.workerCount += 1;
          bucketMap.set(key, existing);
        }
        if (gtw.approved_overtime_hours > 0 && otRate > 0) {
          const key = `${trade}|OT|${otRate}`;
          const existing = bucketMap.get(key) || { trade, rateType: "Overtime" as const, unitPrice: otRate, hours: 0, workerCount: 0 };
          existing.hours = roundHalala(existing.hours + gtw.approved_overtime_hours);
          existing.workerCount += 1;
          bucketMap.set(key, existing);
        }
      }

      const consolidatedLines: Array<{
        lineNumber: number;
        name: string;
        description: string;
        quantity: number;
        unitCode: string;
        unitPrice: number;
        taxCategoryCode: string;
        vatRate: number;
        discountAmount: number;
        lineExtensionAmount: number;
        taxAmount: number;
        roundingAmount: number;
      }> = [];

      let lineIdx = 1;
      for (const b of bucketMap.values()) {
        const lineExt = roundHalala(b.hours * b.unitPrice);
        if (lineExt <= 0) continue;
        const lineTax = roundHalala(lineExt * vatRate);
        consolidatedLines.push({
          lineNumber: lineIdx++,
          name: `${b.trade} (${b.rateType} Hours)`,
          description: `Manpower Supply — ${b.trade} ${b.rateType} Hours (${b.workerCount} worker${b.workerCount > 1 ? "s" : ""}) | ${ts.code} (${periodLabel})`,
          quantity: b.hours,
          unitCode: "HUR",
          unitPrice: b.unitPrice,
          taxCategoryCode: "S",
          vatRate,
          discountAmount: 0,
          lineExtensionAmount: lineExt,
          taxAmount: lineTax,
          roundingAmount: roundHalala(lineExt + lineTax),
        });
      }

      // Fallback if IRR amounts exist without dgw rates
      if (consolidatedLines.length === 0) {
        const fallbackTotal = roundHalala(
          eligibleIrrs.reduce((s, r) => s + Number(r.amount || r.billing_amount || r.total_billable_amount || 0), 0)
        );
        const fallbackHours = roundHalala(
          eligibleIrrs.reduce((s, r) => s + Number(r.total_billable_hours || 0), 0)
        ) || 1;
        if (fallbackTotal <= 0) {
          const err: any = new Error(`Timesheet ${ts.code} has zero billable amount to invoice.`);
          err.httpStatus = 400;
          err.code = "ZERO_BILLABLE_AMOUNT";
          throw err;
        }
        const unitPrice = roundHalala(fallbackTotal / fallbackHours);
        const lineTax = roundHalala(fallbackTotal * vatRate);
        consolidatedLines.push({
          lineNumber: 1,
          name: `Consolidated Manpower Supply (${ts.code})`,
          description: `Consolidated Manpower Timesheet ${ts.code} (${periodLabel}) — ${eligibleIrrs.length} worker record(s)`,
          quantity: fallbackHours,
          unitCode: "HUR",
          unitPrice,
          taxCategoryCode: "S",
          vatRate,
          discountAmount: 0,
          lineExtensionAmount: fallbackTotal,
          taxAmount: lineTax,
          roundingAmount: roundHalala(fallbackTotal + lineTax),
        });
      }

      const subtotal = roundHalala(consolidatedLines.reduce((s, l) => roundHalala(s + l.lineExtensionAmount), 0));
      const totalVat = roundHalala(consolidatedLines.reduce((s, l) => roundHalala(s + l.taxAmount), 0));
      const totalGross = roundHalala(subtotal + totalVat);

      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `INV-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

      const created = await tx.financeInvoice.create({
        data: {
          code,
          clientId: ts.client_id,
          groupTimesheetId: ts.id,
          invoiceReadyRecordId: eligibleIrrs[0].id,
          invoiceTypeCode: "388",
          invoiceSubtype: "0100000",
          amount: subtotal,
          vatAmount: totalVat,
          grossAmount: totalGross,
          status: "DRAFT",
          issuanceStatus: "DRAFT",
          isIssued: false,
          lines: { create: consolidatedLines },
        },
        include: {
          lines: { orderBy: { lineNumber: "asc" } },
          client: true,
        },
      });

      await tx.groupTimesheet.update({
        where: { id: ts.id },
        data: { billingStatus: "INVOICED" },
      });

      await tx.invoiceReadyRecord.updateMany({
        where: { id: { in: eligibleIrrs.map((r) => r.id) } },
        data: { status: "INVOICED", financeInvoiceId: created.id },
      });

      await logAudit(
        "CREATE",
        "FinanceInvoice",
        created.id,
        `Consolidated ZATCA Invoice Draft ${created.code} generated from GroupTimesheet ${ts.code} (${eligibleIrrs.length} worker records -> ${consolidatedLines.length} HUR lines, Net SAR ${subtotal.toFixed(2)}, Gross SAR ${totalGross.toFixed(2)})`,
        user || role,
        tx
      );

      return { ...created, linkedReadyRecordCount: eligibleIrrs.length };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    if (e.httpStatus) {
      return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({
        error: e.message,
        code: e.code,
        existingInvoiceId: e.existingInvoiceId,
        existingInvoiceCode: e.existingInvoiceCode,
      }));
    }
    console.error("Failed to create consolidated invoice from timesheet:", e);
    sendServerError(res, req, e, "Failed to create consolidated ZATCA invoice from timesheet");
  }
});

router.post(["/invoices/:id/issue", "/invoices/:id/zatca-submit"], async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const simulatePostGatewayDbFailure =
      req.headers["x-simulate-post-gateway-db-failure"] === "true" ||
      req.body?.simulatePostGatewayDbFailure === true;

    const outcome = await executeDurableInvoiceIssuance({
      invoiceId: req.params.id,
      user,
      role,
      alreadyIssuedStatusCode: 400,
      simulatePostGatewayDbFailure,
    });

    if (!outcome.ok) {
      return sendIssuanceError(res, req, outcome);
    }

    const responsePayload = {
      ...maskEntity(outcome.invoice, role),
      zatcaSimulationMode: outcome.simulationMode,
      zatcaComplianceStatus: outcome.complianceStatus,
      zatcaWarnings: outcome.warnings || [],
      recoveredFromAcceptedSubmission: outcome.recoveredFromAcceptedSubmission || false,
      journalEntry: outcome.journalEntry ? maskEntity(outcome.journalEntry, role) : null,
    };

    return res.status(outcome.httpStatus).json(responsePayload);
  } catch (e: any) {
    const errStatus = e?.statusCode || e?.httpStatus;
    if (errStatus && errStatus >= 400 && errStatus < 500) {
      return sendRouteError(res, req, e, errStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (e.message?.includes("GL_ACCOUNT_MISSING")) {
      return sendServerError(res, req, e, "Required invoice posting account is unavailable");
    }
    if (process.env.NODE_ENV !== "production" && e?.message?.includes("SIMULATED_POST_GATEWAY_PERSISTENCE_FAILURE")) {
      // The recovery rehearsal needs a stable marker, never the simulated exception text.
      return res.status(500).json({
        error: "Unable to persist the gateway response",
        code: "POST_GATEWAY_PERSISTENCE_FAILED",
        requestId: res.getHeader("X-Request-ID"),
      });
    }
    return sendServerError(res, req, e, "Failed to issue invoice");
  }
});

router.post("/invoices/:id/cancel", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { cancelReason } = req.body;
    if (!cancelReason || cancelReason.trim() === "") {
      return res.status(400).json({ error: "Cancellation reason is required" });
    }

    const inv = await prisma.financeInvoice.findUnique({
      where: { id: req.params.id },
      include: { payments: true },
    });
    if (!inv) return res.status(404).json({ error: "Invoice not found" });
    if (inv.status === "CANCELLED") {
      return res.status(400).json({ error: "Invoice is already cancelled.", code: "INVOICE_ALREADY_CANCELLED" });
    }
    if (
      inv.isIssued ||
      ["ISSUED", "CLAIMED", "SUBMITTED_ACCEPTED", "RECOVERY_REQUIRED"].includes(inv.issuanceStatus || "") ||
      ["CLEARED", "REPORTED"].includes(inv.zatcaClearanceStatus || "")
    ) {
      return res.status(400).json({
        error: "Cannot cancel an issued or ZATCA-submitted tax invoice. Issue a statutory ZATCA Credit Note to reverse posted GL balances.",
        code: "INVOICE_CANCEL_BLOCKED_ISSUED",
      });
    }
    if (inv.payments && inv.payments.length > 0) {
      return res.status(400).json({ error: "Cannot cancel an invoice that already has recorded payments." });
    }

    const updated = await withSerializableTransaction(async (tx) => {
      const unchanged = await tx.financeInvoice.updateMany({
        where: {id:inv.id,updatedAt:inv.updatedAt,status:inv.status,isIssued:false,
          issuanceStatus:inv.issuanceStatus,zatcaClearanceStatus:inv.zatcaClearanceStatus,payments:{none:{}}},
        data: {
          status: "CANCELLED",
          cancelReason: cancelReason,
        },
      });

      if (!unchanged.count) throw Object.assign(new Error("Invoice changed before cancellation."),{httpStatus:409});
      const cancelled = await tx.financeInvoice.findUniqueOrThrow({where:{id:inv.id}});
      await tx.invoiceReadyRecord.updateMany({
        where: {
          OR: [
            { financeInvoiceId: inv.id },
            ...(inv.invoiceReadyRecordId ? [{ id: inv.invoiceReadyRecordId }] : []),
          ],
        },
        data: { status: "PENDING", financeInvoiceId: null },
      });

      if (inv.groupTimesheetId) {
        await tx.groupTimesheet.update({
          where: { id: inv.groupTimesheetId },
          data: { billingStatus: "PENDING" },
        });
      }

      if (inv.requestId) {
        const revertedReq = await tx.invoiceRequest.update({
          where: { id: inv.requestId },
          data: { status: "APPROVED" },
        });
        if (revertedReq.milestoneId) {
          await tx.milestone.updateMany({
            where: { id: revertedReq.milestoneId },
            data: { invoiceStatus: "INVOICE_READY" },
          });
        }
      }

      await logAudit(
        "UPDATE",
        "FinanceInvoice",
        inv.id,
        `Cancelled Customer Invoice ${inv.code}. Reason: ${cancelReason}. Reverted source billing records to pending.`,
        user || role,
        tx
      );

      return cancelled;
    });

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    if (e.httpStatus === 409) return res.status(409).json({ error: "Invoice changed before cancellation. Refresh and retry." });
    sendServerError(res, req, e, "Failed to cancel invoice");
  }
});

// --- ZATCA Credit Notes (Type 381) & Debit Notes (Type 383) linked to original issued invoices ---
async function handleCreateAdjustmentNote(
  req: express.Request,
  res: express.Response,
  noteTypeCode: "381" | "383"
) {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const reason = String(req.body?.reason || req.body?.adjustmentReason || "").trim();
    if (!reason) {
      return res.status(400).json({
        error: `ZATCA [BR-KSA-17]: An adjustment reason is mandatory for ${noteTypeCode === "381" ? "Credit Notes (381)" : "Debit Notes (383)"}.`,
        code: "ADJUSTMENT_REASON_REQUIRED",
      });
    }

    const rawLines = Array.isArray(req.body?.lines) && req.body.lines.length > 0 ? req.body.lines : null;
    const hasExplicitAmount = req.body?.amount !== undefined && req.body?.amount !== null && req.body?.amount !== "";
    const requestedAmount = hasExplicitAmount ? roundHalala(Number(req.body.amount)) : null;
    if (hasExplicitAmount && (!Number.isFinite(requestedAmount!) || requestedAmount! <= 0)) {
      return res.status(400).json({
        error: "Adjustment note amount must be a finite number greater than zero.",
        code: "INVALID_ADJUSTMENT_AMOUNT",
      });
    }
    if (rawLines) {
      for (const rl of rawLines) {
        const qty = Number(rl.quantity);
        const unitPrice = Number(rl.unitPrice);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
          return res.status(400).json({
            error: "Every adjustment note line must have positive quantity and non-negative unitPrice.",
            code: "INVALID_ADJUSTMENT_LINE",
          });
        }
      }
    }

    const createdNote = await withSerializableTransaction(async (tx) => {
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "FinanceInvoice" WHERE "id" = ${req.params.id} FOR UPDATE`;
      }
      await tx.financeInvoice.updateMany({
        where: { id: req.params.id },
        data: { updatedAt: new Date() },
      });

      const original = await tx.financeInvoice.findUnique({
        where: { id: req.params.id },
        include: {
          lines: { orderBy: { lineNumber: "asc" } },
          adjustmentNotes: { where: { invoiceTypeCode: "381", status: { not: "CANCELLED" } } },
        },
      });
      if (!original) {
        const err: any = new Error("Original invoice not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (!original.isIssued) {
        const err: any = new Error("Credit/Debit Notes can only be issued against an already-issued tax invoice.");
        err.httpStatus = 400;
        err.code = "ORIGINAL_INVOICE_NOT_ISSUED";
        throw err;
      }

      let noteLines: any[] = [];
      if (rawLines) {
        noteLines = rawLines.map((rl: any, idx: number) => {
          const qty = Number(rl.quantity);
          const unitPrice = roundHalala(Number(rl.unitPrice));
          if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0)
            throw Object.assign(new Error("Invalid adjustment quantity or price."),{httpStatus:400});
          const source = original.lines.find(l => rl.originalLineId ? l.id === rl.originalLineId :
            rl.materialId ? l.materialId === rl.materialId : l.lineNumber === idx + 1);
          if (!source) throw Object.assign(new Error("Adjustment line must identify an original invoice line."),{httpStatus:400});
          const taxCategoryCode = source.taxCategoryCode;
          const vatRate = taxCategoryCode === "S" ? source.vatRate : 0;
          const lineExt = roundHalala(qty * unitPrice);
          const lineTax = roundHalala(lineExt * vatRate);
          return {
            lineNumber: idx + 1,
            materialId: source.materialId,
            name: String(rl.name || rl.description || `Adjustment Line ${idx + 1}`).trim(),
            description: String(rl.description || rl.name || reason).trim(),
            quantity: qty,
            unitCode: String(rl.unitCode || "PCE"),
            unitPrice,
            taxCategoryCode,
            vatRate,
            taxExemptionReasonCode: taxCategoryCode !== "S" ? (rl.taxExemptionReasonCode || "VATEX-SA-29") : null,
            taxExemptionReason: taxCategoryCode !== "S" ? (rl.taxExemptionReason || reason) : null,
            discountAmount: 0,
            lineExtensionAmount: lineExt,
            taxAmount: lineTax,
            roundingAmount: roundHalala(lineExt + lineTax),
          };
        });
      } else if (requestedAmount && requestedAmount > 0) {
        const rate = original.lines[0]?.vatRate ?? 0.15;
        const cat = original.lines[0]?.taxCategoryCode || "S";
        const lineTax = roundHalala(requestedAmount * (cat === "S" ? rate : 0));
        noteLines = [
          {
            lineNumber: 1,
            materialId: original.lines[0]?.materialId || null,
            name: `${noteTypeCode === "381" ? "Credit Note" : "Debit Note"} for ${original.code}`,
            description: reason,
            quantity: 1,
            unitCode: "PCE",
            unitPrice: requestedAmount,
            taxCategoryCode: cat,
            vatRate: cat === "S" ? rate : 0,
            taxExemptionReasonCode: original.lines[0]?.taxExemptionReasonCode || null,
            taxExemptionReason: original.lines[0]?.taxExemptionReason || null,
            discountAmount: 0,
            lineExtensionAmount: requestedAmount,
            taxAmount: lineTax,
            roundingAmount: roundHalala(requestedAmount + lineTax),
          },
        ];
      } else {
        // Full Credit Note mirroring original lines
        noteLines = original.lines.map((l, idx) => ({
          lineNumber: idx + 1,
          materialId: l.materialId,
          name: l.name,
          description: l.description || reason,
          quantity: l.quantity,
          unitCode: l.unitCode,
          unitPrice: l.unitPrice,
          taxCategoryCode: l.taxCategoryCode,
          vatRate: l.vatRate,
          taxExemptionReasonCode: l.taxExemptionReasonCode,
          taxExemptionReason: l.taxExemptionReason,
          discountAmount: l.discountAmount,
          lineExtensionAmount: l.lineExtensionAmount,
          taxAmount: l.taxAmount,
          roundingAmount: l.roundingAmount,
        }));
      }

      const netAmount = roundHalala(noteLines.reduce((s, l) => s + l.lineExtensionAmount, 0));
      const vatAmount = roundHalala(noteLines.reduce((s, l) => s + l.taxAmount, 0));
      const grossAmount = roundHalala(netAmount + vatAmount);

      if (netAmount <= 0) {
        const err: any = new Error("Adjustment note net amount must be greater than zero.");
        err.httpStatus = 400;
        throw err;
      }

      if (noteTypeCode === "381") {
        const alreadyCredited = roundHalala(original.adjustmentNotes.reduce((s, n) => s + Number(n.amount || 0), 0));
        const creditedVat = original.adjustmentNotes.reduce((sum,n)=>sum+Number(n.vatAmount || 0),0);
        if (roundHalala(alreadyCredited + netAmount) > roundHalala(original.amount) ||
            roundHalala(creditedVat + vatAmount) > roundHalala(original.vatAmount ?? original.lines.reduce((sum,l)=>sum+l.taxAmount,0))) {
          const err: any = new Error(
            `Total Credit Notes (SAR ${roundHalala(alreadyCredited + netAmount).toFixed(2)}) cannot exceed original invoice net amount (SAR ${original.amount.toFixed(2)}).`
          );
          err.httpStatus = 400;
          err.code = "CREDIT_NOTE_EXCEEDS_ORIGINAL";
          throw err;
        }
      }

      const prefix = noteTypeCode === "381" ? "CN" : "DN";
      const noteCode = `${prefix}-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const note = await tx.financeInvoice.create({
        data: {
          code: noteCode,
          clientId: original.clientId,
          originalInvoiceId: original.id,
          salesOrderId: original.salesOrderId,
          deliveryNoteId: original.deliveryNoteId,
          invoiceTypeCode: noteTypeCode,
          invoiceSubtype: original.invoiceSubtype || "0100000",
          adjustmentReason: reason,
          amount: netAmount,
          vatAmount,
          grossAmount,
          status: "DRAFT",
          issuanceStatus: "DRAFT",
          isIssued: false,
          lines: { create: noteLines },
        },
        include: { client: true, lines: true, originalInvoice: true },
      });

      await logAudit(
        "CREATE",
        "FinanceInvoice",
        note.id,
        `Created ZATCA ${noteTypeCode === "381" ? "Credit Note (381)" : "Debit Note (383)"} ${note.code} against ${original.code} for SAR ${grossAmount.toFixed(2)}. Reason: ${reason}`,
        user || role,
        tx
      );
      return note;
    });

    if (req.body?.autoIssue !== false) {
      const outcome = await executeDurableInvoiceIssuance({
        invoiceId: createdNote.id,
        user,
        role,
        alreadyIssuedStatusCode: 409,
      });
      if (!outcome.ok) {
        return sendIssuanceError(res, req, outcome, maskEntity(createdNote, role));
      }
      return res.status(201).json({
        ...maskEntity(outcome.invoice, role),
        journalEntry: outcome.journalEntry ? maskEntity(outcome.journalEntry, role) : null,
        zatcaComplianceStatus: outcome.complianceStatus,
        zatcaSimulationMode: outcome.simulationMode,
      });
    }

    return res.status(201).json(maskEntity(createdNote, role));
  } catch (e: any) {
    return sendRouteError(res, req, e, e?.httpStatus, `Failed to create ${noteTypeCode === "381" ? "Credit Note" : "Debit Note"}`, () => ({
      error: e?.httpStatus ? e.message : `Failed to create ${noteTypeCode === "381" ? "Credit Note" : "Debit Note"}`,
      code: e?.code,
    }));
  }
}

router.post("/invoices/:id/credit-note", async (req, res) => {
  return handleCreateAdjustmentNote(req, res, "381");
});

router.post("/invoices/:id/debit-note", async (req, res) => {
  return handleCreateAdjustmentNote(req, res, "383");
});

router.get("/invoices/:id", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const item = await prisma.financeInvoice.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        request: { include: { project: true } },
        salesOrder: true,
        deliveryNote: true,
        originalInvoice: { select: { id: true, code: true, amount: true, grossAmount: true } },
        adjustmentNotes: { select: { id: true, code: true, invoiceTypeCode: true, amount: true, vatAmount: true, grossAmount: true, status: true, adjustmentReason: true, createdAt: true } },
        payments: true,
        lines: { include: { material: true }, orderBy: { lineNumber: "asc" } },
      },
    });
    if (!item) return res.status(404).json({ error: "Not found" });

    let invoiceReadyRecord = null;
    if (item.invoiceReadyRecordId) {
      invoiceReadyRecord = await prisma.invoiceReadyRecord.findUnique({
        where: { id: item.invoiceReadyRecordId },
      });
    }

    const rawTimeline = await prisma.auditLog.findMany({
      where: {
        entity: "FinanceInvoice",
        entityId: item.id,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 200,
    });
    const timeline = sanitizeAuditLogsForRole(rawTimeline, role);

    const paymentIds = (item.payments || []).map((p) => p.id);
    const journalEntries = await prisma.journalEntry.findMany({
      where: {
        OR: [
          { referenceType: "INVOICE", referenceId: item.id },
          ...(paymentIds.length > 0 ? [{ referenceType: "PAYMENT", referenceId: { in: paymentIds } }] : []),
        ],
      },
      include: {
        lines: { include: { account: true } },
      },
      orderBy: [{ entryDate: "desc" }, { id: "desc" }],
      take: 200,
    });

    const companySettings = await getSystemSettings();

    res.json(
      maskEntity(
        {
          ...item,
          invoiceReadyRecord,
          timeline,
          journalEntries,
          company: {
            name: companySettings.companyName,
            nameAr: companySettings.companyNameAr,
            vatNumber: companySettings.vatRegistrationNumber || companySettings.vatNumber,
            crNumber: companySettings.crNumber,
            address: companySettings.address,
            city: companySettings.city,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch invoice details");
  }
});

router.get("/invoices/:id/pdf", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") || shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied. Financial clearance required to generate invoice PDF." });
    }

    const item = await prisma.financeInvoice.findUnique({
      where: { id: req.params.id },
      include: { client: true, payments: true, lines: { orderBy: { lineNumber: "asc" } } },
    });
    if (!item) return res.status(404).json({ error: "Invoice not found" });

    const settings = await getSystemSettings();
    const company = {
      name: settings.companyName,
      address: `${settings.address}, ${settings.city}`,
      vatNumber: settings.vatNumber,
      crNumber: settings.crNumber,
    };

    const html = await generateInvoiceHtml({ invoice: item, company });
    const pdfBuffer = await generatePdfFromHtml(html);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="invoice-${item.code}.pdf"`);
    res.send(pdfBuffer);
  } catch (e: any) {
    console.error("PDF generation failed:", e);
    sendServerError(res, req, e, "Failed to generate PDF");
  }
});

/**
 * Persistent Idempotent & Database-Serialized Payment Collection
 * - No process-local Maps or mutexes.
 * - Serializes concurrent balance validation at the database boundary (PostgreSQL SELECT ... FOR UPDATE + immediate row write lock).
 * - Commits PaymentIdempotencyRecord atomically with Payment, FinanceInvoice status, JournalEntry, Account balances, and AuditLog.
 * - Rejects reuse of an Idempotency-Key with a different request payload (409 IDEMPOTENCY_KEY_PAYLOAD_MISMATCH).
 */
router.post("/invoices/:id/payments", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const invoiceId = req.params.id;
    const rawIdempotencyKey =
      (req.headers["idempotency-key"] as string) ||
      (req.headers["x-idempotency-key"] as string) ||
      (req.body?.idempotencyKey as string) ||
      undefined;
    const idempotencyKey = rawIdempotencyKey ? String(rawIdempotencyKey).trim() : undefined;

    if (!idempotencyKey || idempotencyKey.length > 200) {
      return res.status(400).json({code:"PAYMENT_KEY_REQUIRED",error:"Supply an Idempotency-Key of 1–200 characters for this collection."});
    }
    const amount = typeof req.body.amount === "number" || typeof req.body.amount === "string" ? Number(req.body.amount) : NaN;
    const paymentAmount = roundHalala(amount);
    if (!Number.isFinite(amount) || !Number.isSafeInteger(Math.round(amount * 100)) || paymentAmount <= 0) {
      return res.status(400).json({ error: "Payment amount must be greater than zero." });
    }

    const method = String(req.body.paymentMethod ?? "").trim() || "BANK_TRANSFER";
    const reference = String(req.body.reference ?? "").trim() || null;
    const bankId = req.body.bankAccountId == null ? null : String(req.body.bankAccountId).trim();
    if (req.body.bankAccountId != null && (!bankId || typeof req.body.bankAccountId !== "string"))
      return res.status(400).json({code:"INVALID_BANK_ACCOUNT",error:"Invalid bank selection."});
    const rawDate = req.body.paymentDate;
    const givenDate = rawDate == null ? null : new Date(rawDate);
    if (givenDate && (typeof rawDate !== "string" || !Number.isFinite(givenDate.getTime()) ||
        (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) && givenDate.toISOString().slice(0,10) !== rawDate)))
      return res.status(400).json({error:"Invalid payment date."});
    // Omitted dates stay stable on retries even after midnight.
    const canonicalPayload = JSON.stringify({
      invoiceId,
      amount: paymentAmount.toFixed(2),
      paymentMethod: method, reference,
      bankAccountId: bankId, paymentDate: givenDate?.toISOString() ?? null,
    });
    const requestFingerprint = crypto.createHash("sha256").update(canonicalPayload).digest("hex");

    const settings = await getSystemSettings();
    const defaultVatRate = Number(settings.vatRate ?? 0.15);

    const result = await withSerializableTransaction(async (tx) => {
      // 1. Check existing durable idempotency record first
      if (idempotencyKey) {
        const existingIdem = await tx.paymentIdempotencyRecord.findUnique({
          where: {
            invoiceId_idempotencyKey: {
              invoiceId,
              idempotencyKey,
            },
          },
        });
        if (existingIdem) {
          if (existingIdem.requestFingerprint !== requestFingerprint) {
            const err: any = new Error(
              `Idempotency key '${idempotencyKey}' was already used with a different payment payload for invoice ${invoiceId}.`
            );
            err.httpStatus = 409;
            err.code = "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH";
            throw err;
          }
          const storedResponse = JSON.parse(existingIdem.responsePayload);
          return { ...storedResponse, idempotentReplay: true };
        }
      }

      // 2. Acquire database-level write lock on the FinanceInvoice row BEFORE reading cumulative payments
      //    On PostgreSQL: explicit SELECT ... FOR UPDATE row lock.
      //    On both PostgreSQL and SQLite: immediate row update forces SQLite to upgrade transaction to RESERVED/EXCLUSIVE write lock immediately,
      //    preventing two separate OS processes from reading the same stale balance concurrently.
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "FinanceInvoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      }

      const lockClaim = await tx.financeInvoice.updateMany({
        where: { id: invoiceId },
        data: { updatedAt: new Date() },
      });

      if (lockClaim.count === 0) {
        const err: any = new Error("Invoice not found");
        err.httpStatus = 404;
        throw err;
      }

      // Re-check idempotency inside write lock in case a concurrent process just committed the same key
      if (idempotencyKey) {
        const existingIdemAfterLock = await tx.paymentIdempotencyRecord.findUnique({
          where: {
            invoiceId_idempotencyKey: {
              invoiceId,
              idempotencyKey,
            },
          },
        });
        if (existingIdemAfterLock) {
          if (existingIdemAfterLock.requestFingerprint !== requestFingerprint) {
            const err: any = new Error(
              `Idempotency key '${idempotencyKey}' was already used with a different payment payload for invoice ${invoiceId}.`
            );
            err.httpStatus = 409;
            err.code = "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH";
            throw err;
          }
          const storedResponse = JSON.parse(existingIdemAfterLock.responsePayload);
          return { ...storedResponse, idempotentReplay: true };
        }
      }

      const inv = await tx.financeInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!inv) {
        const err: any = new Error("Invoice not found");
        err.httpStatus = 404;
        throw err;
      }

      if (inv.status === "CANCELLED") {
        const err: any = new Error("Cannot record payments for a cancelled invoice.");
        err.httpStatus = 400;
        throw err;
      }
      if (inv.invoiceTypeCode === "381") {
        throw Object.assign(new Error("Cannot record customer payments directly against a Credit Note (Type 381)."), {
          httpStatus: 400, code: "CANNOT_PAY_CREDIT_NOTE",
        });
      }
      if (!inv.isIssued) {
        const err: any = new Error("Cannot record payments on a draft invoice. Please issue the invoice first.");
        err.httpStatus = 400;
        throw err;
      }

      // Authoritative invoice totals: Net Ex-VAT + VAT = Gross Total
      const netAmount = roundHalala(inv.amount);
      const vatAmount =
        inv.vatAmount !== null && inv.vatAmount !== undefined
          ? roundHalala(inv.vatAmount)
          : roundHalala(netAmount * defaultVatRate);
      const grossAmount =
        inv.grossAmount !== null && inv.grossAmount !== undefined
          ? roundHalala(inv.grossAmount)
          : roundHalala(netAmount + vatAmount);

      const [allPayments, issuedAdjustments] = await Promise.all([
        tx.payment.findMany({ where: { invoiceId: inv.id, status: { not: "VOIDED" } } }),
        tx.financeInvoice.findMany({
          where: { originalInvoiceId: inv.id, isIssued: true, status: { not: "CANCELLED" } },
          select: { invoiceTypeCode: true, amount: true, vatAmount: true, grossAmount: true },
        }),
      ]);
      const creditedGross = roundHalala(
        issuedAdjustments
          .filter((n) => n.invoiceTypeCode === "381")
          .reduce((s, n) => s + roundHalala(n.grossAmount ?? (Number(n.amount || 0) + Number(n.vatAmount || 0))), 0)
      );
      const debitedGross = roundHalala(
        issuedAdjustments
          .filter((n) => n.invoiceTypeCode === "383")
          .reduce((s, n) => s + roundHalala(n.grossAmount ?? (Number(n.amount || 0) + Number(n.vatAmount || 0))), 0)
      );
      const effectiveGross = roundHalala(Math.max(0, grossAmount - creditedGross + debitedGross));
      const totalPaidAlready = roundHalala(allPayments.reduce((sum, p) => sum + p.amount, 0));
      const balanceDue = roundHalala(Math.max(0, effectiveGross - totalPaidAlready));

      if (paymentAmount > balanceDue + 0.005) {
        const err: any = new Error(
          `Payment amount (SAR ${paymentAmount.toFixed(2)}) cannot exceed the remaining gross balance due (SAR ${balanceDue.toFixed(2)}).`
        );
        err.httpStatus = 400;
        err.code = "OVERPAYMENT_REJECTED";
        throw err;
      }

      const selectedBank = await postingBank(tx, bankId);
      const cashAccount = selectedBank?.glAccount ?? await tx.account.findUnique({ where: { code: "1010" } });
      const arAccount = await tx.account.findUnique({ where: { code: "1200" } });

      if (!cashAccount || !arAccount || !cashAccount.isActive || !arAccount.isActive) {
        const err: any = new Error(
          "GL_ACCOUNT_MISSING: Required SOCPA General Ledger accounts (1010 Cash/Bank, 1200 Accounts Receivable) are missing or inactive. Payment rolled back."
        );
        err.httpStatus = 500;
        err.code = "GL_ACCOUNT_MISSING";
        throw err;
      }

      const paymentDate = givenDate ?? new Date();
      const endOfTodayUtc = new Date();
      endOfTodayUtc.setUTCHours(23, 59, 59, 999);
      if (paymentDate.getTime() > endOfTodayUtc.getTime()) {
        throw Object.assign(
          new Error("Payment date cannot be in the future."),
          { httpStatus: 400, code: "FUTURE_PAYMENT_DATE" }
        );
      }
      const invoiceRefDate = new Date(inv.zatcaSubmittedAt ?? inv.createdAt);
      const startOfInvoiceDayUtc = new Date(invoiceRefDate);
      startOfInvoiceDayUtc.setUTCHours(0, 0, 0, 0);
      if (paymentDate.getTime() < startOfInvoiceDayUtc.getTime()) {
        throw Object.assign(
          new Error("Payment date cannot precede the invoice date."),
          { httpStatus: 400, code: "PAYMENT_BEFORE_INVOICE_DATE" }
        );
      }

      if (role === "Collector") {
        const invClient = await tx.client.findUnique({ where: { id: inv.clientId } });
        if (!invClient || !user?.id || invClient.collectorUserId !== user.id) {
          throw Object.assign(
            new Error("Collector role is restricted to collecting payments for assigned clients only."),
            { httpStatus: 403, code: "COLLECTOR_CLIENT_FORBIDDEN" }
          );
        }
        const allowedCollectorMethods = new Set(["CASH", "BANK_TRANSFER", "CHEQUE", "MADA", "CARD"]);
        const normalizedMethod = method.trim().toUpperCase().replace(/\s+/g, "_");
        if (!allowedCollectorMethods.has(normalizedMethod) || (cashAccount.code !== "1010" && !selectedBank)) {
          throw Object.assign(
            new Error("Collector role is restricted to cash and active bank accounts."),
            { httpStatus: 403, code: "COLLECTOR_ACCOUNT_FORBIDDEN" }
          );
        }
      }

      await AccountingAutomationService.assertAccountingPeriodOpen(paymentDate, tx);

      const year = paymentDate.getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `PAYM-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

      const resolvedBankId = selectedBank?.id ?? null;
      const payment = await tx.payment.create({
        data: {
          code,
          invoiceId: inv.id,
          bankAccountId: resolvedBankId,
          amount: paymentAmount,
          paymentMethod: method,
          reference,
          paymentDate,
          status: "POSTED",
          recordedById: user?.id || null,
        },
        include: {
          bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } },
        },
      });

      const newTotalPaid = roundHalala(totalPaidAlready + paymentAmount);
      const newRemainingBalance = roundHalala(Math.max(0, effectiveGross - newTotalPaid));
      const status = newTotalPaid >= effectiveGross - 0.005 ? "PAID" : "PARTIAL";

      await tx.financeInvoice.update({
        where: { id: inv.id },
        data: { status },
      });

      const jvCode = `JV-PAY-${payment.code}-${Date.now().toString().slice(-4)}`;
      const paymentJournalEntry = await postJournalEntry(tx, {
        code: jvCode,
        entryDate: paymentDate,
        description: `Cash collection & receivable settlement for payment ${payment.code} on invoice ${inv.code}`,
        referenceType: "PAYMENT",
        referenceId: payment.id,
        lines: [
          {
            accountId: cashAccount.id,
            debit: paymentAmount,
            credit: 0,
            description: `Debit Cash/Bank (${cashAccount.code}) for ${payment.code}`,
          },
          {
            accountId: arAccount.id,
            debit: 0,
            credit: paymentAmount,
            description: `Credit Accounts Receivable (1200) for ${payment.code}`,
          },
        ],
        actor: user || role,
      });

      payment.journalEntryId = paymentJournalEntry.id;
      await tx.payment.update({where:{id:payment.id},data:{journalEntryId:paymentJournalEntry.id}});

      // Wave C3/C5: Treasury BankAccount balance sync on AR receipt (linked via Payment.bankAccountId FK)
      if (resolvedBankId) {
        await tx.bankAccount.update({
          where: { id: resolvedBankId },
          data: { currentBalance: { increment: paymentAmount } },
        });
      }

      await logAudit(
        "CREATE",
        "Payment",
        payment.id,
        `Recorded payment of SAR ${payment.amount.toFixed(2)} via ${code} on Invoice ${inv.code}. Cumulative Paid: SAR ${newTotalPaid.toFixed(2)} / Gross SAR ${grossAmount.toFixed(2)}. Invoice Status: ${status}.`,
        user || role,
        tx
      );

      const responsePayload = {
        ...payment,
        invoiceStatus: status,
        cumulativePaid: newTotalPaid,
        grossTotal: grossAmount,
        grossAmount,
        remainingBalance: newRemainingBalance,
        journalEntry: paymentJournalEntry,
      };

      if (idempotencyKey) {
        await tx.paymentIdempotencyRecord.create({
          data: {
            invoiceId: inv.id,
            idempotencyKey,
            requestFingerprint,
            paymentId: payment.id,
            responseStatus: 200,
            responsePayload: JSON.stringify(responsePayload),
          },
        });
      }

      return responsePayload;
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    const status = e.httpStatus || 500;
    sendRouteError(res, req, e, status, "Failed to create Payment", () => ({
      error: e.message || "Failed to create Payment",
      code: e.code || "PAYMENT_FAILED",
    }));
  }
});

// --- IFRS / SOCPA Chart of Accounts & General Ledger Endpoints ---

router.get("/accounts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const pagination = parsePagination(req, { defaultLimit: 200, maxLimit: 500 });
    const [rawAccounts, total] = await Promise.all([
      prisma.account.findMany({
        where: { isActive: true },
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.account.count({ where: { isActive: true } }),
    ]);
    const { items: accounts } = applyPaginationHeaders(res, rawAccounts, pagination.limit, total);
    const accountIds = accounts.map((a) => a.id);

    const lineTotals = accountIds.length > 0
      ? await prisma.journalEntryLine.groupBy({
          by: ["accountId"],
          where: {
            accountId: { in: accountIds },
            journalEntry: { status: { in: ["POSTED", "REVERSED"] } },
          },
          _sum: { debit: true, credit: true },
          _count: { _all: true },
        })
      : [];
    const totalsByAcc = new Map(lineTotals.map((t) => [t.accountId, t]));

    const accountsWithBalance = accounts.map((acc) => {
      const agg = totalsByAcc.get(acc.id);
      let liveBalance = 0;
      if (agg && agg._count._all > 0) {
        const dr = Number(agg._sum.debit || 0);
        const cr = Number(agg._sum.credit || 0);
        const isDebitNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
        liveBalance = isDebitNormal ? dr - cr : cr - dr;
      } else {
        liveBalance = acc.balance || 0;
      }
      return {
        ...acc,
        balance: Number(liveBalance.toFixed(2)),
      };
    });

    res.json(maskEntity(accountsWithBalance, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch Chart of Accounts");
  }
});

router.post(["/payments/:id/void", "/payments/:id/reverse"], async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: finance approval permission is required to void or reverse a payment." });
    }
    const reason = String(req.body?.reason || "").trim();
    if (!reason) {
      return res.status(400).json({ error: "A reversal reason is required to void a payment.", code: "REASON_REQUIRED" });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: req.params.id },
        include: { invoice: true, bankAccount: true },
      });
      if (!payment) {
        throw Object.assign(new Error("Payment not found."), { httpStatus: 404 });
      }
      if (payment.status === "VOIDED") {
        throw Object.assign(new Error(`Payment ${payment.code} has already been voided.`), { httpStatus: 409, code: "PAYMENT_ALREADY_VOIDED" });
      }

      // Segregation of Duties: a different authorized approver must void/reverse the payment
      let recorderId = payment.recordedById || null;
      if (!recorderId) {
        const createAudit = await tx.auditLog.findFirst({
          where: { entity: "Payment", entityId: payment.id, action: { in: ["CREATE", "create"] } },
          orderBy: { createdAt: "asc" },
          select: { actorId: true, details: true },
        });
        if (createAudit?.actorId) recorderId = createAudit.actorId;
        else if (createAudit?.details && ((actor?.id && createAudit.details.includes(actor.id)) || (actor?.email && createAudit.details.includes(actor.email)))) {
          throw Object.assign(new Error("Segregation of Duties violation: a different approver must void this payment."), { httpStatus: 403, code: "PAYMENT_VOID_SELF_APPROVAL_DENIED" });
        }
      }
      if (recorderId && actor?.id && recorderId === actor.id) {
        throw Object.assign(new Error("Segregation of Duties violation: a different approver must void this payment."), { httpStatus: 403, code: "PAYMENT_VOID_SELF_APPROVAL_DENIED" });
      }

      const reversalDate = new Date();
      await AccountingAutomationService.assertAccountingPeriodOpen(reversalDate, tx);

      const cheque = await tx.postDatedCheque.findFirst({where:{paymentId:payment.id,status:"CLEARED"}});
      const conflict = (msg:string) => Object.assign(new Error(msg), {httpStatus:409});
      if (payment.paymentMethod === "PDC" && !cheque) throw conflict("Missing cleared cheque.");
      if (!payment.journalEntryId || (cheque?.clearedJvId && cheque.clearedJvId !== payment.journalEntryId))
        throw conflict("Original payment posting is missing or inconsistent. Reconcile before voiding.");
      // Use the recorded clearing entry, never an unrelated invoice journal.
      const origJv = await tx.journalEntry.findFirst({
        where: { id: payment.journalEntryId, status:"POSTED", ...(cheque ? {
          referenceType:"PDC_CLEAR",referenceId:cheque.id, ...(cheque.clearedJvId ? {id:cheque.clearedJvId}:{})
        } : {referenceType:"PAYMENT",referenceId:payment.id}) },
        include: { lines: { include: { account: true } } },
        orderBy: { createdAt: "desc" },
      });

      if (!origJv || !origJv.lines.length || origJv.totalDebit !== payment.amount || origJv.totalCredit !== payment.amount) throw conflict("Original payment posting is missing.");
      if (await tx.bankReconciliationLine.findFirst({where:{journalEntryId:origJv.id,isMatched:true}}))
        throw conflict("Remove the bank reconciliation match before voiding.");
      if (cheque) await tx.postDatedCheque.update({where:{id:cheque.id,status:"CLEARED",paymentId:payment.id},
        data:{status:"DEPOSITED",paymentId:null,clearedJvId:null}});
      let reversalJv: any = null;
      if (origJv && origJv.lines.length > 0) {
        const revCode = await AccountingAutomationService.generateJvCode("JV-PAY-VOID", tx);
        reversalJv = await postJournalEntry(tx, {
          code: revCode,
          entryDate: reversalDate,
          description: `Void/Reversal of Payment ${payment.code} (${payment.invoice.code}) — ${reason}`,
          referenceType: "REVERSAL",
          referenceId: payment.id,
          lines: origJv.lines.map((l) => ({
            accountId: l.accountId,
            debit: roundHalala(l.credit),
            credit: roundHalala(l.debit),
            description: `Reversal: ${l.description || payment.code}`,
          })),
          actor: actor || role,
        });

        await tx.journalEntry.update({
          where: { id: origJv.id },
          data: { status: "REVERSED" },
        });
      }

      // Restore bank account balance
      if (payment.bankAccountId) {
        await tx.bankAccount.update({
          where: { id: payment.bankAccountId },
          data: { currentBalance: { decrement: payment.amount } },
        });
      }

      // Mark payment VOIDED
      const voidedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "VOIDED",
          reversedById: actor?.id || null,
          reversedAt: reversalDate,
          reversalJournalEntryId: reversalJv?.id || null,
          reversalReason: reason,
        },
      });

      // Recalculate invoice paid total & status
      const remainingPayments = await tx.payment.findMany({
        where: { invoiceId: payment.invoiceId, status: { not: "VOIDED" } },
      });
      const remainingPaid = roundHalala(remainingPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
      const notes = await tx.financeInvoice.findMany({where:{originalInvoiceId:payment.invoiceId,isIssued:true,status:{not:"CANCELLED"}}});
      const gross = (row:typeof payment.invoice) => Number(row.grossAmount ?? (row.amount+row.vatAmount));
      const due = roundHalala(gross(payment.invoice)+notes.reduce((total,n)=>total+(n.invoiceTypeCode==="381"?-1:1)*gross(n),0));
      const restoredStatus = ["CANCELLED","CREDITED","FULLY_CREDITED"].includes(payment.invoice.status)
        ? payment.invoice.status : due<=0 ? "CREDITED" : remainingPaid>=due ? "PAID" : remainingPaid>0 ? "PARTIAL" : "UNPAID";

      const updatedInvoice = await tx.financeInvoice.update({
        where: { id: payment.invoiceId },
        data: { status: restoredStatus },
      });

      await logAudit(
        "VOID",
        "Payment",
        payment.id,
        `Voided payment ${payment.code} (SAR ${payment.amount.toFixed(2)}) on invoice ${payment.invoice.code}; restored status to ${restoredStatus}; reason: ${reason}`,
        actor || role,
        tx
      );

      return {
        payment: voidedPayment,
        invoice: updatedInvoice,
        reversalJournalEntry: reversalJv,
        restoredBalanceDue: roundHalala(Math.max(0, due - remainingPaid)),
      };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    if (!(e.httpStatus >= 400 && e.httpStatus < 500)) return sendServerError(res, req, e, "Request failed");
    sendRouteError(res, req, e, e?.httpStatus, "Failed to void payment", () => ({ error: e.message || "Failed to void payment", ...(e.code ? { code: e.code } : {}) }));
  }
});

router.get("/journal-entries", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const include = {
      lines: {
        include: {
          account: true,
        },
      },
    };

    const { paginated, page, pageSize, skip } = parseOptionalPagination(req.query);
    if (paginated) {
      const [total, items] = await Promise.all([
        prisma.journalEntry.count(),
        prisma.journalEntry.findMany({
          include,
          orderBy: { entryDate: "desc" },
          skip,
          take: pageSize,
        }),
      ]);
      return res.json({ items: maskEntity(items, role), total, page, pageSize });
    }

    const entries = await prisma.journalEntry.findMany({
      include,
      orderBy: { entryDate: "desc" },
      take: 100,
    });

    res.json(maskEntity(entries, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch Journal Entries");
  }
});

router.post("/journal-entries", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { description, lines, referenceType, referenceId, entryDate } = req.body;
    if (!description || !Array.isArray(lines) || lines.length < 2) {
      return res.status(400).json({ error: "Journal entry must have a description and at least two line items." });
    }
    const parsedEntryDate = entryDate ? new Date(entryDate) : new Date();
    if (Number.isNaN(parsedEntryDate.getTime())) {
      return res.status(400).json({ error: "Invalid entryDate provided." });
    }

    const roundH = (v: number) => Math.round(((Number(v) || 0) + Number.EPSILON) * 100) / 100;
    let totalDebit = 0;
    let totalCredit = 0;
    for (const line of lines) {
      const d = roundH(line.debit || 0);
      const c = roundH(line.credit || 0);
      if (d < 0 || c < 0) {
        return res.status(400).json({ error: "Debit and credit amounts cannot be negative." });
      }
      if (d > 0 && c > 0) {
        return res.status(400).json({ error: "A single journal entry line cannot have both debit and credit amounts." });
      }
      if (d === 0 && c === 0) {
        return res.status(400).json({ error: "Journal entry line must specify either a debit or a credit amount." });
      }
      totalDebit = roundH(totalDebit + d);
      totalCredit = roundH(totalCredit + c);
    }

    totalDebit = roundH(totalDebit);
    totalCredit = roundH(totalCredit);

    if (Math.abs(totalDebit - totalCredit) >= 0.001) {
      return res.status(400).json({
        error: "Unbalanced journal voucher. Total debit must strictly equal total credit.",
        code: "UNBALANCED_JOURNAL_ENTRY",
        totalDebit,
        totalCredit,
        discrepancy: roundH(Math.abs(totalDebit - totalCredit)),
      });
    }

    const RESERVED_REF_TYPES = [
      "INVOICE",
      "GRN",
      "PAYROLL_BATCH",
      "PAYMENT",
      "VENDOR_BILL",
      "CUSTOMER_REFUND",
      "POS_SALE",
      "POS_COGS",
      "REVERSAL",
      "FISCAL_CLOSE",
    ];
    const sanitizedRefType = referenceType ? String(referenceType).trim().toUpperCase() : "MANUAL";
    if (RESERVED_REF_TYPES.includes(sanitizedRefType) || !["MANUAL","ADJUSTMENT"].includes(sanitizedRefType)) {
      return res.status(400).json({
        error: `Reference type '${sanitizedRefType}' is reserved for automated sub-ledger postings. Use 'MANUAL' or 'ADJUSTMENT'.`,
        code: "RESERVED_REFERENCE_TYPE",
      });
    }

    const CONTROL_ACCOUNT_CODES = new Set(["1010", "1025", "1200", "2010", "2050", "1300"]);
    const accountIds = Array.from(new Set(lines.map((l: any) => String(l.accountId || "")).filter(Boolean)));
    if (accountIds.length === 0) {
      return res.status(400).json({ error: "Each journal line must reference a valid accountId." });
    }
    const existingAccounts = await prisma.account.findMany({
      where: { id: { in: accountIds } },
    });
    const accountMap = new Map(existingAccounts.map((a) => [a.id, a]));
    for (const line of lines) {
      const acc = accountMap.get(String(line.accountId || ""));
      if (!acc) {
        return res.status(400).json({ error: `Account '${line.accountId}' does not exist in the Chart of Accounts.` });
      }
      if (!acc.isActive) {
        return res.status(400).json({ error: `Account '${acc.code} - ${acc.name}' is inactive.` });
      }
      if (CONTROL_ACCOUNT_CODES.has(acc.code) || acc.isControl) {
        return res.status(400).json({
          error: `Control account '${acc.code} - ${acc.name}' cannot be posted via MANUAL journal entries. Use the appropriate sub-ledger module.`,
          code: "CONTROL_ACCOUNT_MANUAL_POSTING_BLOCKED",
        });
      }
    }

    const code = await AccountingAutomationService.generateJvCode("JV");

    const entry = await withSerializableTransaction(async (tx) => {
      return postJournalEntry(tx, {
        code,
        entryDate: parsedEntryDate,
        description,
        referenceType: sanitizedRefType,
        referenceId: referenceId || null,
        lines: lines.map((l: any) => ({
          accountId: l.accountId,
          debit: roundH(l.debit || 0),
          credit: roundH(l.credit || 0),
          description: l.description || null,
        })),
        forbidControlAccounts: true,
        actor: (req as any).user || role,
        auditDetails: `Created balanced manual journal voucher ${code} (SR ${totalDebit.toLocaleString()})`,
      });
    });

    res.status(201).json(maskEntity(entry, role));
  } catch (e: any) {
    if (e?.httpStatus && e.httpStatus >= 400 && e.httpStatus < 500) {
      return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to create Journal Entry");
  }
});

// --- Chart of Accounts CRUD ---
router.post("/accounts", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { code, name, nameAr, type, category, currency } = req.body;
    const cleanCode = String(code || "").trim();
    const cleanName = String(name || "").trim();
    const cleanType = String(type || "").trim().toUpperCase();
    const allowedTypes = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"];
    if (!cleanCode || !cleanName || !allowedTypes.includes(cleanType)) {
      return res.status(400).json({
        error: `Account code, name, and valid type (${allowedTypes.join(", ")}) are required.`,
      });
    }

    const existing = await prisma.account.findUnique({ where: { code: cleanCode } });
    if (existing) {
      return res.status(409).json({ error: `Account code '${cleanCode}' already exists.` });
    }

    const account = await prisma.account.create({
      data: {
        code: cleanCode,
        name: cleanName,
        nameAr: nameAr && String(nameAr).trim() ? String(nameAr).trim() : cleanName,
        type: cleanType,
        category: String(category || cleanType).trim().toUpperCase(),
        currency: String(currency || "SAR").trim().toUpperCase(),
        balance: 0,
        isActive: true,
      },
    });

    await logAudit("CREATE", "Account", account.id, `Created GL Account ${account.code} - ${account.name} (${account.type})`, user || role);
    res.status(201).json(maskEntity(account, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create GL Account");
  }
});

router.put("/accounts/:id", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { name, nameAr, category, isActive } = req.body;
    if (isActive !== undefined && typeof isActive !== "boolean") {
      return res.status(400).json({ error: "isActive must be a boolean." });
    }
    const updated = await withSerializableTransaction(async (tx) => {
      // Serialize balance validation with ledger postings to this account.
      const locked = await tx.account.updateMany({ where: { id: req.params.id }, data: { balance: { increment: 0 } } });
      if (!locked.count) throw Object.assign(new Error("GL Account not found"), { httpStatus: 404 });
      const existing = await tx.account.findUniqueOrThrow({ where: { id: req.params.id } });
      const controlAccounts = new Set(["1010", "1200", "2010", "2050", "4010", "5010"]);
      if (isActive === false && controlAccounts.has(existing.code) && Math.abs(roundHalala(existing.balance)) > 0) {
        throw Object.assign(new Error(`Cannot deactivate control account ${existing.code} while it carries a non-zero balance.`), {
          httpStatus: 400, code: "CORE_ACCOUNT_NONZERO_BALANCE",
        });
      }
      const account = await tx.account.update({
        where: { id: existing.id },
        data: {
          ...(name !== undefined ? { name: String(name).trim() } : {}),
          ...(nameAr !== undefined && String(nameAr).trim() ? { nameAr: String(nameAr).trim() } : {}),
          ...(category !== undefined ? { category: String(category).trim().toUpperCase() } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
        },
      });
      await logAudit("UPDATE", "Account", account.id, `Updated GL Account ${account.code} - ${account.name} (active=${account.isActive})`, user || role, tx);
      return account;
    });
    res.json(maskEntity(updated, role));
  } catch (e: any) {
    if (!(e.httpStatus >= 400 && e.httpStatus < 500)) return sendServerError(res, req, e, "Request failed");
    sendRouteError(res, req, e, e?.httpStatus, "Failed to update GL Account", () => ({ error: "Failed to update GL Account", message: e.message, ...(e.code ? { code: e.code } : {}) }));
  }
});

// --- Journal Entry Reversal (Contra JV) ---
router.post("/journal-entries/:id/reverse", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const reason = String(req.body?.reason || "").trim();
    if (!reason) {
      return res.status(400).json({ error: "A reversal reason is required for audit compliance." });
    }

    const revCode = await AccountingAutomationService.generateJvCode("JV-REV");

    const result = await withSerializableTransaction(async (tx) => {
      const original = await tx.journalEntry.findUnique({
        where: { id: req.params.id },
        include: { lines: { include: { account: true } } },
      });
      if (!original) {
        const err: any = new Error("Journal Entry not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (original.status === "REVERSED") {
        const err: any = new Error(`Journal Entry ${original.code} has already been reversed.`);
        err.httpStatus = 409;
        throw err;
      }
      if (String(original.referenceType || "").toUpperCase() !== "MANUAL") {
        const err: any = new Error(`Journal Entry ${original.code} (${original.referenceType}) cannot be reversed directly.`);
        err.httpStatus = 400;
        throw err;
      }

      const reversalDate = new Date();
      const contraEntry = await postJournalEntry(tx, {
        code: revCode,
        entryDate: reversalDate,
        description: `Reversal of ${original.code}: ${reason}`,
        referenceType: "REVERSAL",
        referenceId: original.id,
        lines: original.lines.map((ln) => ({
          accountId: ln.accountId,
          debit: roundHalala(ln.credit),
          credit: roundHalala(ln.debit),
          description: `Contra of ${original.code}: ${ln.description || ""}`.trim(),
        })),
        actor: user || role,
      });

      await tx.journalEntry.update({
        where: { id: original.id },
        data: { status: "REVERSED" },
      });

      await logAudit(
        "UPDATE",
        "JournalEntry",
        original.id,
        `Reversed Journal Entry ${original.code} via contra voucher ${contraEntry.code}. Reason: ${reason}`,
        user || role,
        tx
      );

      return { originalId: original.id, originalCode: original.code, reversalEntry: contraEntry };
    });

    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    if (!(e.httpStatus >= 400 && e.httpStatus < 500)) return sendServerError(res, req, e, "Request failed");
    sendRouteError(res, req, e, e?.httpStatus, "Failed to reverse journal entry", () => ({ error: e.message || "Failed to reverse journal entry" }));
  }
});

// --- Official General Ledger Financial Statements (Trial Balance, P&L, Balance Sheet, Cash Flow, VAT/Zakat) ---

function parseStatementDateRange(query: any): { startDate: Date | null; endDate: Date | null } {
  const startDate = query.startDate ? new Date(String(query.startDate)) : null;
  const endDate = query.endDate ? new Date(String(query.endDate)) : null;
  if (endDate && !Number.isNaN(endDate.getTime())) {
    endDate.setUTCHours(23, 59, 59, 999);
  }
  return {
    startDate: startDate && !Number.isNaN(startDate.getTime()) ? startDate : null,
    endDate: endDate && !Number.isNaN(endDate.getTime()) ? endDate : null,
  };
}

router.get("/statements/trial-balance", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const bounded = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (bounded.error) {
      return res.status(400).json({ error: bounded.error });
    }
    const { startDate, endDate } = bounded;
    const entryDateFilter: any = {};
    if (startDate) entryDateFilter.gte = startDate;
    if (endDate) entryDateFilter.lte = endDate;

    const [accounts, groupedLines] = await Promise.all([
      prisma.account.findMany({
        orderBy: [{ code: "asc" }, { id: "asc" }],
        take: 1000,
      }),
      prisma.journalEntryLine.groupBy({
        by: ["accountId"],
        where: {
          journalEntry: {
            status: { in: ["POSTED", "REVERSED"] },
            ...(Object.keys(entryDateFilter).length > 0 ? { entryDate: entryDateFilter } : {}),
          },
        },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const sumsByAccount = new Map(groupedLines.map((g) => [g.accountId, g._sum]));

    let totalDebits = 0;
    let totalCredits = 0;
    let totalDebitBalance = 0;
    let totalCreditBalance = 0;

    const rows = accounts.map((acc) => {
      const sums = sumsByAccount.get(acc.id);
      const periodDebit = roundHalala(Number(sums?.debit || 0));
      const periodCredit = roundHalala(Number(sums?.credit || 0));
      const net = roundHalala(periodDebit - periodCredit);
      const debitBalance = net > 0 ? net : 0;
      const creditBalance = net < 0 ? Math.abs(net) : 0;

      totalDebits = roundHalala(totalDebits + periodDebit);
      totalCredits = roundHalala(totalCredits + periodCredit);
      totalDebitBalance = roundHalala(totalDebitBalance + debitBalance);
      totalCreditBalance = roundHalala(totalCreditBalance + creditBalance);

      return {
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        nameAr: acc.nameAr,
        type: acc.type,
        category: acc.category,
        periodDebit,
        periodCredit,
        debitBalance,
        creditBalance,
      };
    });

    res.json(
      maskEntity(
        {
          statement: "TRIAL_BALANCE",
          currency: "SAR",
          startDate: startDate?.toISOString() || null,
          endDate: endDate?.toISOString() || null,
          rows,
          totals: {
            periodDebit: totalDebits,
            periodCredit: totalCredits,
            debitBalance: totalDebitBalance,
            creditBalance: totalCreditBalance,
            isBalanced: Math.abs(totalDebitBalance - totalCreditBalance) < 0.01,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate Trial Balance");
  }
});

router.get("/statements/profit-loss", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const bounded = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (bounded.error) {
      return res.status(400).json({ error: bounded.error });
    }
    const { startDate, endDate } = bounded;
    const entryDateFilter: any = {};
    if (startDate) entryDateFilter.gte = startDate;
    if (endDate) entryDateFilter.lte = endDate;

    const accounts = await prisma.account.findMany({
      where: { type: { in: ["REVENUE", "EXPENSE"] } },
      orderBy: [{ code: "asc" }, { id: "asc" }],
      take: 1000,
    });
    const accountIds = accounts.map((a) => a.id);
    const groupedLines = accountIds.length > 0
      ? await prisma.journalEntryLine.groupBy({
          by: ["accountId"],
          where: {
            accountId: { in: accountIds },
            journalEntry: {
              status: { in: ["POSTED", "REVERSED"] },
              referenceType: { not: "FISCAL_CLOSE" },
              ...(Object.keys(entryDateFilter).length > 0 ? { entryDate: entryDateFilter } : {}),
            },
          },
          _sum: { debit: true, credit: true },
        })
      : [];
    const sumsByAccount = new Map(groupedLines.map((g) => [g.accountId, g._sum]));

    const revenues: any[] = [];
    const cogs: any[] = [];
    const operatingExpenses: any[] = [];

    for (const acc of accounts) {
      const sums = sumsByAccount.get(acc.id);
      const dr = roundHalala(Number(sums?.debit || 0));
      const cr = roundHalala(Number(sums?.credit || 0));
      const amount = acc.type === "REVENUE" ? roundHalala(cr - dr) : roundHalala(dr - cr);
      const item = { accountId: acc.id, code: acc.code, name: acc.name, nameAr: acc.nameAr, category: acc.category, amount };
      if (acc.type === "REVENUE") {
        revenues.push(item);
      } else if (String(acc.category || "").toUpperCase() === "COGS") {
        cogs.push(item);
      } else {
        operatingExpenses.push(item);
      }
    }

    const totalRevenue = roundHalala(revenues.reduce((s, r) => s + r.amount, 0));
    const totalCogs = roundHalala(cogs.reduce((s, c) => s + c.amount, 0));
    const grossProfit = roundHalala(totalRevenue - totalCogs);
    const totalOperatingExpenses = roundHalala(operatingExpenses.reduce((s, e) => s + e.amount, 0));
    const netIncome = roundHalala(grossProfit - totalOperatingExpenses);
    const grossMarginPct = totalRevenue > 0 ? Number(((grossProfit / totalRevenue) * 100).toFixed(2)) : 0;
    const netMarginPct = totalRevenue > 0 ? Number(((netIncome / totalRevenue) * 100).toFixed(2)) : 0;

    res.json(
      maskEntity(
        {
          statement: "PROFIT_AND_LOSS",
          currency: "SAR",
          startDate: startDate?.toISOString() || null,
          endDate: endDate?.toISOString() || null,
          revenues,
          cogs,
          operatingExpenses,
          summary: {
            totalRevenue,
            totalCogs,
            grossProfit,
            totalOperatingExpenses,
            netIncome,
            grossMarginPct,
            netMarginPct,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate Profit & Loss Statement");
  }
});

router.get("/statements/balance-sheet", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const bounded = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (bounded.error) {
      return res.status(400).json({ error: bounded.error });
    }
    const { endDate } = bounded;
    const [accounts, groupedLines] = await Promise.all([
      prisma.account.findMany({
        orderBy: [{ code: "asc" }, { id: "asc" }],
        take: 1000,
      }),
      prisma.journalEntryLine.groupBy({
        by: ["accountId"],
        where: {
          journalEntry: {
            status: { in: ["POSTED", "REVERSED"] },
            ...(endDate ? { entryDate: { lte: endDate } } : {}),
          },
        },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const sumsByAccount = new Map(groupedLines.map((g) => [g.accountId, g._sum]));

    const assets: any[] = [];
    const liabilities: any[] = [];
    const equity: any[] = [];
    let currentNetIncome = 0;

    for (const acc of accounts) {
      const sums = sumsByAccount.get(acc.id);
      const dr = roundHalala(Number(sums?.debit || 0));
      const cr = roundHalala(Number(sums?.credit || 0));
      if (acc.type === "ASSET") {
        assets.push({ accountId: acc.id, code: acc.code, name: acc.name, nameAr: acc.nameAr, category: acc.category, balance: roundHalala(dr - cr) });
      } else if (acc.type === "LIABILITY") {
        liabilities.push({ accountId: acc.id, code: acc.code, name: acc.name, nameAr: acc.nameAr, category: acc.category, balance: roundHalala(cr - dr) });
      } else if (acc.type === "EQUITY") {
        equity.push({ accountId: acc.id, code: acc.code, name: acc.name, nameAr: acc.nameAr, category: acc.category, balance: roundHalala(cr - dr) });
      } else if (acc.type === "REVENUE") {
        currentNetIncome = roundHalala(currentNetIncome + (cr - dr));
      } else if (acc.type === "EXPENSE") {
        currentNetIncome = roundHalala(currentNetIncome - (dr - cr));
      }
    }

    const totalAssets = roundHalala(assets.reduce((s, a) => s + a.balance, 0));
    const totalLiabilities = roundHalala(liabilities.reduce((s, l) => s + l.balance, 0));
    const totalEquityBeforeEarnings = roundHalala(equity.reduce((s, e) => s + e.balance, 0));
    const totalEquity = roundHalala(totalEquityBeforeEarnings + currentNetIncome);
    const totalLiabilitiesAndEquity = roundHalala(totalLiabilities + totalEquity);

    res.json(
      maskEntity(
        {
          statement: "BALANCE_SHEET",
          currency: "SAR",
          asOfDate: (endDate || new Date()).toISOString(),
          assets,
          liabilities,
          equity,
          currentPeriodNetIncome: currentNetIncome,
          summary: {
            totalAssets,
            totalLiabilities,
            totalEquity,
            totalLiabilitiesAndEquity,
            isBalanced: Math.abs(totalAssets - totalLiabilitiesAndEquity) < 0.01,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate Balance Sheet");
  }
});

router.get("/statements/cash-flow", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const bounded = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (bounded.error) {
      return res.status(400).json({ error: bounded.error });
    }
    const { startDate, endDate } = bounded;
    const cashAccounts = await prisma.account.findMany({
      where: {
        type: "ASSET",
        OR: [{ code: { startsWith: "101" } }, { name: { contains: "Cash" } }, { name: { contains: "Bank" } }],
      },
      orderBy: [{ code: "asc" }, { id: "asc" }],
      take: 500,
    });
    const cashIds = cashAccounts.map((a) => a.id);

    const entryDateFilter: any = {};
    if (startDate) entryDateFilter.gte = startDate;
    if (endDate) entryDateFilter.lte = endDate;

    const groupedByEntry = cashIds.length > 0
      ? await prisma.journalEntryLine.groupBy({
          by: ["journalEntryId"],
          where: {
            accountId: { in: cashIds },
            journalEntry: {
              status: { in: ["POSTED", "REVERSED"] },
              ...(Object.keys(entryDateFilter).length > 0 ? { entryDate: entryDateFilter } : {}),
            },
          },
          _sum: { debit: true, credit: true },
          _count: { _all: true },
        })
      : [];

    const entryIds = groupedByEntry.map((g) => g.journalEntryId);
    const refTypeById = new Map<string, string>();
    for (let i = 0; i < entryIds.length; i += 500) {
      const chunk = entryIds.slice(i, i + 500);
      const entries = await prisma.journalEntry.findMany({
        where: { id: { in: chunk } },
        select: { id: true, referenceType: true },
        take: 500,
      });
      for (const e of entries) {
        refTypeById.set(e.id, String(e.referenceType || "MANUAL").toUpperCase());
      }
    }

    let operatingInflows = 0;
    let operatingOutflows = 0;
    let investingNet = 0;
    let financingNet = 0;
    let transactionCount = 0;

    for (const grp of groupedByEntry) {
      transactionCount += grp._count._all;
      const refType = refTypeById.get(grp.journalEntryId) || "MANUAL";
      const inflow = roundHalala(Number(grp._sum.debit || 0));
      const outflow = roundHalala(Number(grp._sum.credit || 0));
      if (["PAYMENT", "INVOICE", "PAYROLL_BATCH", "VENDOR_BILL_PAYMENT", "VENDOR_BILL"].includes(refType)) {
        operatingInflows = roundHalala(operatingInflows + inflow);
        operatingOutflows = roundHalala(operatingOutflows + outflow);
      } else if (refType.includes("INVEST") || refType.includes("ASSET")) {
        investingNet = roundHalala(investingNet + inflow - outflow);
      } else if (refType.includes("FINANC") || refType.includes("LOAN") || refType.includes("EQUITY")) {
        financingNet = roundHalala(financingNet + inflow - outflow);
      } else {
        operatingInflows = roundHalala(operatingInflows + inflow);
        operatingOutflows = roundHalala(operatingOutflows + outflow);
      }
    }

    const operatingNet = roundHalala(operatingInflows - operatingOutflows);
    const netChangeInCash = roundHalala(operatingNet + investingNet + financingNet);
    const closingCashBalance = roundHalala(cashAccounts.reduce((s, a) => s + Number(a.balance || 0), 0));

    res.json(
      maskEntity(
        {
          statement: "CASH_FLOW",
          currency: "SAR",
          startDate: startDate?.toISOString() || null,
          endDate: endDate?.toISOString() || null,
          operating: { inflows: operatingInflows, outflows: operatingOutflows, net: operatingNet },
          investing: { net: investingNet },
          financing: { net: financingNet },
          summary: {
            netChangeInCash,
            closingCashBalance,
            transactionCount,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate Cash Flow Statement");
  }
});

router.get("/statements/vat-return", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const bounded = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (bounded.error) {
      return res.status(400).json({ error: bounded.error });
    }
    const { startDate, endDate } = bounded;
    const dateFilter: any = {};
    if (startDate) dateFilter.gte = startDate;
    if (endDate) dateFilter.lte = endDate;

    const invWhere: any = {
      isIssued: true,
      status: { not: "CANCELLED" },
      ...(Object.keys(dateFilter).length > 0
        ? {
            OR: [
              { zatcaSubmittedAt: dateFilter },
              { zatcaSubmittedAt: null, createdAt: dateFilter },
            ],
          }
        : {}),
    };
    const billWhere: any = {
      status: { in: ["APPROVED", "PAID"] },
      ...(Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : {}),
    };

    const [invoiceGroups, nullVatInvoiceGroups, billAgg, accounts, periodLineGroups, activeWhtCodes] = await Promise.all([
      prisma.financeInvoice.groupBy({
        by: ["invoiceTypeCode"],
        where: invWhere,
        _sum: { amount: true, vatAmount: true },
        _count: { _all: true },
      }),
      prisma.financeInvoice.groupBy({
        by: ["invoiceTypeCode"],
        where: { ...invWhere, vatAmount: null },
        _sum: { amount: true },
      }),
      prisma.vendorBill.aggregate({
        where: billWhere,
        _sum: { subtotal: true, vatAmount: true },
        _count: { _all: true },
      }),
      prisma.account.findMany({
        orderBy: [{ code: "asc" }, { id: "asc" }],
        take: 1000,
      }),
      prisma.journalEntryLine.groupBy({
        by: ["accountId"],
        where: {
          journalEntry: {
            status: { in: ["POSTED", "REVERSED"] },
            ...(Object.keys(dateFilter).length > 0 ? { entryDate: dateFilter } : {}),
          },
        },
        _sum: { debit: true, credit: true },
      }),
      prisma.taxCode.findMany({
        where: { taxType: "WHT", isActive: true },
        orderBy: [{ code: "asc" }, { id: "asc" }],
        take: 500,
      }),
    ]);

    const nullVatAmountByType = new Map(
      nullVatInvoiceGroups.map((g) => [String(g.invoiceTypeCode || "388"), Number(g._sum.amount || 0)])
    );
    let issuedInvoiceCount = 0;
    let standardRatedSales = 0;
    let outputVat = 0;
    for (const grp of invoiceGroups) {
      const code = String(grp.invoiceTypeCode || "388");
      const sign = code === "381" ? -1 : 1;
      issuedInvoiceCount += grp._count._all;
      standardRatedSales = roundHalala(standardRatedSales + sign * Number(grp._sum.amount || 0));
      const fallbackVat = roundHalala((nullVatAmountByType.get(code) || 0) * 0.15);
      outputVat = roundHalala(outputVat + sign * (Number(grp._sum.vatAmount || 0) + fallbackVat));
    }

    const standardRatedPurchases = roundHalala(Number(billAgg._sum.subtotal || 0));
    const inputVatFromBills = roundHalala(Number(billAgg._sum.vatAmount || 0));
    const approvedVendorBillCount = billAgg._count._all;

    const periodSumsByAcc = new Map(periodLineGroups.map((g) => [g.accountId, g._sum]));

    // Also inspect GL account 1050 (VAT Input) in case manual VAT adjustments were posted
    const vatInputAcc = accounts.find((a) => a.code === "1050");
    const vatInputSums = vatInputAcc ? periodSumsByAcc.get(vatInputAcc.id) : undefined;
    const glInputVat = vatInputSums
      ? roundHalala(Number(vatInputSums.debit || 0) - Number(vatInputSums.credit || 0))
      : 0;
    const inputVat = Math.max(inputVatFromBills, glInputVat);
    const netVatPayable = roundHalala(outputVat - inputVat);

    // Saudi Zakat Provision Estimate (2.5% of positive Zakatable base: Cumulative Equity through endDate + Period Net Profit)
    const equityAccountIds = accounts.filter((a) => a.type === "EQUITY").map((a) => a.id);
    const equityLineGroups = equityAccountIds.length > 0
      ? await prisma.journalEntryLine.groupBy({
          by: ["accountId"],
          where: {
            accountId: { in: equityAccountIds },
            journalEntry: {
              status: { in: ["POSTED", "REVERSED"] },
              ...(dateFilter.lte ? { entryDate: { lte: dateFilter.lte } } : {}),
            },
          },
          _sum: { debit: true, credit: true },
        })
      : [];
    let equityBase = 0;
    for (const eqGrp of equityLineGroups) {
      equityBase += Number(eqGrp._sum.credit || 0) - Number(eqGrp._sum.debit || 0);
    }
    let netProfitBase = 0;
    for (const acc of accounts) {
      const sums = periodSumsByAcc.get(acc.id);
      if (!sums) continue;
      const dr = Number(sums.debit || 0);
      const cr = Number(sums.credit || 0);
      if (acc.type === "REVENUE") netProfitBase += cr - dr;
      if (acc.type === "EXPENSE") netProfitBase -= dr - cr;
    }
    const zakatableBase = roundHalala(Math.max(0, equityBase + netProfitBase));
    const estimatedZakatProvision = roundHalala(zakatableBase * 0.025);

    const whtGlCodes = new Set(
      activeWhtCodes
        .map((tc) => tc.glAccountCode)
        .filter((c): c is string => Boolean(c && c.trim()))
    );
    const whtAccountIds = accounts.filter((a) => whtGlCodes.has(a.code)).map((a) => a.id);
    let totalWhtPayable = 0;
    for (const accId of whtAccountIds) {
      const sums = periodSumsByAcc.get(accId);
      if (!sums) continue;
      totalWhtPayable = roundHalala(totalWhtPayable + (Number(sums.credit || 0) - Number(sums.debit || 0)));
    }
    totalWhtPayable = roundHalala(Math.max(0, totalWhtPayable));

    const whtEntryGroups = whtAccountIds.length > 0
      ? await prisma.journalEntryLine.groupBy({
          by: ["journalEntryId"],
          where: {
            accountId: { in: whtAccountIds },
            credit: { gt: 0 },
            journalEntry: {
              status: { in: ["POSTED", "REVERSED"] },
              ...(Object.keys(dateFilter).length > 0 ? { entryDate: dateFilter } : {}),
            },
          },
          _count: { _all: true },
        })
      : [];

    res.json(
      maskEntity(
        {
          statement: "ZATCA_VAT_RETURN",
          currency: "SAR",
          startDate: startDate?.toISOString() || null,
          endDate: endDate?.toISOString() || null,
          vat: {
            issuedInvoiceCount,
            approvedVendorBillCount,
            standardRatedSales,
            outputVat,
            standardRatedPurchases,
            inputVat,
            netVatPayable,
            position: netVatPayable >= 0 ? "PAYABLE_TO_ZATCA" : "REFUNDABLE_CREDIT",
          },
          zakat: {
            rate: 0.025,
            zakatableBase,
            estimatedProvision: estimatedZakatProvision,
          },
          wht: {
            note: "Withholding Tax (5%–20%) applies to cross-border non-resident vendor services.",
            applicableVendorsCount: whtEntryGroups.length,
            totalWhtPayable,
          },
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate VAT Return & Zakat report");
  }
});

router.get("/journal-balance-exceptions", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied: finance:view permission required." });
    }

    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "";
    const where =
      statusFilter === "unresolved"
        ? { resolvedAt: null }
        : statusFilter === "resolved"
        ? { resolvedAt: { not: null } }
        : undefined;

    const [rawRows, total] = await Promise.all([
      prisma.journalBalanceException.findMany({
        where,
        orderBy: [{ detectedAt: "desc" }, { journalEntryId: "desc" }],
        take: pagination.take,
        ...(pagination.cursor
          ? { cursor: { journalEntryId: pagination.cursor.id }, skip: 1 }
          : {}),
      }),
      prisma.journalBalanceException.count({ where }),
    ]);

    const entryIds = rawRows.map((r) => r.journalEntryId);
    const entries =
      entryIds.length > 0
        ? await prisma.journalEntry.findMany({
            where: { id: { in: entryIds } },
            select: { id: true, code: true, entryDate: true, status: true, description: true },
          })
        : [];
    const entryMap = new Map(entries.map((e) => [e.id, e]));

    const nowMs = Date.now();
    const enriched = rawRows.map((row) => {
      const entry = entryMap.get(row.journalEntryId);
      const totalDebit = roundHalala(Number(row.totalDebit || 0));
      const totalCredit = roundHalala(Number(row.totalCredit || 0));
      const detectedMs = row.detectedAt ? new Date(row.detectedAt).getTime() : nowMs;
      const ageDays = Math.max(0, Math.floor((nowMs - detectedMs) / (24 * 60 * 60 * 1000)));
      return {
        id: row.journalEntryId,
        journalEntryId: row.journalEntryId,
        code: row.code || entry?.code || null,
        entryDate: entry?.entryDate || null,
        entryStatus: entry?.status || null,
        description: entry?.description || null,
        totalDebit,
        totalCredit,
        difference: roundHalala(totalDebit - totalCredit),
        lineCount: row.lineCount,
        detectedAt: row.detectedAt,
        ageDays,
        resolvedAt: row.resolvedAt,
        resolvedById: row.resolvedById,
        resolutionNote: row.resolutionNote,
      };
    });

    const { items } = applyPaginationHeaders(res, enriched, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list journal balance exceptions");
  }
});

const JOURNAL_EXCEPTION_ADMIN_ROLES = new Set(["Admin", "System Admin"]);
const JOURNAL_EXCEPTION_SYSTEM_ACTORS = new Set(["system", "system_cron", "anonymous", ""]);

const journalExceptionNoteSchema = z
  .object({
    note: z
      .string()
      .transform((val) => val.trim())
      .refine((val) => val.length >= 10 && val.length <= 1000, {
        message: "note must be between 10 and 1000 characters after trimming.",
      }),
  })
  .strict();

function isAdminUserRole(role: unknown): boolean {
  return typeof role === "string" && JOURNAL_EXCEPTION_ADMIN_ROLES.has(role);
}

async function resolveJournalEntryCreatorId(tx: any, journalEntryId: string, entry: any): Promise<string | null> {
  if (entry && typeof entry.createdById === "string" && entry.createdById.trim()) {
    const id = entry.createdById.trim();
    if (!JOURNAL_EXCEPTION_SYSTEM_ACTORS.has(id.toLowerCase())) {
      return id;
    }
  }

  const creationAudit = await tx.auditLog.findFirst({
    where: {
      entity: "JournalEntry",
      entityId: journalEntryId,
      action: { in: ["CREATE", "POST", "CREATE_JOURNAL", "JOURNAL_CREATED"] },
    },
    orderBy: { createdAt: "asc" },
    select: { actorId: true },
  });

  const auditRecord =
    creationAudit ||
    (await tx.auditLog.findFirst({
      where: {
        entity: "JournalEntry",
        entityId: journalEntryId,
      },
      orderBy: { createdAt: "asc" },
      select: { actorId: true },
    }));

  const rawActorId = typeof auditRecord?.actorId === "string" ? auditRecord.actorId.trim() : "";
  if (rawActorId && !JOURNAL_EXCEPTION_SYSTEM_ACTORS.has(rawActorId.toLowerCase())) {
    return rawActorId;
  }
  return null;
}

router.post("/journal-balance-exceptions/:journalEntryId/resolve", async (req, res) => {
  try {
    const actor = (req as any).user;
    if (!actor?.id || !hasPermission(actor.role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: finance:approve permission required." });
    }

    const parsed = journalExceptionNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid request body: note must be a string between 10 and 1000 characters with no extra fields.",
        code: "INVALID_RESOLUTION_NOTE",
      });
    }
    const { note } = parsed.data;
    const journalEntryId = String(req.params.journalEntryId || "").trim();
    if (!journalEntryId) {
      return res.status(400).json({ error: "journalEntryId is required." });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const exception = await tx.journalBalanceException.findUnique({
        where: { journalEntryId },
      });
      if (!exception) {
        return { kind: "not_found" as const };
      }
      if (exception.resolvedAt !== null) {
        return { kind: "already_resolved" as const };
      }

      const entry = await tx.journalEntry.findUnique({
        where: { id: journalEntryId },
        include: { lines: true },
      });

      const creatorId = await resolveJournalEntryCreatorId(tx, journalEntryId, entry);
      if (creatorId) {
        if (creatorId === actor.id) {
          return { kind: "sod_self" as const };
        }
      } else if (!isAdminUserRole(actor.role)) {
        return { kind: "unknown_creator_admin_required" as const };
      }

      const lines = entry?.lines || [];
      const lineCount = lines.length;
      const totalDebit = roundHalala(lines.reduce((sum, l) => sum + Number(l.debit || 0), 0));
      const totalCredit = roundHalala(lines.reduce((sum, l) => sum + Number(l.credit || 0), 0));
      const difference = roundHalala(Math.abs(totalDebit - totalCredit));

      if (entry && entry.status === "POSTED" && (lineCount === 0 || difference > 0.005)) {
        return {
          kind: "still_unbalanced" as const,
          totalDebit,
          totalCredit,
          difference,
          lineCount,
          status: entry.status,
        };
      }

      const now = new Date();
      const updated = await tx.journalBalanceException.update({
        where: { journalEntryId },
        data: {
          resolvedAt: now,
          resolvedById: actor.id,
          resolutionNote: note,
        },
      });

      const entryCode = exception.code || entry?.code || journalEntryId;
      await logAudit(
        "RESOLVE_JOURNAL_BALANCE_EXCEPTION",
        "JournalBalanceException",
        journalEntryId,
        `Resolved journal balance exception for ${entryCode} (${journalEntryId}): ${note}`,
        actor,
        tx
      );

      return { kind: "resolved" as const, updated };
    });

    if (result.kind === "not_found") {
      return res.status(404).json({ error: "Journal balance exception not found.", code: "EXCEPTION_NOT_FOUND" });
    }
    if (result.kind === "already_resolved") {
      return res.status(409).json({
        error: "Journal balance exception is already resolved.",
        code: "EXCEPTION_ALREADY_RESOLVED",
      });
    }
    if (result.kind === "sod_self") {
      return res.status(403).json({
        error: "Separation of duties violation: the user who created the journal entry cannot resolve its exception.",
        code: "SOD_SELF_RESOLUTION_FORBIDDEN",
      });
    }
    if (result.kind === "unknown_creator_admin_required") {
      return res.status(403).json({
        error: "Journal entry creator is unknown; an Admin is required to resolve this exception.",
        code: "ADMIN_REQUIRED_UNKNOWN_CREATOR",
      });
    }
    if (result.kind === "still_unbalanced") {
      return res.status(409).json({
        error: "Correct or reverse the entry first.",
        code: "JOURNAL_ENTRY_STILL_UNBALANCED",
        totalDebit: result.totalDebit,
        totalCredit: result.totalCredit,
        difference: result.difference,
        lineCount: result.lineCount,
        status: result.status,
      });
    }

    return res.status(200).json(maskEntity(result.updated, actor.role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to resolve journal balance exception");
  }
});

router.post("/journal-balance-exceptions/:journalEntryId/reopen", async (req, res) => {
  try {
    const actor = (req as any).user;
    if (!actor?.id || !isAdminUserRole(actor.role)) {
      return res.status(403).json({ error: "Access denied: Admin permission required to reopen a resolved exception." });
    }

    const parsed = journalExceptionNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid request body: note must be a string between 10 and 1000 characters with no extra fields.",
        code: "INVALID_REOPEN_NOTE",
      });
    }
    const { note } = parsed.data;
    const journalEntryId = String(req.params.journalEntryId || "").trim();
    if (!journalEntryId) {
      return res.status(400).json({ error: "journalEntryId is required." });
    }

    const result = await withSerializableTransaction(async (tx) => {
      const exception = await tx.journalBalanceException.findUnique({
        where: { journalEntryId },
      });
      if (!exception) {
        return { kind: "not_found" as const };
      }
      if (exception.resolvedAt === null) {
        return { kind: "not_resolved" as const };
      }

      const updated = await tx.journalBalanceException.update({
        where: { journalEntryId },
        data: {
          resolvedAt: null,
          resolvedById: null,
          resolutionNote: null,
        },
      });

      const entryCode = exception.code || journalEntryId;
      await logAudit(
        "REOPEN_JOURNAL_BALANCE_EXCEPTION",
        "JournalBalanceException",
        journalEntryId,
        `Reopened journal balance exception for ${entryCode} (${journalEntryId}): ${note}`,
        actor,
        tx
      );

      return { kind: "reopened" as const, updated };
    });

    if (result.kind === "not_found") {
      return res.status(404).json({ error: "Journal balance exception not found.", code: "EXCEPTION_NOT_FOUND" });
    }
    if (result.kind === "not_resolved") {
      return res.status(409).json({
        error: "Journal balance exception is already unresolved.",
        code: "EXCEPTION_NOT_RESOLVED",
      });
    }

    return res.status(200).json(maskEntity(result.updated, actor.role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to reopen journal balance exception");
  }
});

export default router;
