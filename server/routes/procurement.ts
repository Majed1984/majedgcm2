import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, PurchaseOrderUpdateSchema, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, recalculateAccountBalances, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generatePurchaseOrderHtml } from "../lib/templates/purchaseOrderPdfTemplate";

const router = express.Router();

  router.get("/pos/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view") || shouldMask(role, "procurement_costs")) {
      return res.status(403).json({ error: "Access denied: Role cannot download unmasked Purchase Order PDFs." });
    }
    try {
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const html = generatePurchaseOrderHtml({ po });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_PO_${po.code}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate purchase order PDF:", e);
      return res.status(500).json({ error: "Failed to generate purchase order PDF", details: e.message });
    }
  });

  router.get("/pos", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view purchase orders." });
    }
    const items = await prisma.purchaseOrder.findMany({
      include: { items: true },
      orderBy: { createdAt: "desc" }
    });
    res.json(maskEntity(items, role));
  });


  router.post("/pos", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot issue purchase orders." });
    }
    try {
      const year = new Date().getFullYear();
      const count = await prisma.purchaseOrder.count();
      const code = `PO-${year}-${String(count + 1).padStart(6, '0')}`;
      
      const supplierName = req.body.supplierName || req.body.supplier || "General Vendor";
      const { projectId, items } = req.body;
      const totalAmount = (items || []).reduce((sum: number, it: any) => sum + (parseFloat(it.quantity) * parseFloat(it.unitPrice)), 0);

      const po = await prisma.purchaseOrder.create({
        data: {
          code,
          projectId,
          supplierName,
          totalAmount,
          status: "DRAFT"
        }
      });

      if (items && Array.isArray(items)) {
        for (const it of items) {
          await prisma.poItem.create({
            data: {
              poId: po.id,
              description: it.description,
              quantity: parseFloat(it.quantity),
              unitPrice: parseFloat(it.unitPrice),
              receivedQuantity: 0
            }
          });
        }
      }

      await logAudit(
        "CREATE",
        "PurchaseOrder",
        po.id,
        `Issued Purchase Order ${po.code} to ${po.supplierName} for SR ${po.totalAmount.toLocaleString()}`,
        role
      );

      res.json(po);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to issue purchase order" });
    }
  });


  router.get("/pos/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view purchase order details." });
    }
    const item = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true, grns: true }
    });
    if (!item) return res.status(404).json({ error: "Purchase Order not found" });
    res.json(maskEntity(item, role));
  });


  router.put("/pos/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "create") && !hasPermission(role, "procurement", "edit") && !hasPermission(role, "procurement", "approve")) {
      return res.status(403).json({ error: "Access denied: Role cannot update purchase orders." });
    }
    
    const validation = PurchaseOrderUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
    }

    try {
      const current = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "Not found" });

      if (validation.data.status && validation.data.status !== current.status) {
        if (["APPROVED", "REJECTED"].includes(validation.data.status) && !hasPermission(role, "procurement", "approve")) {
          return res.status(403).json({ error: "Access denied: Approving or rejecting a Purchase Order requires approval authority." });
        }
        if (!checkTransition("PurchaseOrder", current.status, validation.data.status)) {
          return res.status(400).json({ error: "Invalid status transition" });
        }
      }

      const po = await prisma.purchaseOrder.update({
        where: { id: req.params.id },
        data: validation.data
      });
      await logAudit(
        "UPDATE",
        "PurchaseOrder",
        po.id,
        `Updated Purchase Order ${po.code} status to ${po.status}`,
        role
      );
      res.json(maskEntity(po, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update Purchase Order" });
    }
  });

  // --- GRN (Goods Receipt Note) Endpoint ---

  router.post("/pos/:id/grn", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot record goods receipts." });
    }
    try {
      const poId = req.params.id;
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: poId },
        include: { items: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      if (!["APPROVED", "ORDERED", "GRN_PENDING"].includes(po.status)) {
        return res.status(400).json({
          error: `Cannot record GRN for Purchase Order in status ${po.status}. PO must be APPROVED, ORDERED, or GRN_PENDING.`,
          code: "INVALID_PO_STATUS_FOR_GRN"
        });
      }

      const { receivedBy, itemReceipts, items } = req.body;
      const receiptList: Array<{ itemId: string; qty: number }> = [];
      if (Array.isArray(items)) {
        for (const it of items) {
          const targetId = it.itemId || it.id;
          const recQty = parseFloat(it.receivedQuantity);
          if (!targetId || isNaN(recQty) || recQty < 0) {
            return res.status(400).json({ error: "GRN receipt quantities must be non-negative numbers." });
          }
          if (recQty > 0) receiptList.push({ itemId: targetId, qty: recQty });
        }
      } else if (itemReceipts && typeof itemReceipts === "object") {
        for (const [itemId, qty] of Object.entries(itemReceipts)) {
          const recQty = parseFloat(qty as string);
          if (isNaN(recQty) || recQty < 0) {
            return res.status(400).json({ error: "GRN receipt quantities must be non-negative numbers." });
          }
          if (recQty > 0) receiptList.push({ itemId, qty: recQty });
        }
      }

      for (const rec of receiptList) {
        const item = po.items.find((pi: any) => pi.id === rec.itemId);
        if (!item) {
          return res.status(400).json({ error: `PO item ${rec.itemId} does not belong to Purchase Order ${po.code}.` });
        }
        if (item.receivedQuantity + rec.qty > item.quantity + 0.0001) {
          return res.status(400).json({
            error: `Over-receipt blocked for "${item.description}": ordered ${item.quantity}, already received ${item.receivedQuantity}, attempted +${rec.qty}.`,
            code: "GRN_OVER_RECEIPT"
          });
        }
      }

      const code = await generateCode("Grn", "procurement");

      const grn = await prisma.$transaction(async (tx) => {
        const createdGrn = await tx.grn.create({
          data: {
            code,
            poId,
            receivedBy: receivedBy || "Storekeeper",
            receivedDate: new Date()
          }
        });

        for (const rec of receiptList) {
          await tx.poItem.update({
            where: { id: rec.itemId },
            data: { receivedQuantity: { increment: rec.qty } }
          });
        }

        const updatedPo = await tx.purchaseOrder.findUnique({
          where: { id: poId },
          include: { items: true }
        });

        let allFullyReceived = true;
        let zeroReceived = true;
        if (updatedPo && updatedPo.items) {
          for (const item of updatedPo.items) {
            if (item.receivedQuantity < item.quantity) {
              allFullyReceived = false;
            }
            if (item.receivedQuantity > 0) {
              zeroReceived = false;
            }
          }
        }

        let nextStatus = "ORDERED";
        if (allFullyReceived) nextStatus = "FULLY_RECEIVED";
        else if (!zeroReceived) nextStatus = "GRN_PENDING";

        await tx.purchaseOrder.update({
          where: { id: poId },
          data: { status: nextStatus }
        });

        return createdGrn;
      });

      await logAudit(
        "CREATE",
        "Grn",
        grn.id,
        `Logged Goods Receipt Note ${grn.code} for Purchase Order ${po.code}`,
        role
      );

      res.json(grn);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to log GRN and receive materials" });
    }
  });

  // --- 3-Way Matching & Vendor Invoice Approval Endpoints ---

  interface InvoiceLineItem {
    poItemId?: string;
    description?: string;
    quantity: number;
    unitPrice: number;
  }

  function evaluate3WayMatch(
    po: any,
    invoiceItems?: InvoiceLineItem[]
  ): {
    passed: boolean;
    code?: string;
    error?: string;
    discrepancies?: Array<{
      itemDescription: string;
      poQty: number;
      grnQty: number;
      invoiceQty: number;
      poPrice: number;
      invoicePrice: number;
      priceVariancePercent: number;
      qtyVariancePercent: number;
      reason: string;
    }>;
  } {
    const discrepancies: any[] = [];

    if (!po.items || po.items.length === 0) {
      return {
        passed: false,
        code: "NO_PO_ITEMS",
        error: "Purchase Order has no line items to match against."
      };
    }

    if (invoiceItems && invoiceItems.length > 0) {
      for (const invItem of invoiceItems) {
        const poItem = po.items.find(
          (it: any) =>
            (invItem.poItemId && it.id === invItem.poItemId) ||
            (invItem.description && it.description.toLowerCase().trim() === invItem.description.toLowerCase().trim())
        ) || (invoiceItems.length === 1 && po.items.length === 1 ? po.items[0] : null);

        if (!poItem) {
          discrepancies.push({
            itemDescription: invItem.description || "Unknown Item",
            poQty: 0,
            grnQty: 0,
            invoiceQty: invItem.quantity,
            poPrice: 0,
            invoicePrice: invItem.unitPrice,
            priceVariancePercent: 100,
            qtyVariancePercent: 100,
            reason: "Item not found on Purchase Order"
          });
          continue;
        }

        // 0% Price Tolerance: invoice unit price must exactly match PO unit price
        const priceDiff = Math.abs(Number(invItem.unitPrice) - Number(poItem.unitPrice));
        const priceVariance = poItem.unitPrice > 0 ? (priceDiff / poItem.unitPrice) : (priceDiff === 0 ? 0 : 1);

        // 5% Quantity Tolerance: invoice quantity must match GRN received quantity within 5%
        const grnQty = Number(poItem.receivedQuantity || 0);
        const invQty = Number(invItem.quantity);
        const qtyDiff = Math.abs(invQty - grnQty);
        const qtyVariance = grnQty > 0 ? (qtyDiff / grnQty) : (invQty === 0 ? 0 : 1);

        if (priceVariance > 0.0001 || qtyVariance > 0.05) {
          discrepancies.push({
            itemDescription: poItem.description,
            poQty: poItem.quantity,
            grnQty,
            invoiceQty: invQty,
            poPrice: poItem.unitPrice,
            invoicePrice: invItem.unitPrice,
            priceVariancePercent: Number((priceVariance * 100).toFixed(2)),
            qtyVariancePercent: Number((qtyVariance * 100).toFixed(2)),
            reason: priceVariance > 0.0001 && qtyVariance > 0.05
              ? "Both price variance (>0%) and quantity variance (>5%) exceed tolerance"
              : priceVariance > 0.0001
                ? "Price variance exceeds 0% tolerance"
                : "Quantity variance exceeds 5% tolerance"
          });
        }
      }
    } else {
      // If no explicit invoice items sent, verify PO line quantities against GRN receipts directly
      for (const poItem of po.items) {
        const poQty = Number(poItem.quantity);
        const grnQty = Number(poItem.receivedQuantity || 0);
        const qtyDiff = Math.abs(poQty - grnQty);
        const qtyVariance = poQty > 0 ? (qtyDiff / poQty) : 0;

        if (qtyVariance > 0.05) {
          discrepancies.push({
            itemDescription: poItem.description,
            poQty,
            grnQty,
            invoiceQty: poQty,
            poPrice: poItem.unitPrice,
            invoicePrice: poItem.unitPrice,
            priceVariancePercent: 0,
            qtyVariancePercent: Number((qtyVariance * 100).toFixed(2)),
            reason: `GRN received quantity (${grnQty}) deviates by ${(qtyVariance * 100).toFixed(1)}% from PO quantity (${poQty}), exceeding 5% tolerance`
          });
        }
      }
    }

    if (discrepancies.length > 0) {
      return {
        passed: false,
        code: "MATCHING_TOLERANCE_EXCEEDED",
        error: "3-Way Matching failed: Price variance exceeds 0% or quantity variance exceeds 5% tolerance",
        discrepancies
      };
    }

    return { passed: true };
  }

  // Verify 3-Way Match Check Endpoint (Dry-run)
  router.post("/pos/:id/verify-3way-match", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "procurement", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const match = evaluate3WayMatch(po, req.body.items);
      res.json(match);
    } catch (e: any) {
      res.status(500).json({ error: "Failed to evaluate 3-way match", message: e.message });
    }
  });

  // Approve Vendor Invoice via 3-Way Matching (by PO ID)
  router.post(["/pos/:id/vendor-invoices/approve", "/pos/:id/approve-vendor-invoice"], async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Role cannot approve vendor invoices." });
      }

      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const match = evaluate3WayMatch(po, req.body.items);
      if (!match.passed) {
        return res.status(400).json({
          error: match.error,
          code: match.code,
          discrepancies: match.discrepancies
        });
      }

      const invoiceNumber = req.body.invoiceNumber || `VINV-${Date.now().toString().slice(-6)}`;
      const existingJv = await prisma.journalEntry.findFirst({
        where: {
          referenceType: "VENDOR_INVOICE",
          referenceId: po.id,
          description: { contains: `(Invoice: ${invoiceNumber})` }
        }
      });
      if (existingJv) {
        return res.status(409).json({
          error: `Vendor Invoice ${invoiceNumber} has already been approved and posted for PO ${po.code} (${existingJv.code}).`,
          code: "DUPLICATE_VENDOR_INVOICE"
        });
      }

      await logAudit(
        "APPROVE",
        "VendorInvoice",
        po.id,
        `Approved Vendor Invoice ${invoiceNumber} for PO ${po.code} via automated 3-way matching (0% price tolerance, 5% qty tolerance)`,
        role
      );

      // Automated double-entry GL journal entry: Debit 5010 Expense, Credit 2010 AP
      await postVendorInvoiceGl(po, invoiceNumber, req.body.items);

      res.json({
        success: true,
        matched: true,
        poId: po.id,
        poCode: po.code,
        invoiceNumber,
        message: "Vendor invoice verified and approved successfully under 3-way matching rules (0% price tolerance, 5% quantity tolerance)."
      });
    } catch (e: any) {
      res.status(500).json({ error: "Failed to approve vendor invoice", message: e.message });
    }
  });

  // Helper for automated GL Journal Entry posting upon vendor invoice approval
  async function postVendorInvoiceGl(po: any, invoiceNumber: string, items?: any[]) {
    try {
      let expenseAccount = await prisma.account.findUnique({ where: { code: "5010" } });
      if (!expenseAccount) {
        expenseAccount = await prisma.account.findFirst({ where: { type: "EXPENSE" } });
      }
      let apAccount = await prisma.account.findUnique({ where: { code: "2010" } });
      if (!apAccount) {
        apAccount = await prisma.account.findFirst({ where: { type: "LIABILITY" } });
      }

      if (expenseAccount && apAccount) {
        const invoiceItems = items || [];
        const invoiceTotal = invoiceItems.length > 0
          ? invoiceItems.reduce((sum: number, it: any) => sum + (Number(it.quantity || 0) * Number(it.unitPrice || 0)), 0)
          : po.totalAmount;
        const amountToPost = Number(Number(invoiceTotal).toFixed(2));

        if (amountToPost > 0) {
          const jvCode = await generateCode("JournalEntry", "finance");
          await prisma.journalEntry.create({
            data: {
              code: jvCode,
              entryDate: new Date(),
              description: `Automated 3-way match AP accrual for PO ${po.code} (Invoice: ${invoiceNumber})`,
              referenceType: "VENDOR_INVOICE",
              referenceId: po.id,
              status: "POSTED",
              totalDebit: amountToPost,
              totalCredit: amountToPost,
              lines: {
                create: [
                  {
                    accountId: expenseAccount.id,
                    debit: amountToPost,
                    credit: 0,
                    description: `Debit Operating Expense for PO ${po.code} - Invoice ${invoiceNumber}`
                  },
                  {
                    accountId: apAccount.id,
                    debit: 0,
                    credit: amountToPost,
                    description: `Credit Accounts Payable for PO ${po.code} - Invoice ${invoiceNumber}`
                  }
                ]
              }
            }
          });
          await recalculateAccountBalances(prisma);
        }
      }
    } catch (glErr) {
      console.warn(`[GL WARNING] General ledger posting failed for vendor invoice ${invoiceNumber}:`, glErr);
    }
  }

  // Approve Vendor Invoice via 3-Way Matching (Root Endpoint)
  router.post("/vendor-invoices/approve", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Role cannot approve vendor invoices." });
      }

      const { poId, invoiceNumber, items } = req.body;
      if (!poId) {
        return res.status(400).json({ error: "poId is required to perform 3-way matching." });
      }

      const po = await prisma.purchaseOrder.findUnique({
        where: { id: poId },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const match = evaluate3WayMatch(po, items);
      if (!match.passed) {
        return res.status(400).json({
          error: match.error,
          code: match.code,
          discrepancies: match.discrepancies
        });
      }

      const invNum = invoiceNumber || `VINV-${Date.now().toString().slice(-6)}`;
      const existingJv = await prisma.journalEntry.findFirst({
        where: {
          referenceType: "VENDOR_INVOICE",
          referenceId: po.id,
          description: { contains: `(Invoice: ${invNum})` }
        }
      });
      if (existingJv) {
        return res.status(409).json({
          error: `Vendor Invoice ${invNum} has already been approved and posted for PO ${po.code} (${existingJv.code}).`,
          code: "DUPLICATE_VENDOR_INVOICE"
        });
      }

      await logAudit(
        "APPROVE",
        "VendorInvoice",
        po.id,
        `Approved Vendor Invoice ${invNum} for PO ${po.code} via automated 3-way matching`,
        role
      );

      // Automated double-entry GL journal entry: Debit 5010 Expense, Credit 2010 AP
      await postVendorInvoiceGl(po, invNum, items);

      res.json({
        success: true,
        matched: true,
        poId: po.id,
        poCode: po.code,
        invoiceNumber: invNum,
        message: "Vendor invoice verified and approved successfully under 3-way matching rules (0% price tolerance, 5% quantity tolerance)."
      });
    } catch (e: any) {
      res.status(500).json({ error: "Failed to approve vendor invoice", message: e.message });
    }
  });

export default router;
