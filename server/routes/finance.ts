import express from "express";
import crypto from "crypto";
import {
  prisma,
  hasPermission,
  shouldMask,
  maskEntity,
  logAudit,
  roundHalala,
  getSystemSettings,
  withSerializableTransaction,
} from "../utils";
import { zatcaProvider, UblInvoiceLineInput } from "../lib/zatcaProvider";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateInvoiceHtml } from "../lib/templates/invoicePdfTemplate";
import { AccountingAutomationService } from "../services/accounting-automation.service";

const router = express.Router();

export interface DurableIssuanceOutcome {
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

  const inv = await prisma.financeInvoice.findUnique({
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

    const { issuedInvoice, journalEntry } = await withSerializableTransaction(async (tx) => {
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "FinanceInvoice" WHERE "id" = ${inv.id} FOR UPDATE`;
      }
      // Acquire immediate write lock on FinanceInvoice row first to prevent SHARED->RESERVED deadlocks
      await tx.financeInvoice.updateMany({
        where: { id: inv.id },
        data: { updatedAt: new Date() },
      });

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
        const jvCode = await AccountingAutomationService.generateJvCode("JV-INV", tx);
        jv = await tx.journalEntry.create({
          data: {
            code: jvCode,
            entryDate: new Date(),
            description: `Automated revenue recognition & VAT accrual for Invoice ${inv.code}`,
            referenceType: "INVOICE",
            referenceId: inv.id,
            status: "POSTED",
            totalDebit: acceptedArtifacts.grossAmount,
            totalCredit: acceptedArtifacts.grossAmount,
            lines: {
              create: [
                {
                  accountId: arAccount.id,
                  debit: acceptedArtifacts.grossAmount,
                  credit: 0,
                  description: `Debit Accounts Receivable (Gross Inc. VAT) for Invoice ${inv.code}`,
                },
                {
                  accountId: revAccount.id,
                  debit: 0,
                  credit: acceptedArtifacts.baseAmount,
                  description: `Credit Contracting Revenue (Net Ex-VAT) for Invoice ${inv.code}`,
                },
                {
                  accountId: vatAccount.id,
                  debit: 0,
                  credit: acceptedArtifacts.vatAmount,
                  description: `Credit VAT Output Tax Payable to ZATCA for Invoice ${inv.code}`,
                },
              ],
            },
          },
          include: { lines: true },
        });

        await tx.account.update({
          where: { id: arAccount.id },
          data: { balance: { increment: acceptedArtifacts.grossAmount } },
        });
        await tx.account.update({
          where: { id: revAccount.id },
          data: { balance: { increment: acceptedArtifacts.baseAmount } },
        });
        await tx.account.update({
          where: { id: vatAccount.id },
          data: { balance: { increment: acceptedArtifacts.vatAmount } },
        });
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
  const claimToken = crypto.randomUUID();
  const staleClaimCutoff = new Date(Date.now() - 60_000);

  const claimUpdate = await withSerializableTransaction(async (tx) => {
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
    vatRate: Number(l.vatRate ?? vatRate),
    lineExtensionAmount: roundHalala(l.lineExtensionAmount),
    taxAmount: roundHalala(l.taxAmount),
    roundingAmount: roundHalala(l.roundingAmount),
  }));

  const computedNet = roundHalala(
    ublLines.reduce((sum, l) => roundHalala(sum + roundHalala(l.quantity * l.unitPrice)), 0)
  );
  const computedVat = roundHalala(
    ublLines.reduce((sum, l) => {
      const ext = roundHalala(l.quantity * l.unitPrice);
      return roundHalala(sum + roundHalala(ext * (l.vatRate ?? vatRate)));
    }, 0)
  );
  const baseAmount = roundHalala(inv.amount);
  const vatAmount = computedVat;
  const grossAmount = roundHalala(baseAmount + vatAmount);

  // Look up previous issued invoice's zatcaInvoiceHash to maintain cryptographic PIH chain
  const previousInvoice = await prisma.financeInvoice.findFirst({
    where: {
      isIssued: true,
      zatcaInvoiceHash: { not: null },
      id: { not: inv.id },
    },
    orderBy: { updatedAt: "desc" },
  });
  const previousInvoiceHash = previousInvoice?.zatcaInvoiceHash || null;

  const submissionUuid = inv.zatcaUuid || crypto.randomUUID();

  // 5. Submit to ZATCA Clearance Provider (with strictValidation=true; no fabricated defaults)
  let clearanceResult;
  try {
    clearanceResult = await zatcaProvider.submitInvoiceForClearance({
      id: inv.id,
      code: inv.code,
      uuid: submissionUuid,
      clientId: inv.clientId,
      amount: baseAmount,
      vatAmount,
      issueDate: new Date(),
      previousInvoiceHash,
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
      strictValidation: true,
    });
  } catch (zatcaErr: any) {
    await prisma.financeInvoice.update({
      where: { id: inv.id },
      data: {
        isIssued: false,
        status: "DRAFT",
        issuanceStatus: "FAILED_RETRYABLE",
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
    return {
      httpStatus: 502,
      ok: false,
      errorBody: {
        error: "ZATCA clearance provider error. Invoice was NOT issued.",
        code: "ZATCA_PROVIDER_FAILURE",
        details: zatcaErr.message,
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

router.get("/export", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") || shouldMask(role, "finance_totals")) {
      return res.status(403).json({ error: "Access denied. Financial clearance required to export finance records." });
    }

    const { startDate, endDate } = req.query;

    const dateFilter: any = {};
    if (startDate) {
      dateFilter.gte = new Date(startDate as string);
    }
    if (endDate) {
      dateFilter.lte = new Date(endDate as string);
    }

    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);

    const invoices = await prisma.financeInvoice.findMany({
      where: Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : undefined,
      include: {
        client: true,
        payments: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const headers = ["Date", "Invoice Number", "Customer", "Net Amount", "VAT", "Gross Total", "Status", "Total Paid"];
    const csvRows = [];
    csvRows.push(headers.join(","));

    for (const inv of invoices) {
      const date = inv.createdAt.toISOString().split("T")[0];
      const invNumber = inv.code;
      const customer = `"${(inv.client?.name || "").replace(/"/g, '""')}"`;
      const netAmt = roundHalala(inv.amount);
      const vatAmt = inv.vatAmount !== null && inv.vatAmount !== undefined ? roundHalala(inv.vatAmount) : roundHalala(netAmt * vatRate);
      const grossAmt = inv.grossAmount !== null && inv.grossAmount !== undefined ? roundHalala(inv.grossAmount) : roundHalala(netAmt + vatAmt);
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
    return res.status(500).json({ error: e.message });
  }
});

router.get("/invoices", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const items = await prisma.financeInvoice.findMany({
      include: { client: true, request: true, payments: true, lines: { orderBy: { lineNumber: "asc" } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(items, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch invoices" });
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
      name: string;
      description: string;
      quantity: number;
      unitCode: string;
      unitPrice: number;
      vatRate: number;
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
        const lineVatRate = rl.vatRate !== undefined ? Number(rl.vatRate) : defaultVatRate;

        if (!desc) {
          return res.status(400).json({ error: `Invoice line #${i + 1} requires a description.` });
        }
        if (isNaN(qty) || qty <= 0) {
          return res.status(400).json({ error: `Invoice line #${i + 1} quantity must be greater than zero.` });
        }
        if (isNaN(unitPrice) || unitPrice < 0) {
          return res.status(400).json({ error: `Invoice line #${i + 1} unitPrice cannot be negative.` });
        }

        const lineExt = roundHalala(qty * unitPrice);
        const lineTax = roundHalala(lineExt * lineVatRate);
        const lineRounding = roundHalala(lineExt + lineTax);

        normalizedLines.push({
          lineNumber: i + 1,
          name: lineName || desc,
          description: desc,
          quantity: roundHalala(qty),
          unitCode: String(rl.unitCode || "PCE").trim(),
          unitPrice: roundHalala(unitPrice),
          vatRate: lineVatRate,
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
          name: defaultDesc,
          description: defaultDesc,
          quantity: 1,
          unitCode: "PCE",
          unitPrice: parsedAmount,
          vatRate: defaultVatRate,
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
      // Double-check duplicate inside transaction
      if (requestId) {
        const dupReq = await tx.financeInvoice.findFirst({
          where: { requestId, status: { not: "CANCELLED" } },
        });
        if (dupReq) {
          const err: any = new Error("An active invoice already exists for this billing request.");
          err.httpStatus = 400;
          err.code = "DUPLICATE_BILLING_SOURCE_INVOICE";
          throw err;
        }
      }
      if (invoiceReadyRecordId) {
        const dupIrr = await tx.financeInvoice.findFirst({
          where: { invoiceReadyRecordId, status: { not: "CANCELLED" } },
        });
        if (dupIrr) {
          const err: any = new Error("An active invoice already exists for this invoice-ready record.");
          err.httpStatus = 400;
          err.code = "DUPLICATE_BILLING_SOURCE_INVOICE";
          throw err;
        }
      }

      const created = await tx.financeInvoice.create({
        data: {
          code,
          clientId,
          requestId: resolvedRequestId,
          invoiceReadyRecordId: resolvedIrrId,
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
        await tx.invoiceRequest.update({
          where: { id: resolvedRequestId },
          data: { status: "INVOICED" },
        });
      }

      if (resolvedIrrId) {
        await tx.invoiceReadyRecord.update({
          where: { id: resolvedIrrId },
          data: { status: "INVOICED" },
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
      return res.status(e.httpStatus).json({ error: e.message, code: e.code });
    }
    res.status(500).json({ error: "Failed to create Invoice", details: e.message });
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
      return res.status(outcome.httpStatus).json(outcome.errorBody);
    }

    const responsePayload = {
      ...maskEntity(outcome.invoice, role),
      zatcaSimulationMode: outcome.simulationMode,
      zatcaComplianceStatus: outcome.complianceStatus,
      zatcaWarnings: outcome.warnings || [],
      recoveredFromAcceptedSubmission: outcome.recoveredFromAcceptedSubmission || false,
    };

    return res.status(outcome.httpStatus).json(responsePayload);
  } catch (e: any) {
    if (e.message?.includes("GL_ACCOUNT_MISSING")) {
      return res.status(500).json({
        error: e.message,
        code: "GL_ACCOUNT_MISSING",
      });
    }
    if (e.message?.includes("SIMULATED_POST_GATEWAY_PERSISTENCE_FAILURE")) {
      return res.status(500).json({
        error: e.message,
        code: "POST_GATEWAY_PERSISTENCE_FAILED",
      });
    }
    return res.status(500).json({ error: "Failed to issue invoice", details: e.message });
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
      ["ISSUED", "CLAIMED", "SUBMITTED_ACCEPTED"].includes(inv.issuanceStatus || "") ||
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
      const cancelled = await tx.financeInvoice.update({
        where: { id: inv.id },
        data: {
          status: "CANCELLED",
          cancelReason: cancelReason,
        },
      });

      if (inv.invoiceReadyRecordId) {
        await tx.invoiceReadyRecord.update({
          where: { id: inv.invoiceReadyRecordId },
          data: { status: "PENDING" },
        });
      }

      if (inv.requestId) {
        await tx.invoiceRequest.update({
          where: { id: inv.requestId },
          data: { status: "APPROVED" },
        });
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
    res.status(500).json({ error: "Failed to cancel invoice", details: e.message });
  }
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
        payments: true,
        lines: { orderBy: { lineNumber: "asc" } },
      },
    });
    if (!item) return res.status(404).json({ error: "Not found" });

    let invoiceReadyRecord = null;
    if (item.invoiceReadyRecordId) {
      invoiceReadyRecord = await prisma.invoiceReadyRecord.findUnique({
        where: { id: item.invoiceReadyRecordId },
      });
    }

    const timeline = await prisma.auditLog.findMany({
      where: {
        entity: "FinanceInvoice",
        entityId: item.id,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json(
      maskEntity(
        {
          ...item,
          invoiceReadyRecord,
          timeline,
        },
        role
      )
    );
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch invoice details" });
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
    res.status(500).json({ error: "Failed to generate PDF" });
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

    const paymentAmount = roundHalala(parseFloat(req.body.amount));
    if (isNaN(paymentAmount) || paymentAmount <= 0) {
      return res.status(400).json({ error: "Payment amount must be greater than zero." });
    }

    // Canonical request payload fingerprint (binds invoiceId + normalized paymentAmount + any reference metadata)
    const canonicalPayload = JSON.stringify({
      invoiceId,
      amount: paymentAmount.toFixed(2),
      paymentMethod: req.body?.paymentMethod || "BANK_TRANSFER",
      reference: req.body?.reference || null,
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

      const allPayments = await tx.payment.findMany({ where: { invoiceId: inv.id } });
      const totalPaidAlready = roundHalala(allPayments.reduce((sum, p) => sum + p.amount, 0));
      const balanceDue = roundHalala(grossAmount - totalPaidAlready);

      if (paymentAmount > balanceDue + 0.005) {
        const err: any = new Error(
          `Payment amount (SAR ${paymentAmount.toFixed(2)}) cannot exceed the remaining gross balance due (SAR ${balanceDue.toFixed(2)}).`
        );
        err.httpStatus = 400;
        err.code = "OVERPAYMENT_REJECTED";
        throw err;
      }

      // Strictly require SOCPA Cash (1010) and Accounts Receivable (1200) accounts
      const cashAccount = await tx.account.findUnique({ where: { code: "1010" } });
      const arAccount = await tx.account.findUnique({ where: { code: "1200" } });

      if (!cashAccount || !arAccount || !cashAccount.isActive || !arAccount.isActive) {
        const err: any = new Error(
          "GL_ACCOUNT_MISSING: Required SOCPA General Ledger accounts (1010 Cash/Bank, 1200 Accounts Receivable) are missing or inactive. Payment rolled back."
        );
        err.httpStatus = 500;
        err.code = "GL_ACCOUNT_MISSING";
        throw err;
      }

      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `PAYM-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;

      const payment = await tx.payment.create({
        data: {
          code,
          invoiceId: inv.id,
          amount: paymentAmount,
        },
      });

      const newTotalPaid = roundHalala(totalPaidAlready + paymentAmount);
      const newRemainingBalance = roundHalala(Math.max(0, grossAmount - newTotalPaid));
      const status = newTotalPaid >= grossAmount - 0.005 ? "PAID" : "PARTIAL";

      await tx.financeInvoice.update({
        where: { id: inv.id },
        data: { status },
      });

      const jvCode = `JV-PAY-${payment.code}-${Date.now().toString().slice(-4)}`;
      await tx.journalEntry.create({
        data: {
          code: jvCode,
          entryDate: new Date(),
          description: `Cash collection & receivable settlement for payment ${payment.code} on invoice ${inv.code}`,
          referenceType: "PAYMENT",
          referenceId: payment.id,
          status: "POSTED",
          totalDebit: paymentAmount,
          totalCredit: paymentAmount,
          lines: {
            create: [
              {
                accountId: cashAccount.id,
                debit: paymentAmount,
                credit: 0,
                description: `Debit Cash/Bank (1010) for ${payment.code}`,
              },
              {
                accountId: arAccount.id,
                debit: 0,
                credit: paymentAmount,
                description: `Credit Accounts Receivable (1200) for ${payment.code}`,
              },
            ],
          },
        },
      });

      await tx.account.update({
        where: { id: cashAccount.id },
        data: { balance: { increment: paymentAmount } },
      });
      await tx.account.update({
        where: { id: arAccount.id },
        data: { balance: { decrement: paymentAmount } },
      });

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
    res.status(status).json({
      error: e.message || "Failed to create Payment",
      code: e.code || "PAYMENT_FAILED",
    });
  }
});

// --- IFRS / SOCPA Chart of Accounts & General Ledger Endpoints ---

router.get("/accounts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const accounts = await prisma.account.findMany({
      where: { isActive: true },
      include: {
        lines: {
          where: {
            journalEntry: { status: "POSTED" },
          },
        },
      },
      orderBy: { code: "asc" },
    });

    const accountsWithBalance = accounts.map((acc) => {
      let liveBalance = 0;
      if (acc.lines && acc.lines.length > 0) {
        const isDebitNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
        liveBalance = acc.lines.reduce((sum, line) => {
          return isDebitNormal ? sum + (line.debit - line.credit) : sum + (line.credit - line.debit);
        }, 0);
      } else {
        liveBalance = acc.balance || 0;
      }
      const { lines, ...rest } = acc;
      return {
        ...rest,
        balance: Number(liveBalance.toFixed(2)),
      };
    });

    res.json(maskEntity(accountsWithBalance, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch Chart of Accounts", message: e.message });
  }
});

router.get("/journal-entries", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const entries = await prisma.journalEntry.findMany({
      include: {
        lines: {
          include: {
            account: true,
          },
        },
      },
      orderBy: { entryDate: "desc" },
      take: 100,
    });

    res.json(maskEntity(entries, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch Journal Entries", message: e.message });
  }
});

router.post("/journal-entries", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { description, lines, referenceType, referenceId } = req.body;
    if (!description || !Array.isArray(lines) || lines.length < 2) {
      return res.status(400).json({ error: "Journal entry must have a description and at least two line items." });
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

    const RESERVED_REF_TYPES = ["INVOICE", "GRN", "PAYROLL_BATCH", "PAYMENT", "VENDOR_BILL"];
    const sanitizedRefType = referenceType ? String(referenceType).trim().toUpperCase() : "MANUAL";
    if (RESERVED_REF_TYPES.includes(sanitizedRefType)) {
      return res.status(400).json({
        error: `Reference type '${sanitizedRefType}' is reserved for automated sub-ledger postings. Use 'MANUAL' or 'ADJUSTMENT'.`,
        code: "RESERVED_REFERENCE_TYPE",
      });
    }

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
    }

    const code = await AccountingAutomationService.generateJvCode("JV");

    const entry = await withSerializableTransaction(async (tx) => {
      const createdEntry = await tx.journalEntry.create({
        data: {
          code,
          description,
          referenceType: sanitizedRefType,
          referenceId: referenceId || null,
          status: "POSTED",
          totalDebit,
          totalCredit,
          lines: {
            create: lines.map((l: any) => ({
              accountId: l.accountId,
              debit: roundH(l.debit || 0),
              credit: roundH(l.credit || 0),
              description: l.description || null,
            })),
          },
        },
        include: {
          lines: {
            include: { account: true },
          },
        },
      });

      // Keep Account.balance synchronized with posted journal lines
      for (const l of lines) {
        const acc = accountMap.get(String(l.accountId))!;
        const debitVal = roundH(l.debit || 0);
        const creditVal = roundH(l.credit || 0);
        const isDebitNormal = ["ASSET", "EXPENSE"].includes(String(acc.type || "").toUpperCase());
        const delta = isDebitNormal ? roundH(debitVal - creditVal) : roundH(creditVal - debitVal);
        if (Math.abs(delta) > 0.0001) {
          await tx.account.update({
            where: { id: acc.id },
            data: { balance: { increment: delta } },
          });
        }
      }

      return createdEntry;
    });

    await logAudit(
      "CREATE",
      "JournalEntry",
      entry.id,
      `Created balanced manual journal voucher ${entry.code} (SR ${totalDebit.toLocaleString()})`,
      role
    );

    res.status(201).json(maskEntity(entry, role));
  } catch (e: any) {
    res.status(500).json({ error: "Failed to create Journal Entry", message: e.message });
  }
});

export default router;
