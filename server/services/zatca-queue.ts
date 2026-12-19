import { submitFiscalDocument } from "./fiscal-documents";
import type { Request, Response } from "express";
import { prisma, getSystemSettings, roundHalala } from "../utils";
import { zatcaProvider } from "../lib/zatcaProvider";
import { executeDurableInvoiceIssuance } from "../routes/finance";
export async function handleZatcaQueueSync(req: Request, res: Response) {
  const startTime = Date.now();

  try {
    const pendingInvoices = await prisma.financeInvoice.findMany({
      where: {
        OR: [
          {
            isIssued: true,
            OR: [{ zatcaClearanceStatus: null }, { zatcaClearanceStatus: "PENDING" }],
          },
          {
            isIssued: false,
            issuanceStatus: { in: ["SUBMITTED_ACCEPTED", "FAILED_RETRYABLE"] },
          },
        ],
      },
      include: {
        client: true,
        originalInvoice: {select:{code:true}},
        lines: { orderBy: { lineNumber: "asc" } },
      },
      take: 25,
      orderBy: { createdAt: "asc" },
    });

    const settings = await getSystemSettings();
    let clearedCount = 0;
    let failedCount = 0;
    const processedCodes: string[] = [];

    for (const inv of pendingInvoices) {
      try {
        // Delegate unissued / recovery-pending invoices to the durable issuance coordinator so
        // CLAIMED locking, SUBMITTED_ACCEPTED artifact recovery, GL posting, and UNPAID status sync stay atomic.
        if (!inv.isIssued && (inv.issuanceStatus === "SUBMITTED_ACCEPTED" || inv.issuanceStatus === "FAILED_RETRYABLE")) {
          const outcome = await executeDurableInvoiceIssuance({
            invoiceId: inv.id,
            user: { id: "cron-zatca-sync", email: "cron@gcm.sa", role: "System Admin" },
            role: "System Admin",
            alreadyIssuedStatusCode: 200,
          });
          if (outcome.ok) {
            await prisma.posSale.updateMany({
              where: { OR: [{ invoiceId: inv.id }, { refundCreditNoteId: inv.id }] },
              data: {
                zatcaReportingState: "REPORTED",
                zatcaReportedAt: new Date(),
                zatcaLastError: null,
              },
            });
            clearedCount++;
          } else {
            failedCount++;
          }
          processedCodes.push(inv.code);
          continue;
        }

        const vatRate = Number(settings.vatRate ?? 0.15);
        const baseAmount = roundHalala(inv.amount);
        const vatAmount = inv.vatAmount !== null && inv.vatAmount !== undefined ? roundHalala(inv.vatAmount) : roundHalala(baseAmount * vatRate);
        const grossAmount = inv.grossAmount !== null && inv.grossAmount !== undefined ? roundHalala(inv.grossAmount) : roundHalala(baseAmount + vatAmount);

        const isB2cSimplified = String(inv.invoiceSubtype || "0100000") === "0200000";
        const prevInv = await prisma.financeInvoice.findFirst({
          where: { isIssued: true, zatcaInvoiceHash: { not: null }, id: { not: inv.id } },
          orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }],
          select: { zatcaInvoiceHash: true },
        });
        const rawTypeCode = String(inv.invoiceTypeCode || "388");
        const safeTypeCode: "388" | "381" | "383" = rawTypeCode === "381" ? "381" : rawTypeCode === "383" ? "383" : "388";
        const safeSubtype: "0100000" | "0200000" = isB2cSimplified ? "0200000" : "0100000";
        if (safeTypeCode !== "388" && !inv.originalInvoice?.code) throw new Error("Adjustment requires the original invoice reference.");
        const commonPayload = {
          billingReferenceId: inv.originalInvoice?.code,
          id: inv.id,
          code: inv.code,
          uuid: inv.zatcaUuid || undefined,
          icv: inv.icv || undefined,
          previousInvoiceHash: inv.zatcaPreviousInvoiceHash || prevInv?.zatcaInvoiceHash || undefined,
          invoiceTypeCode: safeTypeCode,
          invoiceSubtype: safeSubtype,
          adjustmentReason: inv.adjustmentReason || undefined,
          clientId: inv.clientId,
          amount: baseAmount,
          vatAmount,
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
          lines: inv.lines.map((l) => ({
            id: String(l.lineNumber),
            name: l.name,
            quantity: l.quantity,
            unitCode: l.unitCode,
            unitPrice: l.unitPrice,
            taxCategoryCode: l.taxCategoryCode,
            vatRate: l.vatRate,
            exemptionReasonCode: l.taxExemptionReasonCode || undefined,
            exemptionReasonText: l.taxExemptionReason || undefined,
          })),
        };
        const result = await submitFiscalDocument({ ...commonPayload, strictValidation: !isB2cSimplified }, isB2cSimplified);

        if (result.status === "CLEARED" || result.status === "REPORTED") {
          await prisma.financeInvoice.update({
            where: { id: inv.id },
            data: {
              isIssued: true,
              issuanceStatus: "ISSUED",
              status: inv.status === "DRAFT" ? "UNPAID" : inv.status,
              vatAmount,
              grossAmount,
              zatcaClearanceStatus: result.status,
              zatcaComplianceStatus: result.complianceStatus,
              zatcaQrCode: result.qrCode,
              zatcaUuid: result.uuid,
              zatcaInvoiceHash: result.invoiceHash,
              zatcaPreviousInvoiceHash: result.previousInvoiceHash,
              zatcaSignedXml: result.clearedInvoiceXml || null,
              zatcaSubmittedAt: new Date(),
              zatcaXmlUrl: result.xmlUrl,
            },
          });
          await prisma.posSale.updateMany({
            where: { OR: [{ invoiceId: inv.id }, { refundCreditNoteId: inv.id }] },
            data: {
              zatcaReportingState: "REPORTED",
              zatcaReportedAt: new Date(),
              zatcaLastError: null,
            },
          });
          clearedCount++;
        } else {
          await prisma.financeInvoice.update({
            where: { id: inv.id },
            data: {
              issuanceStatus: "REJECTED",
              zatcaClearanceStatus: "REJECTED",
              zatcaSubmittedAt: new Date(),
            },
          });
          await prisma.posSale.updateMany({
            where: { OR: [{ invoiceId: inv.id }, { refundCreditNoteId: inv.id }] },
            data: {
              zatcaReportingState: "REJECTED",
              zatcaLastError: result.rejectionReason || "Rejected by ZATCA",
            },
          });
          failedCount++;
        }
        processedCodes.push(inv.code);
      } catch (invoiceErr: any) {
        failedCount++;
        await prisma.posSale.updateMany({
          where: { OR: [{ invoiceId: inv.id }, { refundCreditNoteId: inv.id }] },
          data: {
            zatcaReportingState: "QUEUED_RETRY",
            zatcaRetryCount: { increment: 1 },
            zatcaLastError: invoiceErr?.message || "ZATCA queue sync retry failed",
          },
        }).catch(() => {});
        console.warn(`[CRON ZATCA] Failed clearance for ${inv.code}:`, invoiceErr);
      }
    }

    const auditCode = `AUD-CRON-ZATCA-${Date.now().toString().slice(-6)}`;
    await prisma.auditLog.create({
      data: {
        code: auditCode,
        actorId: "SYSTEM_CRON",
        action: "CRON_ZATCA_SYNC",
        entity: "FinanceInvoice",
        entityId: `${pendingInvoices.length}_invoices`,
        details: `ZATCA queue sync executed. Scanned: ${pendingInvoices.length}, Cleared: ${clearedCount}, Failed: ${failedCount}. Codes: ${processedCodes.join(", ") || "None"}`,
      },
    });

    return res.status(failedCount ? 207 : 200).json({
      success: true,
      timestamp: new Date().toISOString(),
      task: "zatca-queue-sync",
      durationMs: Date.now() - startTime,
      details: {
        scannedCount: pendingInvoices.length,
        clearedCount,
        failedCount,
        processedInvoices: processedCodes,
        auditCode,
      },
    });
  } catch (err: any) {
    console.error("[CRON ERROR] ZATCA queue sync failed:", err);
    return res.status(500).json({
      success: false,
      timestamp: new Date().toISOString(),
      task: "zatca-queue-sync",
      error: err.message || "Failed to synchronize ZATCA invoice queue",
    });
  }
}
