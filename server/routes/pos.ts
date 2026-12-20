import { sendRouteError, sendServerError } from "../lib/http-runtime";
import { submitFiscalDocument } from "../services/fiscal-documents";
import express from "express";
import crypto from "crypto";
import QRCode from "qrcode";
import {
  prisma,
  generateCode,
  hasPermission,
  maskEntity,
  logAudit,
  roundHalala,
  getSystemSettings,
  withSerializableTransaction,
  escapeHtml,
} from "../utils";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { zatcaProvider, ZATCA_GENESIS_PIH } from "../lib/zatcaProvider";

const router = express.Router();

async function ensureDefaultWarehouse(tx: any) {
  let wh = await tx.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
  if (!wh) wh = await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  if (!wh) {
    wh = await tx.warehouse.create({
      data: {
        code: "WH-MAIN",
        name: "Main Yanbu Central Warehouse",
        location: "Yanbu Industrial City, KSA",
        isDefault: true,
        isActive: true,
      },
    });
  }
  return wh;
}

async function ensureWalkInClient(tx: any) {
  let walkIn = await tx.client.findUnique({ where: { code: "CLI-WALKIN-B2C" } });
  if (!walkIn) {
    walkIn = await tx.client.create({
      data: {
        code: "CLI-WALKIN-B2C",
        name: "Walk-In Retail Customer (B2C)",
        type: "Individual",
        city: "Yanbu",
        country: "SA",
        status: "ACTIVE",
      },
    });
  }
  return walkIn;
}

// ============================================================================
// 1. CASHIER SESSIONS (OPEN, ACTIVE, LIST, CLOSE & RECONCILE)
// ============================================================================
router.get("/sessions", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const sessions = await prisma.posSession.findMany({
      include: {
        warehouse: true,
        _count: { select: { sales: true } },
      },
      orderBy: { openedAt: "desc" },
      take: 50,
    });
    res.json(maskEntity(sessions, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch POS sessions");
  }
});

router.get("/sessions/active", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const allowAnyCashier =
      req.query.all === "true" && (hasPermission(role, "finance", "approve") || hasPermission(role, "admin", "view"));
    const where: any = { status: "OPEN" };
    if (!allowAnyCashier && user?.id) {
      where.cashierUserId = user.id;
    }
    if (req.query.warehouseId) {
      where.warehouseId = String(req.query.warehouseId);
    }
    let active = await prisma.posSession.findFirst({
      where,
      include: { warehouse: true, _count: { select: { sales: true } } },
      orderBy: { openedAt: "desc" },
    });
    if (!active && !allowAnyCashier && user?.name) {
      active = await prisma.posSession.findFirst({
        where: {
          status: "OPEN",
          cashierUserId: null,
          cashierName: user.name,
          ...(req.query.warehouseId ? { warehouseId: String(req.query.warehouseId) } : {}),
        },
        include: { warehouse: true, _count: { select: { sales: true } } },
        orderBy: { openedAt: "desc" },
      });
    }
    res.json(active ? maskEntity(active, role) : null);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch active POS session");
  }
});

router.post("/sessions/open", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "rfqs", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const openingCash = roundHalala(Math.max(0, Number(req.body?.openingCash || 0)));
    const cashierName = String(req.body?.cashierName || user?.name || user?.email || role).trim();
    const sessionCode = await generateCode("PosSession", "pos");

    const session = await withSerializableTransaction(async (tx) => {
      const wh = req.body?.warehouseId
        ? await tx.warehouse.findUnique({ where: { id: String(req.body.warehouseId) } })
        : await ensureDefaultWarehouse(tx);
      if (!wh) {
        const err: any = new Error("Warehouse not found.");
        err.httpStatus = 404;
        throw err;
      }

      const existingOpen = await tx.posSession.findFirst({
        where: { warehouseId: wh.id, status: "OPEN", cashierName },
      });
      if (existingOpen) {
        const err: any = new Error(`Cashier '${cashierName}' already has an open POS session (${existingOpen.code}) at ${wh.code}. Close it before opening a new one.`);
        err.httpStatus = 409;
        throw err;
      }

      const created = await tx.posSession.create({
        data: {
          code: sessionCode,
          warehouseId: wh.id,
          cashierUserId: user?.id || null,
          cashierName,
          openingCash,
          expectedCash: openingCash,
          status: "OPEN",
          notes: req.body?.notes ? String(req.body.notes).trim() : null,
        },
        include: { warehouse: true },
      });

      await logAudit("CREATE", "PosSession", created.id, `Opened POS Cashier Session ${created.code} at ${wh.code} with opening float SAR ${openingCash.toFixed(2)}`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(session, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to open POS session", () => ({ error: e.message || "Failed to open POS session" }));
  }
});

router.post("/sessions/:id/close", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    const isSupervisorApprover =
      hasPermission(role, "finance", "approve") ||
      ["Supervisor", "Admin", "System Admin", "Finance Manager", "MD / Executive Director"].includes(role);
    if (!isSupervisorApprover) {
      return res.status(403).json({ error: "Supervisor or Finance approval is required to close a POS session.", code: "POS_CLOSE_SUPERVISOR_REQUIRED" });
    }

    const countedCash = roundHalala(Math.max(0, Number(req.body?.countedCash ?? 0)));

    const closed = await withSerializableTransaction(async (tx) => {
      const session = await tx.posSession.findUnique({ where: { id: req.params.id } });
      if (!session) {
        const err: any = new Error("POS session not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (session.status === "CLOSED") {
        const err: any = new Error(`POS session ${session.code} is already closed.`);
        err.httpStatus = 409;
        throw err;
      }
      if (session.cashierUserId && user?.id && session.cashierUserId === user.id) {
        throw Object.assign(
          new Error("A different supervisor must approve closing this POS session."),
          { httpStatus: 403, code: "POS_CLOSE_DIFFERENT_SUPERVISOR_REQUIRED" }
        );
      }

      const cashVariance = roundHalala(countedCash - session.expectedCash);
      let varianceJv: any = null;
      if (Math.abs(cashVariance) >= 0.01) {
        const closeDate = new Date();
        await AccountingAutomationService.assertAccountingPeriodOpen(closeDate, tx);
        await AccountingAutomationService.ensureChartOfAccounts(tx);
        const cashAcc = await tx.account.findUnique({ where: { code: "1010" } });
        const overShortAcc = await tx.account.upsert({
          where: { code: "5095" },
          update: {},
          create: {
            code: "5095",
            name: "POS Cash Over/Short",
            nameAr: "فروقات صندوق نقاط البيع",
            type: "EXPENSE",
            category: "OPEX",
            currency: "SAR",
            isActive: true,
          },
        });
        if (cashAcc && overShortAcc) {
          const absVar = roundHalala(Math.abs(cashVariance));
          const varJvCode = await AccountingAutomationService.generateJvCode("JV-POS-VAR", tx);
          const isShortage = cashVariance < 0;
          varianceJv = await tx.journalEntry.create({
            data: {
              code: varJvCode,
              entryDate: closeDate,
              description: `POS Session ${session.code} Cash ${isShortage ? "Shortage" : "Overage"} (Expected ${session.expectedCash.toFixed(2)}, Counted ${countedCash.toFixed(2)})`,
              referenceType: "POS_CASH_VARIANCE",
              referenceId: session.id,
              status: "POSTED",
              totalDebit: absVar,
              totalCredit: absVar,
              lines: {
                create: isShortage
                  ? [
                      { accountId: overShortAcc.id, debit: absVar, credit: 0, description: `Cash shortage expense for ${session.code}` },
                      { accountId: cashAcc.id, debit: 0, credit: absVar, description: `Cash drawer shortage adjustment for ${session.code}` },
                    ]
                  : [
                      { accountId: cashAcc.id, debit: absVar, credit: 0, description: `Cash drawer overage for ${session.code}` },
                      { accountId: overShortAcc.id, debit: 0, credit: absVar, description: `Cash overage credit for ${session.code}` },
                    ],
              },
            },
            include: { lines: { include: { account: true } } },
          });
          await tx.account.update({
            where: { id: cashAcc.id },
            data: { balance: isShortage ? { decrement: absVar } : { increment: absVar } },
          });
          await tx.account.update({
            where: { id: overShortAcc.id },
            data: { balance: isShortage ? { increment: absVar } : { decrement: absVar } },
          });
        }
      }

      const updated = await tx.posSession.update({
        where: { id: session.id },
        data: {
          status: "CLOSED",
          closedAt: new Date(),
          closedByUserId: user?.id || null,
          countedCash,
          cashVariance,
          varianceJournalEntryId: varianceJv?.id || null,
          notes: req.body?.notes ? String(req.body.notes).trim() : session.notes,
        },
        include: { warehouse: true },
      });

      await logAudit(
        "UPDATE",
        "PosSession",
        session.id,
        `Closed POS Session ${session.code}. Expected Cash: SAR ${session.expectedCash.toFixed(2)}, Counted: SAR ${countedCash.toFixed(2)}, Variance: SAR ${cashVariance.toFixed(2)}${varianceJv ? ` (JV ${varianceJv.code})` : ""}.`,
        user || role,
        tx
      );
      return { ...updated, varianceJournalEntry: varianceJv };
    });

    res.json(maskEntity(closed, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to close POS session", () => ({ error: e.message || "Failed to close POS session", ...(e.code ? { code: e.code } : {}) }));
  }
});

// ============================================================================
// 2. POS CHECKOUT (SPLIT PAYMENTS + INVENTORY + COGS GL + ZATCA B2C 0200000)
// ============================================================================
router.get("/sales", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const sales = await prisma.posSale.findMany({
      include: {
        session: true,
        warehouse: true,
        client: true,
        invoice: { select: { id: true, code: true, icv: true, zatcaQrCode: true, zatcaUuid: true, zatcaClearanceStatus: true } },
        refundCreditNote: { select: { id: true, code: true, grossAmount: true } },
        items: { include: { material: true } },
        payments: true,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json(maskEntity(sales, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch POS sales");
  }
});

router.post("/sales", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "rfqs", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { sessionId, clientId, customerName, customerPhone, items, payments } = req.body;
    if (!sessionId) {
      return res.status(400).json({ error: "An active POS sessionId is required for checkout." });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Cart must contain at least one item." });
    }
    if (!Array.isArray(payments) || payments.length === 0) {
      return res.status(400).json({ error: "At least one payment tender (CASH, CARD, MADA, BANK_TRANSFER) is required." });
    }

    const settings = await getSystemSettings();
    const saleCode = await generateCode("PosSale", "pos");
    const invCode = `POS-INV-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const saleJvCode = await AccountingAutomationService.generateJvCode("JV-POS");
    const cogsJvCode = await AccountingAutomationService.generateJvCode("JV-POS-COGS");

    const allowedMethods = ["CASH", "CARD", "MADA", "BANK_TRANSFER", "APPLE_PAY"];
    const cleanPayments = payments.map((p: any) => {
      const method = String(p.paymentMethod || "CASH").trim().toUpperCase();
      if (!allowedMethods.includes(method)) {
        throw Object.assign(new Error(`Unsupported payment method '${method}'. Allowed: ${allowedMethods.join(", ")}.`), { httpStatus: 400 });
      }
      const amt = roundHalala(Number(p.amount || 0));
      if (!Number.isFinite(amt) || amt <= 0) throw Object.assign(new Error("Each split payment amount must be greater than zero."), { httpStatus: 400 });
      return {
        paymentMethod: method,
        amount: amt,
        reference: p.reference ? String(p.reference).trim() : null,
      };
    });

    const entryDate = new Date();
    if (Number.isNaN(entryDate.getTime())) {
      return res.status(400).json({ error: "Invalid entryDate provided." });
    }

    const totalPaid = roundHalala(cleanPayments.reduce((s, p) => s + p.amount, 0));

    // Step 1: Atomic DB Checkout (Inventory Deduction + Simplified Invoice + Sales GL + COGS GL + Session Counters)
    // Always use server timestamp (ignore client-supplied entryDate)
    const txResult = await withSerializableTransaction(async (tx) => {
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const session = await tx.posSession.findUnique({
        where: { id: sessionId },
        include: { warehouse: true },
      });
      if (!session) {
        const err: any = new Error("POS session not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (session.status !== "OPEN") {
        const err: any = new Error(`POS session ${session.code} is CLOSED. Open a new shift to process sales.`);
        err.httpStatus = 409;
        throw err;
      }

      const client = clientId
        ? await tx.client.findUnique({ where: { id: clientId } })
        : await ensureWalkInClient(tx);
      if (!client) {
        const err: any = new Error("Selected customer not found.");
        err.httpStatus = 404;
        throw err;
      }

      let subtotal = 0;
      let discountTotal = 0;
      let vatTotal = 0;
      let totalCogs = 0;
      const preparedSaleItems: any[] = [];
      const preparedInvLines: any[] = [];

      for (let i = 0; i < items.length; i++) {
        const raw = items[i];
        const qty = Number(raw.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) throw Object.assign(new Error(`Invalid quantity on cart line ${i + 1}.`), { httpStatus: 400 });

        const mat = raw.materialId ? await tx.material.findUnique({ where: { id: raw.materialId } }) : null;
        if (!mat || mat.status !== "ACTIVE" || !Number.isFinite(mat.sellingPrice) || Number(mat.sellingPrice) <= 0)
          throw Object.assign(new Error("Choose a catalog item with an approved selling price."), { httpStatus: 400 });
        const unitPrice = roundHalala(Number(mat.sellingPrice));
        const discountPct = Number(raw.discountPct ?? 0);
        if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct >= 100) throw Object.assign(new Error("Invalid discount."), { httpStatus: 400 });
        const grossBeforeDisc = roundHalala(qty * unitPrice);
        const discountAmount = raw.discountAmount !== undefined
          ? roundHalala(Number(raw.discountAmount))
          : roundHalala(grossBeforeDisc * (discountPct / 100));
        if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount >= grossBeforeDisc)
          throw Object.assign(new Error("Discount must leave a positive sale amount."), { httpStatus: 400 });
        if (discountAmount && !hasPermission(role,"finance","approve"))
          throw Object.assign(new Error("Discounts require finance approval."),{httpStatus:403});
        const lineTotal = roundHalala(grossBeforeDisc - discountAmount);
        const taxCategoryCode = String(mat.taxCategoryCode || "S").toUpperCase();
        const vatRate = taxCategoryCode === "S" ? Number(mat.vatRate ?? 0.15) : 0;
        if (!["S","Z","E","O"].includes(taxCategoryCode) || !Number.isFinite(vatRate) || vatRate > 1 || (taxCategoryCode==="S" && vatRate<=0))
          throw Object.assign(new Error("Invalid catalog tax settings."), { httpStatus: 400 });
        const vatAmount = roundHalala(lineTotal * vatRate);
        const grossAmount = roundHalala(lineTotal + vatAmount);

        let unitCost = 0;
        if (mat && mat.itemType === "PRODUCT") {
          const ws = await tx.warehouseStock.findUnique({
            where: { warehouseId_materialId: { warehouseId: session.warehouseId, materialId: mat.id } },
          });
          const otherStocksCount = ws ? 1 : await tx.warehouseStock.count({ where: { materialId: mat.id } });
          const onHand = ws ? ws.quantity : (otherStocksCount === 0 ? mat.quantity : 0);
          const reserved = ws ? ws.reservedQuantity : 0;
          const available = onHand - reserved;
          if (available < qty) {
            const err: any = new Error(`Insufficient stock for ${mat.code} (${mat.name}) in ${session.warehouse.code}. Available: ${available}, Requested: ${qty}.`);
            err.httpStatus = 409;
            throw err;
          }
          unitCost = roundHalala(ws?.avgUnitCost || mat.unitCost);
          totalCogs = roundHalala(totalCogs + roundHalala(unitCost * qty));

          await tx.warehouseStock.upsert({
            where: { warehouseId_materialId: { warehouseId: session.warehouseId, materialId: mat.id } },
            update: { quantity: { decrement: qty } },
            create: {
              warehouseId: session.warehouseId,
              materialId: mat.id,
              quantity: Math.max(0, onHand - qty),
              reservedQuantity: 0,
              avgUnitCost: unitCost,
            },
          });
          await tx.material.update({
            where: { id: mat.id },
            data: { quantity: { decrement: qty } },
          });
          await tx.materialMovement.create({
            data: {
              code: `MOV-POS-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
              materialId: mat.id,
              warehouseId: session.warehouseId,
              type: "POS_SALE",
              quantity: qty,
              unitCost,
              reference: saleCode,
              notes: `POS Walk-in Sale (${session.code})`,
              createdBy: user?.email || role,
            },
          });
        }

        subtotal = roundHalala(subtotal + lineTotal);
        discountTotal = roundHalala(discountTotal + discountAmount);
        vatTotal = roundHalala(vatTotal + vatAmount);

        const desc = String(raw.description || mat?.name || `Item ${i + 1}`).trim();
        preparedSaleItems.push({
          materialId: mat?.id || null,
          description: desc,
          quantity: qty,
          unitPrice,
          unitCost,
          discountPct,
          discountAmount,
          taxCategoryCode,
          vatRate,
          lineTotal,
          vatAmount,
          grossAmount,
        });
        preparedInvLines.push({
          lineNumber: i + 1,
          materialId: mat?.id || null,
          name: desc,
          description: desc,
          quantity: qty,
          unitCode: mat?.unit || "PCE",
          unitPrice: roundHalala(lineTotal / qty),
          taxCategoryCode,
          vatRate,
          taxExemptionReasonCode: taxCategoryCode !== "S" ? (taxCategoryCode === "Z" ? "VATEX-SA-32" : "VATEX-SA-29") : null,
          taxExemptionReason: taxCategoryCode !== "S" ? "Statutory KSA VAT Category Exemption" : null,
          discountAmount,
          lineExtensionAmount: lineTotal,
          taxAmount: vatAmount,
          roundingAmount: grossAmount,
        });
      }

      const grossTotal = roundHalala(subtotal + vatTotal);
      if (totalPaid < grossTotal) {
        const err: any = new Error(`Insufficient payment tendered. Total Due: SAR ${grossTotal.toFixed(2)}, Paid: SAR ${totalPaid.toFixed(2)}.`);
        err.httpStatus = 400;
        throw err;
      }
      const changeDue = roundHalala(Math.max(0, totalPaid - grossTotal));

      const rawCashTendered = roundHalala(cleanPayments.filter((p) => p.paymentMethod === "CASH").reduce((s, p) => s + p.amount, 0));
      if (changeDue > rawCashTendered) {
        throw Object.assign(new Error("Non-cash payments exceed the sale total."), {httpStatus:400});
      }
      const icv = null;

      const invoice = await tx.financeInvoice.create({
        data: {
          code: invCode,
          clientId: client.id,
          invoiceTypeCode: "388",
          invoiceSubtype: "0200000", // ZATCA Simplified B2C Tax Invoice
          icv,
          amount: subtotal,
          vatAmount: vatTotal,
          grossAmount: grossTotal,
          status: "PAID",
          isIssued: true,
          issuanceStatus: "ISSUED",
          zatcaClearanceStatus: "PENDING",
          zatcaUuid: crypto.randomUUID(),
          lines: { create: preparedInvLines },
        },
        include: { lines: true, client: true },
      });

      // Post Balanced POS Revenue & Split Cash / Electronic Clearing GL Entry
      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const cashAcc = await tx.account.findUnique({ where: { code: "1010" } });
      const clearingAcc = await tx.account.upsert({
        where: { code: "1025" },
        update: {},
        create: {
          code: "1025",
          name: "POS Card & Electronic Clearing",
          nameAr: "حساب تسوية البطاقات والتحويلات (نقاط البيع)",
          type: "ASSET",
          category: "CURRENT_ASSETS",
          currency: "SAR",
          isActive: true,
        },
      });
      const revAcc = await tx.account.findUnique({ where: { code: "4010" } });
      const vatAcc = await tx.account.findUnique({ where: { code: "2050" } });
      const cogsAcc = await tx.account.findUnique({ where: { code: "5010" } });
      const invAcc = await tx.account.findUnique({ where: { code: "1300" } });

      // Compute net payment allocations by tender (changeDue reduces cash kept in drawer)
      const netCashCollected = roundHalala(Math.max(0, rawCashTendered - changeDue));
      const nonCashCollected = roundHalala(Math.max(0, grossTotal - netCashCollected));

      let salesJv = null;
      if (cashAcc && clearingAcc && revAcc && vatAcc) {
        const debitLines = [
          ...(netCashCollected > 0
            ? [{ accountId: cashAcc.id, debit: netCashCollected, credit: 0, description: `Debit Cash Drawer (1010) for ${saleCode}` }]
            : []),
          ...(nonCashCollected > 0
            ? [{ accountId: clearingAcc.id, debit: nonCashCollected, credit: 0, description: `Debit POS Card/Mada/Transfer Clearing (1025) for ${saleCode}` }]
            : []),
        ];
        salesJv = await tx.journalEntry.create({
          data: {
            code: saleJvCode,
            entryDate,
            description: `POS Retail Sale ${saleCode} (${invCode}) — ${customerName || client.name}`,
            referenceType: "POS_SALE",
            referenceId: saleCode,
            status: "POSTED",
            totalDebit: grossTotal,
            totalCredit: grossTotal,
            lines: {
              create: [
                ...debitLines,
                ...(subtotal > 0 ? [{ accountId: revAcc.id, debit: 0, credit: subtotal, description: `Credit Retail Sales Revenue (4010) for ${saleCode}` }] : []),
                ...(vatTotal > 0 ? [{ accountId: vatAcc.id, debit: 0, credit: vatTotal, description: `Credit ZATCA B2C VAT Output (2050) for ${saleCode}` }] : []),
              ],
            },
          },
          include: { lines: { include: { account: true } } },
        });
        if (netCashCollected > 0) await tx.account.update({ where: { id: cashAcc.id }, data: { balance: { increment: netCashCollected } } });
        if (nonCashCollected > 0) await tx.account.update({ where: { id: clearingAcc.id }, data: { balance: { increment: nonCashCollected } } });
        if (subtotal > 0) await tx.account.update({ where: { id: revAcc.id }, data: { balance: { increment: subtotal } } });
        if (vatTotal > 0) await tx.account.update({ where: { id: vatAcc.id }, data: { balance: { increment: vatTotal } } });
      }

      let cogsJv = null;
      if (totalCogs > 0 && cogsAcc && invAcc) {
        cogsJv = await tx.journalEntry.create({
          data: {
            code: cogsJvCode,
            entryDate,
            description: `POS Inventory COGS for ${saleCode}`,
            referenceType: "POS_COGS",
            referenceId: saleCode,
            status: "POSTED",
            totalDebit: totalCogs,
            totalCredit: totalCogs,
            lines: {
              create: [
                { accountId: cogsAcc.id, debit: totalCogs, credit: 0, description: `Debit COGS (5010) for ${saleCode}` },
                { accountId: invAcc.id, debit: 0, credit: totalCogs, description: `Credit Inventory (1300) for ${saleCode}` },
              ],
            },
          },
          include: { lines: { include: { account: true } } },
        });
        await tx.account.update({ where: { id: cogsAcc.id }, data: { balance: { increment: totalCogs } } });
        await tx.account.update({ where: { id: invAcc.id }, data: { balance: { decrement: totalCogs } } });
      }

      const cardCollected = roundHalala(cleanPayments.filter((p) => ["CARD", "MADA", "APPLE_PAY"].includes(p.paymentMethod)).reduce((s, p) => s + p.amount, 0));
      const transferCollected = roundHalala(cleanPayments.filter((p) => p.paymentMethod === "BANK_TRANSFER").reduce((s, p) => s + p.amount, 0));

      const sale = await tx.posSale.create({
        data: {
          code: saleCode,
          sessionId: session.id,
          warehouseId: session.warehouseId,
          clientId: client.id,
          customerName: String(customerName || client.name || "Walk-In Customer").trim(),
          customerPhone: customerPhone ? String(customerPhone).trim() : null,
          cashierName: session.cashierName,
          subtotal,
          discountTotal,
          vatTotal,
          grossTotal,
          totalPaid,
          changeDue,
          totalCogs,
          status: "COMPLETED",
          invoiceId: invoice.id,
          journalEntryId: salesJv?.id || null,
          cogsJournalEntryId: cogsJv?.id || null,
          zatcaReportingState: "PENDING",
          items: { create: preparedSaleItems },
          payments: { create: cleanPayments },
        },
        include: { items: true, payments: true, warehouse: true, session: true },
      });

      await tx.posSession.update({
        where: { id: session.id },
        data: {
          totalCashSales: { increment: netCashCollected },
          totalCardSales: { increment: cardCollected },
          totalTransferSales: { increment: transferCollected },
          expectedCash: { increment: netCashCollected },
        },
      });

      await logAudit("CREATE", "PosSale", sale.id, `Completed POS Sale ${sale.code} (${invCode}) Gross SAR ${grossTotal.toFixed(2)}, COGS SAR ${totalCogs.toFixed(2)}`, user || role, tx);
      return { sale, invoice, salesJv, cogsJv };
    });

    // Step 2: Submit Simplified Tax Invoice (0200000) to ZATCA B2C Reporting API (Non-blocking Queue Fallback on 5xx)
    const previousInv = await prisma.financeInvoice.findFirst({
      where: { isIssued: true, zatcaInvoiceHash: { not: null }, id: { not: txResult.invoice.id } },
      orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }],
    });

    let zatcaResult: any = null;
    try {
      zatcaResult = await submitFiscalDocument({
        id: txResult.invoice.id,
        code: txResult.invoice.code,
        uuid: txResult.invoice.zatcaUuid || crypto.randomUUID(),
        icv: txResult.invoice.icv ?? undefined,
        invoiceTypeCode: "388",
        invoiceSubtype: "0200000",
        clientId: txResult.invoice.clientId,
        amount: txResult.invoice.amount,
        vatAmount: txResult.invoice.vatAmount || 0,
        issueDate: new Date(),
        previousInvoiceHash: previousInv?.zatcaInvoiceHash || null,
        sellerName: settings.companyName,
        vatRegistrationNumber: settings.vatRegistrationNumber || settings.vatNumber,
        sellerCrNumber: settings.crNumber,
        sellerStreet: settings.street || settings.address,
        sellerBuildingNumber: settings.buildingNumber,
        sellerCity: settings.city,
        sellerPostalZone: settings.postalZone || settings.postalCode,
        clientName: txResult.sale.customerName,
        lines: txResult.invoice.lines.map((l) => ({
          id: String(l.lineNumber),
          name: l.name,
          quantity: l.quantity,
          unitCode: l.unitCode,
          unitPrice: l.unitPrice,
          taxCategoryCode: l.taxCategoryCode,
          vatRate: l.vatRate,
          taxExemptionReasonCode: l.taxExemptionReasonCode,
          taxExemptionReason: l.taxExemptionReason,
          lineExtensionAmount: l.lineExtensionAmount,
          taxAmount: l.taxAmount,
          roundingAmount: l.roundingAmount,
        })),
        strictValidation: false,
      }, true);

      const reported = zatcaResult.status === "REPORTED" || zatcaResult.status === "CLEARED";
      await prisma.financeInvoice.update({
        where: { id: txResult.invoice.id },
        data: {
          zatcaUuid: zatcaResult.uuid,
          zatcaInvoiceHash: zatcaResult.invoiceHash,
          zatcaPreviousInvoiceHash: zatcaResult.previousInvoiceHash,
          zatcaQrCode: zatcaResult.qrCode,
          zatcaSignedXml: zatcaResult.clearedInvoiceXml || null,
          zatcaClearanceStatus: reported ? "REPORTED" : "REJECTED",
          zatcaComplianceStatus: zatcaResult.complianceStatus,
          zatcaSubmittedAt: new Date(),
          zatcaGatewayResponse: JSON.stringify(zatcaResult),
        },
      });
      await prisma.posSale.update({
        where: { id: txResult.sale.id },
        data: {
          zatcaReportingState: reported ? "REPORTED" : "REJECTED",
          zatcaReportedAt: reported ? new Date() : null,
          zatcaLastError: reported ? null : (zatcaResult.rejectionReason || "Rejected by ZATCA B2C Reporting"),
        },
      });
    } catch (zatcaErr: any) {
      await prisma.posSale.update({
        where: { id: txResult.sale.id },
        data: {
          zatcaReportingState: "QUEUED_RETRY",
          zatcaRetryCount: { increment: 1 },
          zatcaLastError: zatcaErr?.message || "Queued for 24h ZATCA B2C Reporting retry",
        },
      });
    }

    const finalSale = await prisma.posSale.findUnique({
      where: { id: txResult.sale.id },
      include: {
        items: true,
        payments: true,
        warehouse: true,
        session: true,
        invoice: { select: { id: true, code: true, icv: true, zatcaQrCode: true, zatcaUuid: true, zatcaClearanceStatus: true, zatcaSignedXml: true } },
      },
    });

    res.status(201).json(
      maskEntity(
        {
          ...finalSale,
          salesJournalEntry: txResult.salesJv,
          cogsJournalEntry: txResult.cogsJv,
        },
        role
      )
    );
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to complete POS checkout", () => ({ error: e.message || "Failed to complete POS checkout" }));
  }
});

// ============================================================================
// 3. POS RETURNS / REFUNDS / VOIDS (RESTOCK + CONTRA GL + ZATCA 381 B2C CREDIT NOTE)
// ============================================================================
router.post("/sales/:id/refund", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const reason = String(req.body?.reason || "").trim();
    if (!reason) {
      return res.status(400).json({ error: "A refund/return reason is required for ZATCA Credit Note (381) compliance." });
    }

    // Always use server timestamp on POS refunds (ignore client-supplied entryDate)
    const entryDate = new Date();
    const requestedRefundMethod = req.body?.refundMethod ? String(req.body.refundMethod).trim().toUpperCase() : null;

    const settings = await getSystemSettings();
    const cnCode = `POS-CN-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const revJvCode = await AccountingAutomationService.generateJvCode("JV-POS-REF");
    const cogsRevCode = await AccountingAutomationService.generateJvCode("JV-POS-RSTK");

    const txOut = await withSerializableTransaction(async (tx) => {
      await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

      const sale = await tx.posSale.findUnique({
        where: { id: req.params.id },
        include: { items: { include: { material: true } }, payments: true, invoice: true, session: true },
      });
      if (!sale) {
        const err: any = new Error("POS sale not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (sale.status === "REFUNDED" || sale.status === "VOIDED") {
        const err: any = new Error(`POS sale ${sale.code} has already been refunded/voided.`);
        err.httpStatus = 409;
        throw err;
      }

      let refundNet = 0;
      let refundVat = 0;
      let refundCogs = 0;
      const cnLines: any[] = [];

      for (let i = 0; i < sale.items.length; i++) {
        const it = sale.items[i];
        const remainingQty = roundHalala(it.quantity - it.refundedQty);
        if (remainingQty <= 0) continue;

        refundNet = roundHalala(refundNet + it.lineTotal);
        refundVat = roundHalala(refundVat + it.vatAmount);
        const lineCogs = roundHalala(it.unitCost * remainingQty);
        refundCogs = roundHalala(refundCogs + lineCogs);

        if (it.materialId && it.material?.itemType === "PRODUCT") {
          await tx.warehouseStock.upsert({
            where: { warehouseId_materialId: { warehouseId: sale.warehouseId, materialId: it.materialId } },
            update: { quantity: { increment: remainingQty } },
            create: {
              warehouseId: sale.warehouseId,
              materialId: it.materialId,
              quantity: remainingQty,
              reservedQuantity: 0,
              avgUnitCost: it.unitCost,
            },
          });
          await tx.material.update({
            where: { id: it.materialId },
            data: { quantity: { increment: remainingQty } },
          });
          await tx.materialMovement.create({
            data: {
              code: `MOV-RET-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
              materialId: it.materialId,
              warehouseId: sale.warehouseId,
              type: "POS_RETURN",
              quantity: remainingQty,
              unitCost: it.unitCost,
              reference: cnCode,
              notes: `POS Return from ${sale.code}: ${reason}`,
              createdBy: user?.email || role,
            },
          });
        }

        await tx.posSaleItem.update({ where: { id: it.id }, data: { refundedQty: it.quantity } });
        cnLines.push({
          lineNumber: i + 1,
          materialId: it.materialId,
          name: it.description,
          description: `Return of ${sale.code}: ${reason}`,
          quantity: remainingQty,
          unitCode: "PCE",
          unitPrice: roundHalala(it.lineTotal / remainingQty),
          taxCategoryCode: it.taxCategoryCode,
          vatRate: it.vatRate,
          discountAmount: 0,
          lineExtensionAmount: it.lineTotal,
          taxAmount: it.vatAmount,
          roundingAmount: it.grossAmount,
        });
      }

      const refundGross = roundHalala(refundNet + refundVat);


      const creditNote = await tx.financeInvoice.create({
        data: {
          code: cnCode,
          clientId: sale.clientId || (await ensureWalkInClient(tx)).id,
          originalInvoiceId: sale.invoiceId,
          invoiceTypeCode: "381", // ZATCA Simplified Credit Note
          invoiceSubtype: "0200000",
          adjustmentReason: reason,
          icv: null,
          amount: refundNet,
          vatAmount: refundVat,
          grossAmount: refundGross,
          status: "PAID",
          isIssued: true,
          issuanceStatus: "ISSUED",
          zatcaClearanceStatus: "PENDING",
          zatcaUuid: crypto.randomUUID(),
          lines: { create: cnLines },
        },
        include: { lines: true },
      });

      // Post Contra Revenue/VAT/Cash GL + Restock Inventory/COGS Reversal
      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const cashAcc = await tx.account.findUnique({ where: { code: "1010" } });
      const revAcc = await tx.account.findUnique({ where: { code: "4010" } });
      const vatAcc = await tx.account.findUnique({ where: { code: "2050" } });
      const cogsAcc = await tx.account.findUnique({ where: { code: "5010" } });
      const invAcc = await tx.account.findUnique({ where: { code: "1300" } });

      const rawCashTendered = roundHalala(
        (sale.payments || []).filter((p) => p.paymentMethod === "CASH").reduce((s, p) => s + Number(p.amount || 0), 0)
      );
      const originalNetCash = roundHalala(Math.max(0, rawCashTendered - Number(sale.changeDue || 0)));
      const cashRefundFromDrawer = Math.min(refundGross, originalNetCash);
      const clearingRefund = roundHalala(refundGross - cashRefundFromDrawer);
      if (requestedRefundMethod && requestedRefundMethod !== "ORIGINAL" &&
          !sale.payments.every(payment => payment.paymentMethod === requestedRefundMethod)) {
        throw new Error("Refund must follow the original tender split.");
      }
      const clearing = await tx.account.findUnique({ where: { code: "1025" } });
      if (!cashAcc || !revAcc || !vatAcc || (clearingRefund && !clearing) || (refundCogs && (!invAcc || !cogsAcc))) {
        throw new Error("Missing POS refund accounts.");
      }
      let refundJv = null;
      if (cashAcc && revAcc && vatAcc && refundGross > 0) {
        refundJv = await tx.journalEntry.create({
          data: {
            code: revJvCode,
            entryDate,
            description: `POS Refund / Return ${cnCode} for ${sale.code}: ${reason}`,
            referenceType: "POS_REFUND",
            referenceId: cnCode,
            status: "POSTED",
            totalDebit: refundGross,
            totalCredit: refundGross,
            lines: {
              create: [
                ...(refundNet > 0 ? [{ accountId: revAcc.id, debit: refundNet, credit: 0, description: `Debit Revenue reversal (4010) for ${cnCode}` }] : []),
                ...(refundVat > 0 ? [{ accountId: vatAcc.id, debit: refundVat, credit: 0, description: `Debit VAT Output reversal (2050) for ${cnCode}` }] : []),
                ...(cashRefundFromDrawer ? [{ accountId: cashAcc.id, debit: 0, credit: cashRefundFromDrawer, description: `Cash refund for ${cnCode}` }] : []),
                ...(clearingRefund ? [{ accountId: clearing!.id, debit: 0, credit: clearingRefund, description: `Clearing refund for ${cnCode}` }] : []),
              ],
            },
          },
          include: { lines: { include: { account: true } } },
        });
        if (cashRefundFromDrawer) await tx.account.update({ where: { id: cashAcc.id }, data: { balance: { decrement: cashRefundFromDrawer } } });
        if (clearingRefund) await tx.account.update({ where: { id: clearing!.id }, data: { balance: { decrement: clearingRefund } } });
        if (refundNet > 0) await tx.account.update({ where: { id: revAcc.id }, data: { balance: { decrement: refundNet } } });
        if (refundVat > 0) await tx.account.update({ where: { id: vatAcc.id }, data: { balance: { decrement: refundVat } } });
      }

      if (refundCogs > 0 && cogsAcc && invAcc) {
        await tx.journalEntry.create({
          data: {
            code: cogsRevCode,
            entryDate,
            description: `POS Return Restock Inventory Reversal for ${cnCode}`,
            referenceType: "POS_RESTOCK",
            referenceId: cnCode,
            status: "POSTED",
            totalDebit: refundCogs,
            totalCredit: refundCogs,
            lines: {
              create: [
                { accountId: invAcc.id, debit: refundCogs, credit: 0, description: `Debit Inventory restock (1300) for ${cnCode}` },
                { accountId: cogsAcc.id, debit: 0, credit: refundCogs, description: `Credit COGS reversal (5010) for ${cnCode}` },
              ],
            },
          },
        });
        await tx.account.update({ where: { id: invAcc.id }, data: { balance: { increment: refundCogs } } });
        await tx.account.update({ where: { id: cogsAcc.id }, data: { balance: { decrement: refundCogs } } });
      }

      const updatedSale = await tx.posSale.update({
        where: { id: sale.id },
        data: {
          status: "REFUNDED",
          refundReason: reason,
          refundedAmount: refundGross,
          refundCreditNoteId: creditNote.id,
        },
        include: { items: true, payments: true, invoice: true, refundCreditNote: true },
      });

      if (sale.session?.status === "OPEN") {
        await tx.posSession.update({
          where: { id: sale.sessionId },
          data: {
            totalRefunds: { increment: refundGross },
            ...(cashRefundFromDrawer > 0 ? { expectedCash: { decrement: cashRefundFromDrawer } } : {}),
          },
        });
      } else if (cashRefundFromDrawer > 0) {
        const currentOpenSession = await tx.posSession.findFirst({
          where: {
            status: "OPEN",
            ...(user?.id ? { cashierUserId: user.id } : { warehouseId: sale.warehouseId }),
          },
          orderBy: { openedAt: "desc" },
        });
        if (currentOpenSession) {
          await tx.posSession.update({
            where: { id: currentOpenSession.id },
            data: {
              totalRefunds: { increment: refundGross },
              expectedCash: { decrement: cashRefundFromDrawer },
            },
          });
        }
      }

      await logAudit("UPDATE", "PosSale", sale.id, `Refunded POS Sale ${sale.code} via Credit Note ${cnCode} (SAR ${refundGross.toFixed(2)}). Reason: ${reason}`, user || role, tx);
      return { sale: updatedSale, creditNote, refundJv, originalInvCode: sale.invoice?.code };
    });

    // Report ZATCA Simplified Credit Note (381 / 0200000) preserving PIH hash chain
    try {
      const prevInv = await prisma.financeInvoice.findFirst({
        where: { isIssued: true, zatcaInvoiceHash: { not: null }, id: { not: txOut.creditNote.id } },
        orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }],
        select: { zatcaInvoiceHash: true },
      });
      const prevHash = prevInv?.zatcaInvoiceHash || ZATCA_GENESIS_PIH;

      const zRes = await submitFiscalDocument({
        id: txOut.creditNote.id,
        code: txOut.creditNote.code,
        uuid: txOut.creditNote.zatcaUuid || crypto.randomUUID(),
        icv: txOut.creditNote.icv ?? undefined,
        previousInvoiceHash: prevHash,
        invoiceTypeCode: "381",
        invoiceSubtype: "0200000",
        billingReferenceId: txOut.originalInvCode || undefined,
        adjustmentReason: reason,
        clientId: txOut.creditNote.clientId,
        amount: txOut.creditNote.amount,
        vatAmount: txOut.creditNote.vatAmount || 0,
        issueDate: new Date(),
        sellerName: settings.companyName,
        vatRegistrationNumber: settings.vatRegistrationNumber || settings.vatNumber,
        sellerCrNumber: settings.crNumber,
        sellerStreet: settings.street || settings.address,
        sellerCity: settings.city,
        clientName: txOut.sale.customerName,
        lines: txOut.creditNote.lines.map((l) => ({
          id: String(l.lineNumber),
          name: l.name,
          quantity: l.quantity,
          unitCode: l.unitCode,
          unitPrice: l.unitPrice,
          taxCategoryCode: l.taxCategoryCode,
          vatRate: l.vatRate,
        })),
        strictValidation: false,
      }, true);
      const reported = zRes.status === "REPORTED" || zRes.status === "CLEARED";
      await prisma.financeInvoice.update({
        where: { id: txOut.creditNote.id },
        data: {
          zatcaUuid: zRes.uuid,
          zatcaInvoiceHash: zRes.invoiceHash,
          zatcaPreviousInvoiceHash: zRes.previousInvoiceHash || prevHash,
          zatcaQrCode: zRes.qrCode,
          zatcaSignedXml: zRes.clearedInvoiceXml || null,
          zatcaClearanceStatus: reported ? "REPORTED" : "REJECTED",
          zatcaComplianceStatus: zRes.complianceStatus,
          zatcaSubmittedAt: new Date(),
          zatcaGatewayResponse: JSON.stringify(zRes),
        },
      });
      await prisma.posSale.update({
        where: { id: txOut.sale.id },
        data: {
          zatcaReportingState: reported ? "REPORTED" : "REJECTED",
          zatcaReportedAt: reported ? new Date() : txOut.sale.zatcaReportedAt,
          zatcaLastError: reported ? null : (zRes.rejectionReason || "Credit note rejected by ZATCA B2C Reporting"),
        },
      });
    } catch (zErr: any) {
      await prisma.posSale.update({
        where: { id: txOut.sale.id },
        data: {
          zatcaReportingState: "QUEUED_RETRY",
          zatcaRetryCount: { increment: 1 },
          zatcaLastError: zErr?.message || "Credit note queued for ZATCA B2C Reporting retry",
        },
      });
    }

    const [freshSale, freshCreditNote] = await Promise.all([
      prisma.posSale.findUnique({
        where: { id: txOut.sale.id },
        include: { items: true, payments: true, invoice: true, refundCreditNote: true },
      }),
      prisma.financeInvoice.findUnique({
        where: { id: txOut.creditNote.id },
        include: { lines: true },
      }),
    ]);

    res.json(maskEntity({
      sale: freshSale || txOut.sale,
      creditNote: freshCreditNote || txOut.creditNote,
      refundJournalEntry: txOut.refundJv,
    }, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to process POS refund", () => ({ error: e.message || "Failed to process POS refund" }));
  }
});

// ============================================================================
// 4. THERMAL 80MM BILINGUAL RECEIPT WITH ZATCA PHASE 2 QR CODE
// ============================================================================
router.get("/sales/:id/receipt", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const sale = await prisma.posSale.findUnique({
      where: { id: req.params.id },
      include: { items: true, payments: true, invoice: true, warehouse: true },
    });
    if (!sale) return res.status(404).json({ error: "POS sale not found." });

    const settings = await getSystemSettings();
    const qrPayload = sale.invoice?.zatcaQrCode || "";
    const qrDataUrl = qrPayload ? await QRCode.toDataURL(qrPayload, { width: 160, margin: 1 }) : "";

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>POS Receipt ${escapeHtml(sale.code)}</title>
  <style>
    body { font-family: ui-monospace, Menlo, monospace; width: 300px; margin: 0 auto; padding: 12px; color: #0f172a; font-size: 12px; }
    .center { text-align: center; }
    .line { border-top: 1px dashed #94a3b8; margin: 8px 0; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: 2px 0; vertical-align: top; }
    .right { text-align: right; }
    .bold { font-weight: 700; }
  </style>
</head>
<body>
  <div class="center">
    <div class="bold" style="font-size:14px">${escapeHtml(settings.companyName)}</div>
    <div>VAT / الرقم الضريبي: ${escapeHtml(settings.vatRegistrationNumber || settings.vatNumber)}</div>
    <div>CR: ${escapeHtml(settings.crNumber)}</div>
    <div class="bold" style="margin-top:6px">SIMPLIFIED TAX INVOICE / فاتورة ضريبية مبسطة</div>
  </div>
  <div class="line"></div>
  <div>Receipt: <b>${escapeHtml(sale.code)}</b></div>
  <div>Invoice: ${escapeHtml(sale.invoice?.code || "—")} (ICV #${sale.invoice?.icv || 1})</div>
  <div>Date: ${new Date(sale.createdAt).toLocaleString()}</div>
  <div>Cashier: ${escapeHtml(sale.cashierName)} | ${escapeHtml(sale.warehouse?.code || "")}</div>
  <div>Customer: ${escapeHtml(sale.customerName)}</div>
  <div class="line"></div>
  <table>
    ${sale.items.map((it) => `<tr><td>${escapeHtml(it.description)}<br/><small>${it.quantity} x ${it.unitPrice.toFixed(2)}</small></td><td class="right bold">${it.grossAmount.toFixed(2)}</td></tr>`).join("")}
  </table>
  <div class="line"></div>
  <table>
    <tr><td>Subtotal (Excl. VAT)</td><td class="right">SAR ${sale.subtotal.toFixed(2)}</td></tr>
    <tr><td>VAT (15%)</td><td class="right">SAR ${sale.vatTotal.toFixed(2)}</td></tr>
    <tr class="bold" style="font-size:14px"><td>TOTAL / الإجمالي</td><td class="right">SAR ${sale.grossTotal.toFixed(2)}</td></tr>
    ${sale.payments.map((p) => `<tr><td>Paid (${escapeHtml(p.paymentMethod)})</td><td class="right">SAR ${p.amount.toFixed(2)}</td></tr>`).join("")}
    <tr><td>Change Due</td><td class="right">SAR ${sale.changeDue.toFixed(2)}</td></tr>
  </table>
  <div class="line"></div>
  ${qrDataUrl ? `<div class="center"><img src="${qrDataUrl}" alt="ZATCA QR" style="width:140px;height:140px" /><div style="font-size:10px">ZATCA Phase 2 B2C QR</div></div>` : ""}
  <div class="center" style="margin-top:8px;font-size:11px">Thank you for your business / شكراً لتعاملكم معنا</div>
</body>
</html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to render POS receipt");
  }
});

// ============================================================================
// 5. ZATCA B2C REPORTING QUEUE & RETRY ENGINE
// ============================================================================
router.get("/b2c-queue", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const [pending, reported, rejected] = await Promise.all([
      prisma.posSale.findMany({
        where: { zatcaReportingState: { in: ["PENDING", "QUEUED_RETRY"] } },
        include: { invoice: { select: { id: true, code: true, icv: true } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.posSale.count({ where: { zatcaReportingState: "REPORTED" } }),
      prisma.posSale.findMany({
        where: { zatcaReportingState: "REJECTED" },
        include: { invoice: { select: { id: true, code: true, icv: true } } },
        orderBy: { updatedAt: "desc" },
      }),
    ]);

    res.json({
      summary: {
        pendingOrRetryCount: pending.length,
        reportedCount: reported,
        rejectedCount: rejected.length,
      },
      pending,
      rejected,
    });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load B2C reporting queue");
  }
});

router.post("/b2c-queue/sync", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const settings = await getSystemSettings();
    const queuedSales = await prisma.posSale.findMany({
      where: {
        OR: [
          { zatcaReportingState: { in: ["PENDING", "QUEUED_RETRY"] }, invoiceId: { not: null } },
          {
            refundCreditNoteId: { not: null },
            refundCreditNote: {
              invoiceTypeCode: "381",
              OR: [{ zatcaClearanceStatus: "PENDING" }, { zatcaClearanceStatus: null }],
            },
          },
        ],
      },
      include: {
        invoice: { include: { lines: true } },
        refundCreditNote: { include: { lines: true } },
      },
      take: 25,
    });

    let reportedCount = 0;
    let failedCount = 0;

    for (const sale of queuedSales) {
      const docsToSync: any[] = [];
      if (sale.invoice && !["REPORTED", "CLEARED"].includes(String(sale.invoice.zatcaClearanceStatus || ""))) {
        docsToSync.push(sale.invoice);
      }
      if (
        sale.refundCreditNote &&
        sale.refundCreditNote.invoiceTypeCode === "381" &&
        (!sale.refundCreditNote.zatcaClearanceStatus || sale.refundCreditNote.zatcaClearanceStatus === "PENDING")
      ) {
        docsToSync.push(sale.refundCreditNote);
      }
      if (docsToSync.length === 0) {
        if (sale.invoice && ["REPORTED", "CLEARED"].includes(String(sale.invoice.zatcaClearanceStatus || ""))) {
          await prisma.posSale.update({
            where: { id: sale.id },
            data: { zatcaReportingState: "REPORTED", zatcaReportedAt: sale.zatcaReportedAt || new Date(), zatcaLastError: null },
          });
          reportedCount++;
        }
        continue;
      }

      try {
        let allOk = true;
        let lastRejectionReason: string | null = null;

        for (const doc of docsToSync) {
          const prevInv = await prisma.financeInvoice.findFirst({
            where: { isIssued: true, zatcaInvoiceHash: { not: null }, id: { not: doc.id } },
            orderBy: [{ zatcaSubmittedAt: "desc" }, { createdAt: "desc" }],
            select: { zatcaInvoiceHash: true },
          });
          const prevHash = prevInv?.zatcaInvoiceHash || ZATCA_GENESIS_PIH;

          const resZ = await submitFiscalDocument({
            id: doc.id,
            code: doc.code,
            uuid: doc.zatcaUuid || crypto.randomUUID(),
            icv: doc.icv ?? undefined,
            previousInvoiceHash: prevHash,
            invoiceTypeCode: doc.invoiceTypeCode === "381" ? "381" : doc.invoiceTypeCode === "383" ? "383" : "388",
            invoiceSubtype: "0200000",
            billingReferenceId: doc.invoiceTypeCode === "381" ? sale.invoice?.code || undefined : undefined,
            adjustmentReason: doc.invoiceTypeCode === "381" ? (doc.adjustmentReason || sale.refundReason || undefined) : undefined,
            clientId: doc.clientId,
            amount: doc.amount,
            vatAmount: doc.vatAmount || 0,
            issueDate: doc.createdAt || sale.createdAt,
            sellerName: settings.companyName,
            vatRegistrationNumber: settings.vatRegistrationNumber || settings.vatNumber,
            sellerCrNumber: settings.crNumber,
            sellerStreet: settings.street || settings.address,
            sellerCity: settings.city,
            clientName: sale.customerName,
            lines: (doc.lines || []).map((l: any) => ({
              id: String(l.lineNumber),
              name: l.name,
              quantity: l.quantity,
              unitCode: l.unitCode,
              unitPrice: l.unitPrice,
              taxCategoryCode: l.taxCategoryCode,
              vatRate: l.vatRate,
            })),
            strictValidation: false,
          }, true);
          const ok = resZ.status === "REPORTED" || resZ.status === "CLEARED";
          await prisma.financeInvoice.update({
            where: { id: doc.id },
            data: {
              zatcaUuid: resZ.uuid,
              zatcaInvoiceHash: resZ.invoiceHash,
              zatcaPreviousInvoiceHash: resZ.previousInvoiceHash || prevHash,
              zatcaQrCode: resZ.qrCode,
              zatcaSignedXml: resZ.clearedInvoiceXml || null,
              zatcaClearanceStatus: ok ? "REPORTED" : "REJECTED",
              zatcaComplianceStatus: resZ.complianceStatus,
              zatcaSubmittedAt: new Date(),
              zatcaGatewayResponse: JSON.stringify(resZ),
            },
          });
          if (!ok) {
            allOk = false;
            lastRejectionReason = resZ.rejectionReason || "Rejected";
          }
        }

        await prisma.posSale.update({
          where: { id: sale.id },
          data: {
            zatcaReportingState: allOk ? "REPORTED" : "REJECTED",
            zatcaReportedAt: allOk ? new Date() : sale.zatcaReportedAt,
            zatcaRetryCount: { increment: 1 },
            zatcaLastError: allOk ? null : (lastRejectionReason || "Rejected"),
          },
        });
        if (allOk) reportedCount++;
        else failedCount++;
      } catch (err: any) {
        failedCount++;
        await prisma.posSale.update({
          where: { id: sale.id },
          data: {
            zatcaReportingState: "QUEUED_RETRY",
            zatcaRetryCount: { increment: 1 },
            zatcaLastError: err?.message || "Transient retry failure",
          },
        });
      }
    }

    res.json({ processed: queuedSales.length, reportedCount, failedCount });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to sync ZATCA B2C queue");
  }
});

// ============================================================================
// 6. DAILY SALES, PAYMENT METHOD SUMMARIES & CASHIER-WISE REPORTS
// ============================================================================
router.get("/reports/daily", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "reports", "view") && !hasPermission(role, "rfqs", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const startDate = req.query.startDate ? new Date(String(req.query.startDate)) : null;
    const endDate = req.query.endDate ? new Date(String(req.query.endDate)) : null;
    if (endDate && !Number.isNaN(endDate.getTime())) endDate.setHours(23, 59, 59, 999);

    const dateFilter: any = {};
    if (startDate && !Number.isNaN(startDate.getTime())) dateFilter.gte = startDate;
    if (endDate && !Number.isNaN(endDate.getTime())) dateFilter.lte = endDate;

    const sales = await prisma.posSale.findMany({
      where: Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : undefined,
      include: { payments: true },
      orderBy: { createdAt: "desc" },
    });

    const byDate: Record<string, { date: string; transactions: number; grossSales: number; refunds: number; netSales: number; vatCollected: number; cogs: number }> = {};
    const byPaymentMethod: Record<string, { method: string; count: number; totalAmount: number; refundedAmount: number; netAmount: number }> = {};
    const byCashier: Record<string, { cashier: string; transactions: number; grossSales: number; refunds: number; netSales: number }> = {};

    let totalGross = 0;
    let totalRefunds = 0;
    let totalVat = 0;
    let totalCogs = 0;

    for (const s of sales) {
      const isRefunded = s.status === "REFUNDED" || s.status === "VOIDED";
      const dayKey = new Date(s.createdAt).toISOString().slice(0, 10);
      if (!byDate[dayKey]) {
        byDate[dayKey] = { date: dayKey, transactions: 0, grossSales: 0, refunds: 0, netSales: 0, vatCollected: 0, cogs: 0 };
      }
      byDate[dayKey].transactions += 1;
      byDate[dayKey].grossSales = roundHalala(byDate[dayKey].grossSales + s.grossTotal);
      byDate[dayKey].refunds = roundHalala(byDate[dayKey].refunds + s.refundedAmount);
      byDate[dayKey].netSales = roundHalala(byDate[dayKey].grossSales - byDate[dayKey].refunds);
      byDate[dayKey].vatCollected = roundHalala(byDate[dayKey].vatCollected + (isRefunded ? 0 : s.vatTotal));
      byDate[dayKey].cogs = roundHalala(byDate[dayKey].cogs + (isRefunded ? 0 : s.totalCogs));

      const cKey = s.cashierName || "Cashier";
      if (!byCashier[cKey]) {
        byCashier[cKey] = { cashier: cKey, transactions: 0, grossSales: 0, refunds: 0, netSales: 0 };
      }
      byCashier[cKey].transactions += 1;
      byCashier[cKey].grossSales = roundHalala(byCashier[cKey].grossSales + s.grossTotal);
      byCashier[cKey].refunds = roundHalala(byCashier[cKey].refunds + s.refundedAmount);
      byCashier[cKey].netSales = roundHalala(byCashier[cKey].grossSales - byCashier[cKey].refunds);

      // Subtract changeDue at most once across cash payment rows per sale
      let remainingChange = Number(s.changeDue || 0);
      for (const p of s.payments) {
        const mKey = p.paymentMethod;
        if (!byPaymentMethod[mKey]) {
          byPaymentMethod[mKey] = { method: mKey, count: 0, totalAmount: 0, refundedAmount: 0, netAmount: 0 };
        }
        let effectiveAmt = Number(p.amount || 0);
        if (mKey === "CASH" && remainingChange > 0) {
          const deduct = Math.min(effectiveAmt, remainingChange);
          effectiveAmt = roundHalala(effectiveAmt - deduct);
          remainingChange = roundHalala(remainingChange - deduct);
        }
        byPaymentMethod[mKey].count += 1;
        byPaymentMethod[mKey].totalAmount = roundHalala(byPaymentMethod[mKey].totalAmount + effectiveAmt);
        if (isRefunded) {
          byPaymentMethod[mKey].refundedAmount = roundHalala(byPaymentMethod[mKey].refundedAmount + effectiveAmt);
        } else {
          byPaymentMethod[mKey].netAmount = roundHalala(byPaymentMethod[mKey].netAmount + effectiveAmt);
        }
      }

      totalGross = roundHalala(totalGross + s.grossTotal);
      totalRefunds = roundHalala(totalRefunds + s.refundedAmount);
      totalVat = roundHalala(totalVat + (isRefunded ? 0 : s.vatTotal));
      totalCogs = roundHalala(totalCogs + (isRefunded ? 0 : s.totalCogs));
    }

    res.json(
      maskEntity(
        {
          summary: {
            totalTransactions: sales.length,
            grossSales: totalGross,
            totalRefunds,
            netSales: roundHalala(totalGross - totalRefunds),
            vatCollected: totalVat,
            totalCogs,
            grossProfit: roundHalala(totalGross - totalRefunds - totalVat - totalCogs),
          },
          daily: Object.values(byDate).sort((a, b) => b.date.localeCompare(a.date)),
          paymentSummary: Object.values(byPaymentMethod),
          cashierSummary: Object.values(byCashier),
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to generate POS daily reports");
  }
});

export default router;
