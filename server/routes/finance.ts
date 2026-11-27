import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, normalizeRole, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, recalculateAccountBalances, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";
import { zatcaProvider } from "../lib/zatcaProvider";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateInvoiceHtml } from "../lib/templates/invoicePdfTemplate";

const router = express.Router();

async function updateAccountBalances(lines: Array<{ accountId: string; debit?: number; credit?: number }>) {
  for (const line of lines) {
    if (!line.accountId) continue;
    const acct = await prisma.account.findUnique({ where: { id: line.accountId } });
    if (!acct) continue;
    const debit = Number(line.debit || 0);
    const credit = Number(line.credit || 0);
    const delta = (acct.type === "ASSET" || acct.type === "EXPENSE")
      ? (debit - credit)
      : (credit - debit);
    await prisma.account.update({
      where: { id: acct.id },
      data: { balance: Number(((acct.balance || 0) + delta).toFixed(2)) }
    });
  }
}

  router.get("/export", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const { startDate, endDate } = req.query;

      const dateFilter: any = {};
      if (startDate) {
        dateFilter.gte = new Date(startDate as string);
      }
      if (endDate) {
        dateFilter.lte = new Date(endDate as string);
      }

      const invoices = await prisma.financeInvoice.findMany({
        where: Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : undefined,
        include: {
          client: true,
          payments: true,
        },
        orderBy: { createdAt: "desc" }
      });

      // Format as CSV
      const headers = ["Date", "Invoice Number", "Customer", "Amount", "Tax (Estimated 15%)", "Status", "Total Paid"];
      const csvRows = [];
      csvRows.push(headers.join(","));

      for (const inv of invoices) {
        const date = inv.createdAt.toISOString().split("T")[0];
        const invNumber = inv.code;
        const customer = `"${(inv.client?.name || "").replace(/"/g, '""')}"`;
        const amount = inv.amount.toFixed(2);
        const baseAmount = Number((inv.amount / 1.15).toFixed(2));
        const tax = (inv.amount - baseAmount).toFixed(2);
        const status = inv.status;
        const totalPaid = inv.payments.reduce((sum, p) => sum + p.amount, 0).toFixed(2);
        
        csvRows.push([date, invNumber, customer, amount, tax, status, totalPaid].join(","));
      }

      const csvData = csvRows.join("\n");
      
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename="finance_export_${new Date().toISOString().split('T')[0]}.csv"`);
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
        include: { client: true, request: true, payments: true },
        orderBy: { createdAt: 'desc' }
      });
      res.json(maskEntity(items, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to fetch invoices" });
    }
  });


  router.post("/invoices", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "create")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const { clientId, amount, requestId, invoiceReadyRecordId } = req.body;
      if (!clientId) {
        return res.status(400).json({ error: "Client is required" });
      }
      if (isNaN(parseFloat(amount)) || parseFloat(amount) <= 0) {
        return res.status(400).json({ error: "Invoice amount must be greater than zero" });
      }

      // Block duplicate invoice from same invoice-ready or invoice-request source if active
      if (invoiceReadyRecordId) {
        const duplicate = await prisma.financeInvoice.findFirst({
          where: {
            invoiceReadyRecordId,
            status: { not: "CANCELLED" }
          }
        });
        if (duplicate) {
          return res.status(409).json({ error: "An active invoice already exists for this invoice-ready record." });
        }
      }

      if (requestId) {
        const duplicateReq = await prisma.financeInvoice.findFirst({
          where: {
            requestId,
            status: { not: "CANCELLED" }
          }
        });
        if (duplicateReq) {
          return res.status(409).json({ error: "An active invoice already exists for this billing request." });
        }
      }

      // Cross-link requestId <-> invoiceReadyRecordId to prevent double billing across the two queues
      let resolvedRequestId = requestId || null;
      let resolvedReadyId = invoiceReadyRecordId || null;
      if (resolvedReadyId && !resolvedRequestId) {
        const readyRec = await prisma.invoiceReadyRecord.findUnique({ where: { id: resolvedReadyId } });
        if (readyRec?.source_key) {
          const linkedReq = await prisma.invoiceRequest.findUnique({ where: { id: readyRec.source_key } });
          if (linkedReq) {
            const dupByReq = await prisma.financeInvoice.findFirst({
              where: { requestId: linkedReq.id, status: { not: "CANCELLED" } }
            });
            if (dupByReq) {
              return res.status(409).json({ error: "An active invoice already exists for the underlying billing request." });
            }
            resolvedRequestId = linkedReq.id;
          }
        }
      } else if (resolvedRequestId && !resolvedReadyId) {
        const linkedReady = await prisma.invoiceReadyRecord.findUnique({ where: { source_key: resolvedRequestId } });
        if (linkedReady) {
          const dupByReady = await prisma.financeInvoice.findFirst({
            where: { invoiceReadyRecordId: linkedReady.id, status: { not: "CANCELLED" } }
          });
          if (dupByReady) {
            return res.status(409).json({ error: "An active invoice already exists for the underlying invoice-ready record." });
          }
          resolvedReadyId = linkedReady.id;
        }
      }

      const code = await generateCode("FinanceInvoice", "finance");
      
      const inv = await prisma.$transaction(async (tx) => {
        const created = await tx.financeInvoice.create({
          data: {
            code,
            clientId,
            requestId: resolvedRequestId,
            invoiceReadyRecordId: resolvedReadyId,
            amount: parseFloat(amount),
            status: "DRAFT", // Customer invoices start as DRAFT
            isIssued: false
          }
        });
        
        if (resolvedRequestId) {
          await tx.invoiceRequest.update({
            where: { id: resolvedRequestId },
            data: { status: 'INVOICED' }
          });
        }

        if (resolvedReadyId) {
          await tx.invoiceReadyRecord.update({
            where: { id: resolvedReadyId },
            data: { status: 'INVOICED' }
          });
        }
        return created;
      });
      
      await logAudit(
        "CREATE",
        "FinanceInvoice",
        inv.id,
        `Created Customer Invoice Draft ${inv.code} for $${inv.amount.toLocaleString()}`,
        role
      );
      
      res.json(maskEntity(inv, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create Invoice" });
    }
  });


  router.post("/invoices/:id/issue", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const inv = await prisma.financeInvoice.findUnique({
        where: { id: req.params.id }
      });
      if (!inv) return res.status(404).json({ error: "Invoice not found" });
      if (inv.status === "CANCELLED") {
        return res.status(400).json({ error: "Cannot issue a cancelled invoice" });
      }
      if (inv.isIssued || inv.status !== "DRAFT") {
        return res.status(409).json({
          error: `Invoice ${inv.code} has already been issued (current status: ${inv.status}). Re-issuance is blocked to prevent duplicate GL and ZATCA entries.`,
          code: "ALREADY_ISSUED"
        });
      }

      // Look up previous issued invoice's zatcaInvoiceHash ordered by submission time (not updatedAt, which payments mutate)
      const previousInvoice = await prisma.financeInvoice.findFirst({
        where: {
          isIssued: true,
          zatcaInvoiceHash: { not: null },
          id: { not: inv.id }
        },
        orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }]
      });
      const previousInvoiceHash = previousInvoice?.zatcaInvoiceHash || null;

      // ZATCA Clearance / Reporting Submission Seam
      let zatcaData: {
        zatcaUuid?: string;
        zatcaInvoiceHash?: string;
        zatcaPreviousInvoiceHash?: string;
        zatcaQrCode?: string;
        zatcaClearanceStatus?: string;
        zatcaSubmittedAt?: Date;
        zatcaXmlUrl?: string | null;
      } = {};

      try {
        // Consistent VAT-inclusive convention: inv.amount = baseAmount + vatAmount (15%)
        const baseAmount = Number((inv.amount / 1.15).toFixed(2));
        const vatAmount = Number((inv.amount - baseAmount).toFixed(2));
        const clearanceResult = await zatcaProvider.submitInvoiceForClearance({
          id: inv.id,
          code: inv.code,
          clientId: inv.clientId,
          amount: baseAmount,
          vatAmount,
          issueDate: new Date(),
          previousInvoiceHash,
        });

        zatcaData = {
          zatcaUuid: clearanceResult.uuid,
          zatcaInvoiceHash: clearanceResult.invoiceHash,
          zatcaPreviousInvoiceHash: clearanceResult.previousInvoiceHash,
          zatcaQrCode: clearanceResult.qrCode,
          zatcaClearanceStatus: clearanceResult.status,
          zatcaSubmittedAt: new Date(),
          zatcaXmlUrl: clearanceResult.xmlUrl || null,
        };

        if (clearanceResult.status === "REJECTED") {
          console.warn(
            `[ZATCA NOTICE] Invoice ${inv.code} ZATCA clearance status: REJECTED (${clearanceResult.rejectionReason || "Stub middleware active"}). Internal invoice issuance continues unimpeded.`
          );
        }
      } catch (zatcaErr) {
        console.warn(`[ZATCA WARNING] ZATCA middleware submission error for invoice ${inv.code}:`, zatcaErr);
      }

      const updated = await prisma.financeInvoice.update({
        where: { id: inv.id },
        data: {
          isIssued: true,
          status: "UNPAID", // Becomes active Accounts Receivable (UNPAID)
          ...zatcaData,
        }
      });

      // Automated IFRS / SOCPA General Ledger Posting:
      // Debit 1200 Accounts Receivable (Gross)
      // Credit 4010 Revenue (Net Ex-VAT)
      // Credit 2050 VAT Output Tax Payable
      try {
        const arAccount = (await prisma.account.findUnique({ where: { code: "1200" } })) || (await prisma.account.findUnique({ where: { code: "1100" } }));
        const revAccount = (await prisma.account.findUnique({ where: { code: "4010" } })) || (await prisma.account.findUnique({ where: { code: "4000" } }));
        const vatAccount = (await prisma.account.findUnique({ where: { code: "2050" } })) || (await prisma.account.findUnique({ where: { code: "2100" } }));

        if (arAccount && revAccount && vatAccount) {
          const totalAmount = inv.amount;
          const baseAmount = Number((totalAmount / 1.15).toFixed(2));
          const vatAmount = Number((totalAmount - baseAmount).toFixed(2));
          const jvCode = `JV-INV-${inv.code}-${Date.now().toString().slice(-4)}`;

          const jvLines = [
            {
              accountId: arAccount.id,
              debit: totalAmount,
              credit: 0,
              description: `Debit Accounts Receivable for Invoice ${inv.code}`
            },
            {
              accountId: revAccount.id,
              debit: 0,
              credit: baseAmount,
              description: `Credit Contracting Revenue (Net Ex-VAT) for Invoice ${inv.code}`
            },
            {
              accountId: vatAccount.id,
              debit: 0,
              credit: vatAmount,
              description: `Credit 15% VAT Output Tax Payable to ZATCA for Invoice ${inv.code}`
            }
          ];

          await prisma.journalEntry.create({
            data: {
              code: jvCode,
              entryDate: new Date(),
              description: `Automated revenue recognition & VAT accrual for Invoice ${inv.code}`,
              referenceType: "INVOICE",
              referenceId: inv.id,
              status: "POSTED",
              totalDebit: totalAmount,
              totalCredit: totalAmount,
              lines: {
                create: jvLines
              }
            }
          });

          await updateAccountBalances(jvLines);
        }
      } catch (glErr) {
        console.warn(`[GL WARNING] General ledger posting failed for invoice ${inv.code}:`, glErr);
      }

      const year = new Date().getFullYear();
      await logAudit(
        "UPDATE",
        "FinanceInvoice",
        inv.id,
        `Issued Customer Invoice ${inv.code}. Active Accounts Receivable created. ZATCA Status: ${updated.zatcaClearanceStatus || "N/A"}.`,
        role
      );

      res.json(maskEntity(updated, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to issue invoice" });
    }
  });


  router.post("/invoices/:id/cancel", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const { cancelReason } = req.body;
      if (!cancelReason || cancelReason.trim() === "") {
        return res.status(400).json({ error: "Cancellation reason is required" });
      }

      const inv = await prisma.financeInvoice.findUnique({
        where: { id: req.params.id },
        include: { payments: true }
      });
      if (!inv) return res.status(404).json({ error: "Invoice not found" });
      if (inv.status === "CANCELLED") {
        return res.status(409).json({ error: "Invoice is already cancelled." });
      }
      if (inv.status === "PAID" || inv.status === "PARTIAL" || (inv.payments && inv.payments.length > 0)) {
        return res.status(400).json({
          error: "Cannot cancel an invoice that has recorded payments. Issue a credit note or refund instead.",
          code: "CANNOT_CANCEL_PAID_INVOICE"
        });
      }

      const updated = await prisma.financeInvoice.update({
        where: { id: inv.id },
        data: {
          status: "CANCELLED",
          cancelReason: cancelReason
        }
      });

      // If the invoice had already been issued, post a reversing JournalEntry to keep the General Ledger balanced
      if (inv.isIssued && inv.status !== "CANCELLED") {
        try {
          const arAccount = (await prisma.account.findUnique({ where: { code: "1200" } })) || (await prisma.account.findUnique({ where: { code: "1100" } }));
          const revAccount = (await prisma.account.findUnique({ where: { code: "4010" } })) || (await prisma.account.findUnique({ where: { code: "4000" } }));
          const vatAccount = (await prisma.account.findUnique({ where: { code: "2050" } })) || (await prisma.account.findUnique({ where: { code: "2100" } }));

          if (arAccount && revAccount && vatAccount) {
            const totalAmount = inv.amount;
            const baseAmount = Number((totalAmount / 1.15).toFixed(2));
            const vatAmount = Number((totalAmount - baseAmount).toFixed(2));
            const jvCode = `JV-REV-${inv.code}-${Date.now().toString().slice(-4)}`;

            const reversalLines = [
              {
                accountId: arAccount.id,
                debit: 0,
                credit: totalAmount,
                description: `Reverse Accounts Receivable for cancelled Invoice ${inv.code}`
              },
              {
                accountId: revAccount.id,
                debit: baseAmount,
                credit: 0,
                description: `Reverse Contracting Revenue (Net Ex-VAT) for cancelled Invoice ${inv.code}`
              },
              {
                accountId: vatAccount.id,
                debit: vatAmount,
                credit: 0,
                description: `Reverse 15% VAT Output Tax Payable for cancelled Invoice ${inv.code}`
              }
            ];

            await prisma.journalEntry.create({
              data: {
                code: jvCode,
                entryDate: new Date(),
                description: `Reversal of revenue & VAT accrual for Cancelled Invoice ${inv.code}`,
                referenceType: "INVOICE_REVERSAL",
                referenceId: inv.id,
                status: "POSTED",
                totalDebit: totalAmount,
                totalCredit: totalAmount,
                lines: {
                  create: reversalLines
                }
              }
            });

            await updateAccountBalances(reversalLines);
          }
        } catch (glErr) {
          console.warn(`[GL WARNING] Reversal journal entry failed for cancelled invoice ${inv.code}:`, glErr);
        }
      }

      // Revert states so the operations can bill them again
      if (inv.invoiceReadyRecordId) {
        await prisma.invoiceReadyRecord.update({
          where: { id: inv.invoiceReadyRecordId },
          data: { status: "PENDING" }
        });
      }

      if (inv.requestId) {
        await prisma.invoiceRequest.update({
          where: { id: inv.requestId },
          data: { status: "APPROVED" }
        });
      }

      await logAudit(
        "UPDATE",
        "FinanceInvoice",
        inv.id,
        `Cancelled Customer Invoice ${inv.code}. Reason: ${cancelReason}. Reverted source billing records to pending.`,
        role
      );

      res.json(maskEntity(updated, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to cancel invoice" });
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
        include: { client: true, request: { include: { project: true } }, payments: true }
      });
      if (!item) return res.status(404).json({ error: "Not found" });

      // Fetch linked InvoiceReadyRecord if exists
      let invoiceReadyRecord = null;
      if (item.invoiceReadyRecordId) {
        invoiceReadyRecord = await prisma.invoiceReadyRecord.findUnique({
          where: { id: item.invoiceReadyRecordId }
        });
      }

      // Fetch audit logs for timeline
      const timeline = await prisma.auditLog.findMany({
        where: {
          entity: "FinanceInvoice",
          entityId: item.id
        },
        orderBy: { createdAt: "desc" }
      });

      res.json(maskEntity({
        ...item,
        invoiceReadyRecord,
        timeline
      }, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to fetch invoice details" });
    }
  });


  router.get("/invoices/:id/pdf", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "finance", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const item = await prisma.financeInvoice.findUnique({
        where: { id: req.params.id },
        include: { client: true, payments: true }
      });
      if (!item) return res.status(404).json({ error: "Invoice not found" });

      // In a real app, this would come from a settings/admin table
      const company = {
        name: "Gulf Contracting & Manpower (AMOAGC)",
        address: "Riyadh, Saudi Arabia",
        vatNumber: "300000000500003",
        crNumber: "1010000005"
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

  router.post("/invoices/:id/payments", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      const normRole = normalizeRole(role);
      if (!hasPermission(role, "finance", "edit") && normRole !== "Collector") {
        return res.status(403).json({ error: "Access denied" });
      }

      const inv = await prisma.financeInvoice.findUnique({ where: { id: req.params.id }});
      if (!inv) return res.status(404).json({ error: "Invoice not found" });

      if (inv.status === "CANCELLED") {
        return res.status(400).json({ error: "Cannot record payments for a cancelled invoice." });
      }
      if (!inv.isIssued) {
        return res.status(400).json({ error: "Cannot record payments on a draft invoice. Please issue the invoice first." });
      }

      const paymentAmount = parseFloat(req.body.amount);
      if (isNaN(paymentAmount) || paymentAmount <= 0) {
        return res.status(400).json({ error: "Payment amount must be greater than zero." });
      }

      // Verify that payment doesn't exceed balance
      const allPayments = await prisma.payment.findMany({ where: { invoiceId: inv.id }});
      const totalPaidAlready = allPayments.reduce((sum, p) => sum + p.amount, 0);
      const balanceDue = inv.amount - totalPaidAlready;

      if (paymentAmount > balanceDue + 0.01) { // 1 cent threshold
        return res.status(400).json({ error: "Payment amount cannot exceed the balance due." });
      }

      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = `PAYM-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
      
      const payment = await prisma.payment.create({
        data: {
          code,
          invoiceId: inv.id,
          amount: paymentAmount,
        }
      });
      
      // Update invoice status based on new total
      const newTotalPaid = totalPaidAlready + paymentAmount;
      let status = "PARTIAL";
      if (newTotalPaid >= inv.amount - 0.01) {
        status = "PAID";
      }
      
      await prisma.financeInvoice.update({
        where: { id: inv.id },
        data: { status }
      });

      // Automated IFRS / SOCPA General Ledger Posting for Payment Collection:
      // Debit 1010 Cash and Bank Balances
      // Credit 1200 Accounts Receivable
      try {
        const cashAccount = (await prisma.account.findUnique({ where: { code: "1010" } })) || (await prisma.account.findUnique({ where: { code: "1000" } }));
        const arAccount = (await prisma.account.findUnique({ where: { code: "1200" } })) || (await prisma.account.findUnique({ where: { code: "1100" } }));

        if (cashAccount && arAccount) {
          const jvCode = `JV-PAY-${payment.code}-${Date.now().toString().slice(-4)}`;
          const paymentLines = [
            {
              accountId: cashAccount.id,
              debit: paymentAmount,
              credit: 0,
              description: `Debit Cash/Bank for ${payment.code}`
            },
            {
              accountId: arAccount.id,
              debit: 0,
              credit: paymentAmount,
              description: `Credit Accounts Receivable for ${payment.code}`
            }
          ];
          await prisma.journalEntry.create({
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
                create: paymentLines
              }
            }
          });
          await updateAccountBalances(paymentLines);
        }
      } catch (glErr) {
        console.warn(`[GL WARNING] General ledger posting failed for payment ${payment.code}:`, glErr);
      }
      
      await logAudit(
        "CREATE",
        "Payment",
        payment.id,
        `Recorded payment of SR ${payment.amount.toLocaleString()} via ${code}. Total paid: SR ${newTotalPaid.toLocaleString()}.`,
        role
      );
      
      res.json(maskEntity(payment, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create Payment" });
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
        orderBy: { code: "asc" }
      });

      res.json(maskEntity(accounts, role));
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
              account: true
            }
          }
        },
        orderBy: { entryDate: "desc" },
        take: 100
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

      let totalDebit = 0;
      let totalCredit = 0;
      for (const line of lines) {
        totalDebit += Number(line.debit || 0);
        totalCredit += Number(line.credit || 0);
      }

      totalDebit = Number(totalDebit.toFixed(2));
      totalCredit = Number(totalCredit.toFixed(2));

      // Strict Double-Entry Balance Verification: totalDebit MUST EQUAL totalCredit
      if (Math.abs(totalDebit - totalCredit) > 0.001) {
        return res.status(400).json({
          error: "Unbalanced journal voucher. Total debit must strictly equal total credit.",
          code: "UNBALANCED_JOURNAL_ENTRY",
          totalDebit,
          totalCredit,
          discrepancy: Number(Math.abs(totalDebit - totalCredit).toFixed(2))
        });
      }

      const code = await generateCode("JournalEntry", "finance");

      const normalizedLines = lines.map((l: any) => ({
        accountId: l.accountId,
        debit: Number(l.debit || 0),
        credit: Number(l.credit || 0),
        description: l.description || null
      }));

      const entry = await prisma.journalEntry.create({
        data: {
          code,
          description,
          referenceType: referenceType || "MANUAL",
          referenceId: referenceId || null,
          status: "POSTED",
          totalDebit,
          totalCredit,
          lines: {
            create: normalizedLines
          }
        },
        include: {
          lines: {
            include: { account: true }
          }
        }
      });

      await updateAccountBalances(normalizedLines);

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
