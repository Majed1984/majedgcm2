import { sendRouteError, sendServerError } from "../../lib/http-runtime";
import { postingBank } from "../../services/posting-bank";
import express from "express";
import crypto from "crypto";
import QRCode from "qrcode";
import { prisma, hasPermission, shouldMask, maskEntity, logAudit, roundHalala, getSystemSettings, withSerializableTransaction, notifyApproverRoles } from "../../utils";
import { APPROVAL_ROUTING_MATRIX } from "../../../src/lib/approvalRouting";
import { ThreeWayMatchingService } from "../../modules/procurement/three-way-matching.service";
import { SiteRequisitionService } from "../../modules/procurement/site-requisition.service";
import { ZatcaQrTlvService } from "../../modules/zatca/zatca-qr-tlv.service";
import { ZatcaUblBuilderService, UblInvoiceLineInput } from "../../modules/zatca/zatca-ubl-builder.service";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { executeDurableInvoiceIssuance, sendIssuanceError } from "../finance";

const apiRouter = express.Router();

function procurementRequisitionView(record: any, role: string): any {
  if (Array.isArray(record)) return record.map(item => procurementRequisitionView(item, role));
  const result = maskEntity(record, role);
  if (record?.items && !shouldMask(role, "procurement_costs")) result.items = result.items.map((item: any, index: number) => ({ ...item, estimatedCost: record.items[index].estimatedCost }));
  return result;
}
apiRouter.patch("/procurement/requisitions/:id/estimates", async (req, res) => {
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, "procurement", "edit") || shouldMask(actor.role, "procurement_costs")) return res.status(403).json({ error: "Procurement price-review authority required" });
  try {
    const note = typeof req.body.note === "string" ? req.body.note.trim() : "";
    if (!note || note.length > 2000 || !Array.isArray(req.body.items)) return res.status(400).json({ error: "A price-review note and all line estimates are required" });
    const updated = await withSerializableTransaction(async tx => {
      await tx.siteMaterialRequisition.updateMany({ where: { id: req.params.id }, data: { updatedAt: new Date() } });
      const record = await tx.siteMaterialRequisition.findUnique({ where: { id: req.params.id }, include: { items: true } });
      if (!record) throw Object.assign(new Error("Requisition not found"), { httpStatus: 404 });
      if (!["DRAFT", "PENDING_APPROVAL"].includes(record.status)) throw Object.assign(new Error("Approved/processed material prices cannot be rewritten; use an approved amendment."), { httpStatus: 409 });
      if (req.body.items.length !== record.items.length || new Set(req.body.items.map((item: any) => item.id)).size !== record.items.length) throw Object.assign(new Error("Review every original request line exactly once"), { httpStatus: 400 });
      for (const item of req.body.items) {
        const original = record.items.find(line => line.id === item.id); const value = Number(item.estimatedCost);
        if (!original || item.estimatedCost === "" || item.estimatedCost === null || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(original.quantity * value * 100))) throw Object.assign(new Error("Invalid material unit estimate"), { httpStatus: 400 });
        await tx.siteMaterialRequisitionItem.update({ where: { id: original.id }, data: { estimatedCost: roundHalala(value) } });
      }
      await logAudit("UPDATE", "SiteMaterialRequisition", record.id, `Procurement reviewed unit estimates for ${record.code}: ${note}`, actor, tx);
      return tx.siteMaterialRequisition.findUniqueOrThrow({ where: { id: record.id }, include: { items: true } });
    });
    res.json(procurementRequisitionView(updated, actor.role));
  } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, "Unable to update material estimates", () => ({ error: e.httpStatus ? e.message : "Unable to update material estimates" })); }
});

// ============================================================================
// 1. POST /api/procurement/requisitions: Create and submit material requisition
// ============================================================================
apiRouter.post("/procurement/requisitions", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "create")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to create procurement requisitions." });
  }

  try {
    const { code, projectId, stageId, requestedBy, requiredDate, notes, items } = req.body;

    if (!projectId) {
      return res.status(400).json({ error: "projectId is required" });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "At least one requisition item is required" });
    }

    const authenticatedRequester =
      user?.email || user?.id || requestedBy || user?.name || role;

    const requisition = await SiteRequisitionService.createRequisition(
      {
        code,
        projectId,
        stageId,
        requestedBy: authenticatedRequester,
        requiredDate,
        notes,
        items,
      },
      true
    );

    await logAudit(
      "CREATE",
      "SiteMaterialRequisition",
      requisition.id,
      `Submitted Site Material Requisition ${requisition.code} for project ${projectId}`,
      user || role
    );

    if (requisition.status === "PENDING_APPROVAL") {
      await notifyApproverRoles(
        APPROVAL_ROUTING_MATRIX.site_requisition.requiredRoles,
        "Site Material Requisition Pending Approval",
        `Site Material Requisition ${requisition.code} requires Procurement Manager or Finance Manager approval.`,
        { excludeUserId: user?.id, projectId }
      ).catch(() => {});
    }

    res.status(201).json(maskEntity(requisition, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to create requisition", () => ({ error: e.message }));
  }
});

// GET /api/procurement/requisitions: List material requisitions
apiRouter.get("/procurement/requisitions", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "procurement", "view")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to view procurement requisitions." });
  }

  try {
    const { projectId, stageId, status } = req.query;
    const where: any = {};
    if (projectId) where.projectId = projectId as string;
    if (stageId) where.stageId = stageId as string;
    if (status) where.status = status as string;

    const requisitions = await prisma.siteMaterialRequisition.findMany({
      where,
      include: {
        items: true,
        project: true,
        stage: true,
        purchaseOrders: true,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json(procurementRequisitionView(requisitions, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list requisitions");
  }
});

// GET /api/procurement/requisitions/:id: Get single requisition with budget check
apiRouter.get("/procurement/requisitions/:id", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "procurement", "view")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to view procurement requisition details." });
  }

  try {
    const requisition = await prisma.siteMaterialRequisition.findUnique({
      where: { id: req.params.id },
      include: {
        items: true,
        project: true,
        stage: true,
        purchaseOrders: true,
      },
    });

    if (!requisition) {
      return res.status(404).json({ error: "Requisition not found" });
    }

    let budgetCheck = null;
    if (requisition.stageId) {
      budgetCheck = await SiteRequisitionService.validateBudget(requisition.id);
    }

    res.json({
      requisition: procurementRequisitionView(requisition, role),
      budgetCheck: maskEntity(budgetCheck, role),
    });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch requisition");
  }
});

// ============================================================================
// 2. PATCH / PUT /api/procurement/requisitions/:id/approve: Approve SMR and update stage budget
// ============================================================================
const handleApproveRequisition = async (req: express.Request, res: express.Response) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "approve")) {
    return res.status(403).json({ error: "Access denied. Only authorized procurement/finance approvers can approve requisitions." });
  }

  try {
    const approved = await SiteRequisitionService.approveRequisition(req.params.id, user || role);
    res.json(maskEntity(approved, role));
  } catch (e: any) {
    if (e.message && e.message.includes("SOD_VIOLATION")) {
      return sendRouteError(res, req, e, 403, "Unable to complete the request.", () => ({ error: e.message, code: "SOD_VIOLATION" }));
    }
    if (e.message && e.message.includes("INVALID_TRANSITION")) {
      return sendRouteError(res, req, e, 400, "Unable to complete the request.", () => ({ error: e.message, code: "INVALID_TRANSITION" }));
    }
    if (e.message && (e.message.includes("Budget Exceeded") || e.message.includes("Budget overrun"))) {
      return sendRouteError(res, req, e, 400, "Unable to complete the request.", () => ({ error: e.message, code: "BUDGET_EXCEEDED" }));
    }
    sendServerError(res, req, e, "Failed to approve requisition");
  }
};

apiRouter.patch("/procurement/requisitions/:id/approve", handleApproveRequisition);
apiRouter.put("/procurement/requisitions/:id/approve", handleApproveRequisition);
apiRouter.post("/procurement/requisitions/:id/approve", handleApproveRequisition);

// PATCH /api/procurement/requisitions/:id/reject: Reject SMR and rollback committed budget
apiRouter.patch("/procurement/requisitions/:id/reject", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "procurement", "edit")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to reject requisitions." });
  }

  try {
    const { reason } = req.body || {};
    const rejected = await SiteRequisitionService.rejectOrCancelRequisition({
      requisitionId: req.params.id,
      action: "REJECTED",
      reason,
      role: user?.email || user?.name || role,
    });
    res.json(maskEntity(rejected, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to reject requisition");
  }
});

// PATCH /api/procurement/requisitions/:id/cancel: Cancel SMR and rollback committed budget
apiRouter.patch("/procurement/requisitions/:id/cancel", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "procurement", "approve") && !hasPermission(role, "procurement", "create")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to cancel requisitions." });
  }

  try {
    const { reason } = req.body || {};
    const cancelled = await SiteRequisitionService.rejectOrCancelRequisition({
      requisitionId: req.params.id,
      action: "CANCELLED",
      reason,
      role: user?.email || user?.name || role,
    });
    res.json(maskEntity(cancelled, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to cancel requisition");
  }
});

// POST /api/procurement/requisitions/:id/create-po: Create PO from approved SMR
apiRouter.post("/procurement/requisitions/:id/create-po", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "procurement", "approve")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to issue Purchase Orders." });
  }

  try {
    const { supplierName } = req.body;
    if (!supplierName) {
      return res.status(400).json({ error: "supplierName is required" });
    }

    const po = await SiteRequisitionService.createPurchaseOrderFromRequisition({
      requisitionId: req.params.id,
      supplierName,
      role: user?.email || user?.name || role,
    });

    res.status(201).json(maskEntity(po, role));
  } catch (e: any) {
    if (e.message && e.message.includes("Cannot create Purchase Order")) {
      return sendRouteError(res, req, e, 400, "Unable to complete the request.", () => ({ error: e.message, code: "INVALID_SMR_STATE" }));
    }
    sendServerError(res, req, e, "Failed to create PO from requisition");
  }
});

// ============================================================================
// 3. POST /api/procurement/vendor-bills: Submit supplier bill & run ThreeWayMatching
// ============================================================================
apiRouter.post("/procurement/vendor-bills", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "finance", "create")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to submit vendor bills." });
  }

  try {
    const { poId, vendorBillNo, supplierName, billItems, simulateGlFailure } = req.body;

    if (!poId) {
      return res.status(400).json({ error: "poId is required" });
    }
    if (!vendorBillNo || !String(vendorBillNo).trim()) {
      return res.status(400).json({ error: "vendorBillNo is required" });
    }
    if (!billItems || !Array.isArray(billItems) || billItems.length === 0) {
      return res.status(400).json({ error: "billItems must be a non-empty array" });
    }

    const simFail =
      req.headers["x-simulate-gl-failure"] === "true" || simulateGlFailure === true;

    const { vendorBill, matchResult, journalEntry } =
      await ThreeWayMatchingService.processAndPostVendorBill({
        poId,
        vendorBillNo,
        supplierName,
        billItems,
        user,
        role,
        requireStrictApproval: false,
        simulateGlFailure: simFail,
      });

    res.status(201).json({
      vendorBill: maskEntity(vendorBill, role),
      matchResult,
      journalEntry: journalEntry ? maskEntity(journalEntry, role) : null,
    });
  } catch (e: any) {
    if (e.statusCode === 423 || e.httpStatus === 423) {
      return sendRouteError(res, req, e, 423, "Unable to complete the request.", () => ({ error: e.message, code: e.code || "ACCOUNTING_PERIOD_LOCKED" }));
    }
    if (e.statusCode === 404) {
      return sendRouteError(res, req, e, 404, "Unable to complete the request.", () => ({ error: e.message }));
    }
    if (e.statusCode === 400 || e.code === "INVALID_BILL_ITEM" || e.code === "NO_PO_ITEMS") {
      return sendRouteError(res, req, e, 400, "Unable to complete the request.", () => ({ error: e.message, code: e.code }));
    }
    if (e.statusCode === 409 || e.code === "DUPLICATE_VENDOR_BILL") {
      return sendRouteError(res, req, e, 409, "Duplicate vendor bill submission", () => ({
        error: e.message || "Duplicate vendor bill submission",
        code: "DUPLICATE_VENDOR_BILL",
        existingBillId: e.existingBillId,
      }));
    }
    const status = e.statusCode || e.httpStatus;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to process vendor bill");
  }
});

// POST /api/procurement/vendor-bills/:id/approve-override: Finance override approval for DISCREPANCY bills
apiRouter.post("/procurement/vendor-bills/:id/approve-override", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Finance approval permission required to override-approve vendor bills." });
  }
  try {
    const result = await ThreeWayMatchingService.approveOverrideVendorBill({
      billId: req.params.id,
      reason: req.body?.reason,
      user,
      role,
    });
    res.json({
      vendorBill: maskEntity(result.vendorBill, role),
      journalEntry: result.journalEntry ? maskEntity(result.journalEntry, role) : null,
    });
  } catch (e: any) {
    const status = e?.statusCode || e?.httpStatus;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to override-approve vendor bill");
  }
});

// POST /api/procurement/vendor-bills/:id/cancel: Cancel unapproved / discrepancy vendor bill
apiRouter.post("/procurement/vendor-bills/:id/cancel", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to cancel vendor bills." });
  }
  try {
    const cancelled = await ThreeWayMatchingService.cancelVendorBill({
      billId: req.params.id,
      reason: req.body?.reason,
      user,
      role,
    });
    res.json({ vendorBill: maskEntity(cancelled, role) });
  } catch (e: any) {
    const status = e?.statusCode || e?.httpStatus;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    sendServerError(res, req, e, "Failed to cancel vendor bill");
  }
});

// GET /api/procurement/vendor-bills: List vendor bills
apiRouter.get("/procurement/vendor-bills", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "procurement", "view") && !hasPermission(role, "finance", "view")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to view vendor bills." });
  }

  try {
    const bills = await prisma.vendorBill.findMany({
      include: {
        billItems: true,
        bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } },
        po: {
          include: {
            items: true,
            grns: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json(maskEntity(bills, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list vendor bills");
  }
});

// POST /api/procurement/vendor-bills/:id/pay: Settle an approved vendor bill & post AP GL payment
apiRouter.post("/procurement/vendor-bills/:id/pay", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Finance permission required to settle vendor bills." });
  }

  try {
    const result = await withSerializableTransaction(async (tx) => {
      const bill = await tx.vendorBill.findUnique({ where: { id: req.params.id } });
      if (!bill) {
        const err: any = new Error("Vendor bill not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (bill.status === "PAID") {
        const err: any = new Error("Vendor bill is already settled (PAID).");
        err.httpStatus = 409;
        throw err;
      }
      if (bill.status !== "APPROVED") {
        const err: any = new Error(`Only APPROVED vendor bills can be paid (current status: ${bill.status}).`);
        err.httpStatus = 400;
        throw err;
      }

      const amount = roundHalala(bill.totalAmount);
      if (amount <= 0) {
        const err: any = new Error("Vendor bill total must be greater than zero.");
        err.httpStatus = 400;
        throw err;
      }

      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const apAccount = await tx.account.findUnique({ where: { code: "2010" } });
      const bank = await postingBank(tx, req.body.bankAccountId);
      const cashAccount = bank?.glAccount ?? await tx.account.findUnique({ where: { code: "1010" } });
      if (!apAccount?.isActive || !cashAccount?.isActive) {
        const err: any = new Error("Required GL accounts (2010 AP / 1010 Cash & Bank) are missing.");
        err.httpStatus = 500;
        throw err;
      }

      const paymentDate = req.body?.paymentDate ? new Date(req.body.paymentDate) : new Date();
      if (Number.isNaN(paymentDate.getTime())) {
        const err: any = new Error("Invalid paymentDate provided.");
        err.httpStatus = 400;
        throw err;
      }
      await AccountingAutomationService.assertAccountingPeriodOpen(paymentDate, tx);

      const paymentRef = String(req.body?.reference || "").trim() || `WIRE-${bill.code}`;
      const jvCode = `JV-AP-${bill.code}-${Date.now().toString().slice(-4)}`;

      const journalEntry = await tx.journalEntry.create({
        data: {
          code: jvCode,
          entryDate: paymentDate,
          description: `AP settlement for Vendor Bill ${bill.code} (${bill.supplierName}) — Ref: ${paymentRef}`,
          referenceType: "VENDOR_BILL_PAYMENT",
          referenceId: bill.id,
          status: "POSTED",
          totalDebit: amount,
          totalCredit: amount,
          lines: {
            create: [
              {
                accountId: apAccount.id,
                debit: amount,
                credit: 0,
                description: `Debit Accounts Payable (2010) for ${bill.code}`,
              },
              {
                accountId: cashAccount.id,
                debit: 0,
                credit: amount,
                description: `Credit Cash & Bank (${cashAccount.code}) for ${bill.code} (${paymentRef})`,
              },
            ],
          },
        },
        include: { lines: { include: { account: true } } },
      });

      await tx.account.update({
        where: { id: apAccount.id },
        data: { balance: { decrement: amount } },
      });
      await tx.account.update({
        where: { id: cashAccount.id },
        data: { balance: { decrement: amount } },
      });

      // Wave C3/C5: Optional Treasury BankAccount balance sync & structural FK persistence on AP payment
      const resolvedBankId = bank?.id ?? null;
      if (bank) {
        await tx.bankAccount.update({
          where: { id: bank.id },
          data: { currentBalance: { decrement: amount } },
        });
      }

      const updatedBill = await tx.vendorBill.update({
        where: { id: bill.id },
        data: {
          status: "PAID",
          bankAccountId: resolvedBankId,
          paidAt: paymentDate,
        },
        include: {
          bankAccount: { select: { id: true, code: true, bankName: true, accountName: true } },
        },
      });

      await logAudit(
        "UPDATE",
        "VendorBill",
        bill.id,
        `Settled Vendor Bill ${bill.code} (${bill.supplierName}) for SAR ${amount.toFixed(2)}. Posted ${journalEntry.code} (Dr 2010 / Cr ${cashAccount.code}).`,
        user || role,
        tx
      );

      return { bill: updatedBill, journalEntry };
    });

    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to settle vendor bill", () => ({ error: e.message || "Failed to settle vendor bill", ...(e.code ? { code: e.code } : {}) }));
  }
});

// 4. POST /api/projects/:id/ipc is served by server/routes/projects.ts (createProjectClaim)
// Legacy shadowed handler removed in Wave P3 to enforce FIDIC IPC locks, SoD, and idempotency.

// ============================================================================
// 5. POST /api/finance/invoices/:id/zatca-sign: Durable UBL XML, Phase 2 TLV QR & stamp
// ============================================================================
apiRouter.post("/finance/invoices/:id/zatca-sign", async (req, res) => {
  const user = (req as any).user;
  const role = (user?.role as string) || "Viewer";
  if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
    return res.status(403).json({ error: "Access denied. Insufficient permission to sign and issue invoices." });
  }

  try {
    const simulatePostGatewayDbFailure =
      req.headers["x-simulate-post-gateway-db-failure"] === "true" ||
      req.body?.simulatePostGatewayDbFailure === true;

    const outcome = await executeDurableInvoiceIssuance({
      invoiceId: req.params.id,
      user,
      role,
      alreadyIssuedStatusCode: 409,
      simulatePostGatewayDbFailure,
    });

    if (!outcome.ok) {
      return sendIssuanceError(res, req, outcome);
    }

    const persistedQr = outcome.qrCode || "";
    let qrSvg = "";
    let qrDataUrl = "";
    if (persistedQr) {
      qrSvg = await QRCode.toString(persistedQr, { type: "svg", margin: 1, width: 160 });
      qrDataUrl = await QRCode.toDataURL(persistedQr, { margin: 1, width: 160 });
    }

    return res.status(outcome.httpStatus).json({
      success: true,
      clearanceStatus: outcome.clearanceStatus,
      simulationMode: outcome.simulationMode,
      complianceStatus: outcome.complianceStatus,
      recoveredFromAcceptedSubmission: outcome.recoveredFromAcceptedSubmission || false,
      invoice: maskEntity(outcome.invoice, role),
      uuid: outcome.uuid,
      invoiceHash: outcome.invoiceHash,
      previousInvoiceHash: outcome.previousInvoiceHash,
      qrCode: persistedQr,
      qrSvg,
      qrDataUrl,
      ublXml: outcome.ublXml,
      journalEntry: maskEntity(outcome.journalEntry, role),
    });
  } catch (e: any) {
    const status = e?.statusCode || e?.httpStatus;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Unable to complete the request.", () => ({ error: e.message, ...(e.code ? { code: e.code } : {}) }));
    }
    if (process.env.NODE_ENV !== "production" && e?.message?.includes("SIMULATED_POST_GATEWAY_PERSISTENCE_FAILURE")) {
      // The recovery rehearsal needs a stable marker, never the simulated exception text.
      return res.status(500).json({
        error: "Unable to persist the gateway response",
        code: "POST_GATEWAY_PERSISTENCE_FAILED",
        requestId: res.getHeader("X-Request-ID"),
      });
    }
    return sendServerError(res, req, e, "Failed to sign invoice with ZATCA Phase 2");
  }
});

// GET /api/finance/invoices/:id/ubl-xml: Download/View ZATCA UBL 2.1 XML
// Returns the exact persisted signed XML artifact if the invoice has been accepted/issued.
apiRouter.get("/finance/invoices/:id/ubl-xml", async (req, res) => {
  const role = (req as any).user?.role as string || "Viewer";
  if ((!hasPermission(role, "finance", "view") && !hasPermission(role, "invoices", "view")) || shouldMask(role, "finance_totals")) {
    return res.status(403).json({ error: "Access denied. Financial clearance required to view UBL XML." });
  }

  try {
    const inv = await prisma.financeInvoice.findUnique({
      where: { id: req.params.id },
      include: { client: true, request: true, lines: { orderBy: { lineNumber: "asc" } } },
    });
    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    // Serve persisted immutable signed XML artifact when available
    if (inv.zatcaSignedXml) {
      res.setHeader("Content-Type", "application/xml");
      res.setHeader("Content-Disposition", `attachment; filename="ZATCA_${inv.code}.xml"`);
      return res.send(inv.zatcaSignedXml);
    }

    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);
    const baseAmount = roundHalala(inv.amount);
    const vatAmount = inv.vatAmount !== null && inv.vatAmount !== undefined ? roundHalala(inv.vatAmount) : roundHalala(baseAmount * vatRate);
    const totalAmount = inv.grossAmount !== null && inv.grossAmount !== undefined ? roundHalala(inv.grossAmount) : roundHalala(baseAmount + vatAmount);

    const ublLines: UblInvoiceLineInput[] | undefined =
      inv.lines && inv.lines.length > 0
        ? inv.lines.map((l, idx) => ({
            id: String(l.lineNumber || idx + 1),
            name: l.description,
            quantity: roundHalala(l.quantity),
            unitCode: l.unitCode || "PCE",
            unitPrice: roundHalala(l.unitPrice),
            vatRate: Number(l.vatRate ?? vatRate),
            lineExtensionAmount: roundHalala(l.lineExtensionAmount),
          }))
        : undefined;

    const finalBuild = ZatcaUblBuilderService.buildInvoiceXml({
      uuid: inv.zatcaUuid || crypto.randomUUID(),
      code: inv.code,
      previousInvoiceHash: inv.zatcaPreviousInvoiceHash || undefined,
      qrCodeBase64: inv.zatcaQrCode || undefined,
      seller: {
        name: settings.companyName,
        vatNumber: settings.vatRegistrationNumber,
        crNumber: settings.crNumber,
        street: settings.street,
        buildingNumber: settings.buildingNumber,
        city: settings.city,
        postalZone: settings.postalZone,
      },
      buyer: {
        name: inv.client?.name || "",
        vatNumber: inv.client?.vatNumber || undefined,
        street: inv.client?.street || undefined,
        buildingNumber: inv.client?.buildingNumber || undefined,
        city: inv.client?.city || undefined,
        postalZone: inv.client?.postalZone || undefined,
      },
      lines: ublLines,
      baseAmount,
      vatAmount,
      totalWithVat: totalAmount,
      lineDescription: inv.request?.description || `Tax Invoice ${inv.code}`,
    });

    res.setHeader("Content-Type", "application/xml");
    res.setHeader("Content-Disposition", `attachment; filename="ZATCA_${inv.code}.xml"`);
    res.send(finalBuild.xml);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate UBL XML");
  }
});

export default apiRouter;
