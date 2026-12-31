import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import transactionsRouter from "./routes/transactions";
import rfqsRouter from "./routes/rfqs";
import materialsRouter from "./routes/materials";

describe("Trading Workflow Group 3 — Quote Margin Guard", () => {
  let server: any;
  let baseUrl: string;
  let creatorAdminToken: string;
  let approverManagerToken: string;
  let salespersonToken: string;

  const createdUserIds: string[] = [];
  const createdClientIds: string[] = [];
  const createdSupplierIds: string[] = [];
  const createdMaterialIds: string[] = [];
  const createdWarehouseIds: string[] = [];
  const createdRfqIds: string[] = [];
  const createdTxIds: string[] = [];
  const createdIdemKeys: string[] = [];

  let client: any;
  let supplier: any;
  let warehouse: any;
  let stdMaterial: any;
  let highMinMaterial: any;
  let lowMinMaterial: any;
  let floorMaterial: any;
  let originalTradingMinMarginSetting: any = null;

  const api = async (
    method: string,
    path: string,
    token: string,
    body?: any,
    extraHeaders?: Record<string, string>
  ) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(extraHeaders || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  };

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/transactions", transactionsRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/materials", materialsRouter);

    server = await new Promise<any>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    // Preserve any existing system settings row
    const existingSettings = await prisma.systemSetting.findUnique({ where: { key: "system_settings" } });
    originalTradingMinMarginSetting = existingSettings ? existingSettings.value : null;

    const ts = Date.now();
    const creatorAdmin = await prisma.user.create({
      data: {
        email: `g3-creator-admin-${ts}@gcm.test`,
        name: "G3 Creator Admin",
        role: "Admin",
        passwordHash: "hash",
        isActive: true,
      },
    });
    const approverManager = await prisma.user.create({
      data: {
        email: `g3-approver-mgr-${ts}@gcm.test`,
        name: "G3 Sales Manager",
        role: "Sales Manager",
        passwordHash: "hash",
        isActive: true,
      },
    });
    const salesperson = await prisma.user.create({
      data: {
        email: `g3-salesperson-${ts}@gcm.test`,
        name: "G3 Salesperson",
        role: "Salesperson",
        passwordHash: "hash",
        isActive: true,
      },
    });
    createdUserIds.push(creatorAdmin.id, approverManager.id, salesperson.id);

    creatorAdminToken = jwt.sign(
      { id: creatorAdmin.id, email: creatorAdmin.email, name: creatorAdmin.name, role: creatorAdmin.role },
      JWT_SECRET
    );
    approverManagerToken = jwt.sign(
      { id: approverManager.id, email: approverManager.email, name: approverManager.name, role: approverManager.role },
      JWT_SECRET
    );
    salespersonToken = jwt.sign(
      { id: salesperson.id, email: salesperson.email, name: salesperson.name, role: salesperson.role },
      JWT_SECRET
    );

    client = await prisma.client.create({
      data: { code: `G3-CLI-${ts}`, name: "Group 3 Margin Test Client" },
    });
    createdClientIds.push(client.id);

    supplier = await prisma.client.create({
      data: { code: `G3-SUP-${ts}`, name: "Group 3 Vendor", type: "VENDOR" },
    });
    createdSupplierIds.push(supplier.id);

    warehouse = await prisma.warehouse.create({
      data: { code: `G3-WH-${ts}`, name: "Group 3 Warehouse", isDefault: false, isActive: true },
    });
    createdWarehouseIds.push(warehouse.id);

    stdMaterial = await prisma.material.create({
      data: {
        code: `G3-STD-${ts}`,
        name: "Standard Valve (Default Min Margin)",
        unit: "PCS",
        unitCost: 100,
        sellingPrice: 120,
        quantity: 20,
      },
    });
    highMinMaterial = await prisma.material.create({
      data: {
        code: `G3-HIGH-${ts}`,
        name: "Specialty Pump (15% Min Margin)",
        unit: "PCS",
        unitCost: 100,
        sellingPrice: 125,
        minMarginPct: 15,
        quantity: 10,
      },
    });
    lowMinMaterial = await prisma.material.create({
      data: {
        code: `G3-LOW-${ts}`,
        name: "Commodity Bolt (2% Min Margin)",
        unit: "PCS",
        unitCost: 100,
        sellingPrice: 103,
        minMarginPct: 2,
        quantity: 50,
      },
    });
    floorMaterial = await prisma.material.create({
      data: {
        code: `G3-FLR-${ts}`,
        name: "Floor Protected Pipe",
        unit: "PCS",
        unitCost: 80,
        floorPrice: 110,
        sellingPrice: 120,
        quantity: 15,
      },
    });
    createdMaterialIds.push(stdMaterial.id, highMinMaterial.id, lowMinMaterial.id, floorMaterial.id);

    await prisma.warehouseStock.create({
      data: {
        warehouseId: warehouse.id,
        materialId: stdMaterial.id,
        quantity: 20,
        reservedQuantity: 0,
        avgUnitCost: 100,
      },
    });
  }, 60000);

  afterAll(async () => {
    try {
      if (originalTradingMinMarginSetting === null) {
        // leave default untouched if it didn't exist before
      } else {
        await prisma.systemSetting.updateMany({
          where: { key: "system_settings" },
          data: { value: originalTradingMinMarginSetting },
        });
      }

      if (createdIdemKeys.length > 0) {
        await prisma.idempotencyRecord.deleteMany({
          where: { key: { in: createdIdemKeys } },
        });
      }
      if (createdTxIds.length > 0) {
        const approvals = await prisma.quoteMarginApproval.findMany({
          where: { transactionId: { in: createdTxIds } },
          select: { id: true },
        });
        const apprIds = approvals.map((a) => a.id);
        await prisma.auditLog.deleteMany({
          where: { entityId: { in: [...createdTxIds, ...apprIds] } },
        });
        await prisma.quoteMarginApproval.deleteMany({
          where: { transactionId: { in: createdTxIds } },
        });
        await prisma.transactionHeader.deleteMany({
          where: { id: { in: createdTxIds } },
        });
      }
      if (createdRfqIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { entityId: { in: createdRfqIds } } });
        await prisma.rfqLineSourcing.deleteMany({ where: { rfqId: { in: createdRfqIds } } });
        await prisma.vendorQuoteBid.deleteMany({ where: { rfqId: { in: createdRfqIds } } });
        await prisma.rfq.deleteMany({ where: { id: { in: createdRfqIds } } });
      }
      if (createdMaterialIds.length > 0) {
        await prisma.warehouseStock.deleteMany({ where: { materialId: { in: createdMaterialIds } } });
        await prisma.materialMovement.deleteMany({ where: { materialId: { in: createdMaterialIds } } });
        await prisma.material.deleteMany({ where: { id: { in: createdMaterialIds } } });
      }
      if (createdWarehouseIds.length > 0) {
        await prisma.warehouse.deleteMany({ where: { id: { in: createdWarehouseIds } } });
      }
      if (createdSupplierIds.length > 0) {
        await prisma.client.deleteMany({ where: { id: { in: createdSupplierIds } } });
      }
      if (createdClientIds.length > 0) {
        await prisma.client.deleteMany({ where: { id: { in: createdClientIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      if (server) await new Promise<void>((r) => server.close(() => r()));
    }
  }, 60000);

  async function createQuote(
    codeSuffix: string,
    lines: Array<{
      materialId?: string | null;
      description: string;
      quantity: number;
      unitCostSnapshot?: number | null;
      costPricePerUnitExVat: number;
      sellingPricePerUnitExVat: number;
      sourcingWarehouseId?: string | null;
    }>
  ) {
    const code = `G3-QT-${codeSuffix}-${Date.now()}`;
    const creator = await prisma.user.findUniqueOrThrow({ where: { id: createdUserIds[0] } });
    const txHeader = await prisma.transactionHeader.create({
      data: {
        code,
        clientId: client.id,
        subject: `Group 3 Quote ${codeSuffix}`,
        transactionType: "Material Supply",
        status: "Draft",
        createdBy: creator.email,
        lineItems: {
          create: lines.map((l, idx) => {
            const totalCostExVat = l.quantity * l.costPricePerUnitExVat;
            const totalSellingExVat = l.quantity * l.sellingPricePerUnitExVat;
            const netProfitExVat = totalSellingExVat - totalCostExVat;
            const vatAmount = totalSellingExVat * 0.15;
            return {
              itemNumber: idx + 1,
              materialId: l.materialId ?? null,
              description: l.description,
              quantity: l.quantity,
              unit: "PCS",
              costPricePerUnitExVat: l.costPricePerUnitExVat,
              sellingPricePerUnitExVat: l.sellingPricePerUnitExVat,
              totalCostExVat,
              totalSellingExVat,
              netProfitExVat,
              markupPercentage: totalCostExVat > 0 ? (netProfitExVat / totalCostExVat) * 100 : 0,
              grossMarginPercentage: totalSellingExVat > 0 ? (netProfitExVat / totalSellingExVat) * 100 : 0,
              vatRatePercentage: 15,
              vatAmount,
              totalIncVat: totalSellingExVat + vatAmount,
              unitCostSnapshot: l.unitCostSnapshot !== undefined ? l.unitCostSnapshot : null,
              costSnapshotAt: l.unitCostSnapshot != null ? new Date() : null,
              sourcingWarehouseId: l.sourcingWarehouseId ?? null,
            };
          }),
        },
      },
    });
    createdTxIds.push(txHeader.id);
    return txHeader;
  }

  it("1. Submits normally when all lines and overall margin meet minimum (default 5%)", async () => {
    // unitCostSnapshot = 100, unitPrice = 115 -> margin = (115 - 100) / 115 = 13.04% >= 5%
    const qt = await createQuote("ABOVE", [
      {
        materialId: stdMaterial.id,
        description: "Standard Valve Above Margin",
        quantity: 10,
        unitCostSnapshot: 100,
        costPricePerUnitExVat: 100,
        sellingPricePerUnitExVat: 115,
      },
    ]);

    const res = await api("POST", `/api/transactions/${qt.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(res.status).toBe(200);
    expect(res.data.status).toBe("Pending Approval");
    expect(res.data.marginEvaluation.overallMarginPct).toBeCloseTo(13.04, 2);
    expect(res.data.marginEvaluation.failingLines).toHaveLength(0);
  });

  it("2. Below-margin quote returns 409 MARGIN_APPROVAL_REQUIRED with failingLines, sets NEEDS_MARGIN_APPROVAL, flags costEstimated when no snapshot, and preserves floorPrice check", async () => {
    // Floor price check still fires first (unitPrice 105 < floorPrice 110, even though 105 vs cost 80 is 23.8% margin)
    const qtFloor = await createQuote("FLOOR", [
      {
        materialId: floorMaterial.id,
        description: "Below Floor Pipe",
        quantity: 5,
        unitCostSnapshot: 80,
        costPricePerUnitExVat: 80,
        sellingPricePerUnitExVat: 105,
      },
    ]);
    const floorRes = await api("POST", `/api/transactions/${qtFloor.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(floorRes.status).toBe(400);
    expect(floorRes.data.code).toBe("BELOW_FLOOR_PRICE");

    // Below margin quote with 1 line using snapshot (margin 2.91%) and 1 line WITHOUT snapshot (uses warehouse WAC 100, price 102 -> margin 1.96%, costEstimated = true)
    const qtLow = await createQuote("BELOW", [
      {
        materialId: stdMaterial.id,
        description: "Snapshotted Thin Line",
        quantity: 5,
        unitCostSnapshot: 100,
        costPricePerUnitExVat: 100,
        sellingPricePerUnitExVat: 103,
      },
      {
        materialId: stdMaterial.id,
        description: "Unsnapshotted WAC Fallback Line",
        quantity: 5,
        unitCostSnapshot: null,
        costPricePerUnitExVat: 50, // stale line cost ignored in favor of warehouse WAC 100
        sellingPricePerUnitExVat: 102,
        sourcingWarehouseId: warehouse.id,
      },
    ]);

    const res = await api("POST", `/api/transactions/${qtLow.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(res.status).toBe(409);
    expect(res.data.code).toBe("MARGIN_APPROVAL_REQUIRED");
    expect(res.data.status).toBe("NEEDS_MARGIN_APPROVAL");
    expect(res.data.failingLines).toHaveLength(2);
    expect(res.data.failingLines[0].costEstimated).toBe(false);
    expect(res.data.failingLines[0].marginPct).toBeCloseTo(2.91, 2);
    expect(res.data.failingLines[1].costEstimated).toBe(true);
    expect(res.data.failingLines[1].unitCost).toBe(100);
    expect(res.data.failingLines[1].marginPct).toBeCloseTo(1.96, 2);

    // Persisted in database as NEEDS_MARGIN_APPROVAL
    const saved = await prisma.transactionHeader.findUniqueOrThrow({ where: { id: qtLow.id } });
    expect(saved.status).toBe("NEEDS_MARGIN_APPROVAL");
  });

  it("3. Enforces SoD (creator cannot approve even as Admin), RBAC (requires rfqs:approve), strict reason/Idempotency-Key validation, audits approval, and advances to Pending Approval", async () => {
    const qt = await createQuote("APPROVE-FLOW", [
      {
        materialId: stdMaterial.id,
        description: "Strategic Discount Valve",
        quantity: 10,
        unitCostSnapshot: 100,
        costPricePerUnitExVat: 100,
        sellingPricePerUnitExVat: 102, // 1.96% < 5%
      },
    ]);

    // Submit -> 409 NEEDS_MARGIN_APPROVAL
    const subRes = await api("POST", `/api/transactions/${qt.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(subRes.status).toBe(409);
    expect(subRes.data.status).toBe("NEEDS_MARGIN_APPROVAL");

    // A) User without rfqs:approve (Salesperson) -> 403
    const kNoPerm = `g3-noperm-${Date.now()}`;
    createdIdemKeys.push(kNoPerm);
    const noPermRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      salespersonToken,
      { reason: "Strategic client expansion discount approved verbally." },
      { "Idempotency-Key": kNoPerm }
    );
    expect(noPermRes.status).toBe(403);

    // B) Creator (even with Admin role!) cannot approve own quote -> 403 SOD_VIOLATION
    const kCreator = `g3-creator-${Date.now()}`;
    createdIdemKeys.push(kCreator);
    const creatorRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      creatorAdminToken,
      { reason: "Attempting self-approval of below-margin quote." },
      { "Idempotency-Key": kCreator }
    );
    expect(creatorRes.status).toBe(403);
    expect(creatorRes.data.code).toBe("SOD_VIOLATION");

    // C) Short reason (<10 chars) -> 400
    const kShort = `g3-short-${Date.now()}`;
    createdIdemKeys.push(kShort);
    const shortRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      approverManagerToken,
      { reason: "Too short" },
      { "Idempotency-Key": kShort }
    );
    expect(shortRes.status).toBe(400);

    // D) Missing Idempotency-Key -> 400
    const noKeyRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      approverManagerToken,
      { reason: "Strategic key account discount for multi-year renewal." }
    );
    expect(noKeyRes.status).toBe(400);
    expect(noKeyRes.data.code).toBe("IDEMPOTENCY_KEY_REQUIRED");

    // E) Independent user with rfqs:approve approves with valid reason & Idempotency-Key -> 200 Pending Approval
    const kValid = `g3-valid-${Date.now()}`;
    createdIdemKeys.push(kValid);
    const reason = "Approved for strategic Yanbu refinery anchor client multi-year framework.";
    const approveRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      approverManagerToken,
      { reason },
      { "Idempotency-Key": kValid }
    );
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.status).toBe("Pending Approval");
    expect(approveRes.data.approval.status).toBe("ACTIVE");
    expect(approveRes.data.approval.reason).toBe(reason);
    expect(approveRes.data.approval.overallMarginPct).toBeCloseTo(1.96, 2);
    expect(approveRes.data.approval.requiredMinMarginPct).toBe(5);
    expect(approveRes.data.transaction.status).toBe("Pending Approval");

    // Replay with same Idempotency-Key returns cached 200 without duplicating QuoteMarginApproval
    const replayRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      approverManagerToken,
      { reason },
      { "Idempotency-Key": kValid }
    );
    expect(replayRes.status).toBe(200);
    expect(await prisma.quoteMarginApproval.count({ where: { transactionId: qt.id } })).toBe(1);

    // F) AuditLog entry written for QuoteMarginApproval
    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        entity: "QuoteMarginApproval",
        entityId: approveRes.data.approval.id,
        action: "APPROVE_MARGIN",
      },
    });
    expect(auditEntry).not.toBeNull();
    expect(auditEntry?.details).toContain(reason);

    // G) Continues into normal commercial approval flow -> Approved
    const normalApproveRes = await api("POST", `/api/transactions/${qt.id}/workflow`, approverManagerToken, {
      action: "APPROVE",
    });
    expect(normalApproveRes.status).toBe(200);
    expect(normalApproveRes.data.status).toBe("Approved");
  });

  it("4. Refreshing cost snapshot via buildQuoteFromSelectedBids voids active margin approval and returns quote to NEEDS_MARGIN_APPROVAL", async () => {
    const ts = Date.now();
    // Create RFQ with vendor bid at 100 SAR
    const rfq = await prisma.rfq.create({
      data: {
        code: `G3-RFQ-${ts}`,
        clientId: client.id,
        title: "Group 3 Snapshot Refresh RFQ",
        type: "Supply",
        enquiryCategory: "MATERIAL_SUPPLY",
        status: "On Sourcing",
      },
    });
    createdRfqIds.push(rfq.id);

    const bid1 = await prisma.vendorQuoteBid.create({
      data: {
        code: `G3-BID-${ts}`,
        rfqId: rfq.id,
        vendorId: supplier.id,
        materialId: stdMaterial.id,
        description: stdMaterial.name,
        quantity: 10,
        unit: "PCS",
        unitCost: 100,
        leadTimeDays: 5,
        isSelected: true,
      },
    });

    await prisma.rfqLineSourcing.create({
      data: {
        rfqId: rfq.id,
        rfqLineKey: `MAT:${stdMaterial.id}`,
        mode: "BUY",
        materialId: stdMaterial.id,
        description: stdMaterial.name,
        requestedQty: 10,
        stockQty: 0,
        transferQty: 0,
        buyQty: 10,
        decidedById: createdUserIds[0],
      },
    });

    // Build initial quote with 2% markup (selling 102, costSnapshot 100 -> margin 1.96% < 5%)
    const build1 = await api("POST", `/api/rfqs/${rfq.id}/build-quote-from-bids`, creatorAdminToken, {
      markupPct: 2,
    });
    expect(build1.status).toBe(201);
    const quoteId = build1.data.id;
    createdTxIds.push(quoteId);

    // Submit -> 409 NEEDS_MARGIN_APPROVAL
    const sub1 = await api("POST", `/api/transactions/${quoteId}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(sub1.status).toBe(409);
    expect(sub1.data.status).toBe("NEEDS_MARGIN_APPROVAL");

    // Independent approver approves margin -> Pending Approval
    const kRefresh = `g3-refresh-appr-${ts}`;
    createdIdemKeys.push(kRefresh);
    const appr = await api(
      "POST",
      `/api/transactions/${quoteId}/approve-margin`,
      approverManagerToken,
      { reason: "Approved initial 1.96% margin on vendor bid of SAR 100." },
      { "Idempotency-Key": kRefresh }
    );
    expect(appr.status).toBe(200);
    expect(appr.data.status).toBe("Pending Approval");
    const approvalId = appr.data.approval.id;

    // Vendor revises bid cost upward from 100 -> 101.50; refresh quote cost snapshot from sourcing
    await prisma.vendorQuoteBid.update({
      where: { id: bid1.id },
      data: { unitCost: 101.5 },
    });

    const build2 = await api("POST", `/api/rfqs/${rfq.id}/build-quote-from-bids`, creatorAdminToken, {
      transactionId: quoteId,
    });
    expect(build2.status).toBe(201);

    // Active approval MUST be VOIDED and quote status MUST return to NEEDS_MARGIN_APPROVAL
    const voidedApproval = await prisma.quoteMarginApproval.findUniqueOrThrow({ where: { id: approvalId } });
    expect(voidedApproval.status).toBe("VOIDED");
    expect(voidedApproval.voidedAt).not.toBeNull();
    expect(voidedApproval.voidReason).toContain("Cost snapshot refreshed");

    const refreshedQuote = await prisma.transactionHeader.findUniqueOrThrow({
      where: { id: quoteId },
      include: { lineItems: true },
    });
    expect(refreshedQuote.status).toBe("NEEDS_MARGIN_APPROVAL");
    expect(refreshedQuote.lineItems).toHaveLength(1);
    expect(refreshedQuote.lineItems[0].unitCostSnapshot).toBe(101.5);
    expect(refreshedQuote.lineItems[0].sellingPricePerUnitExVat).toBe(102);

    // Void audit log recorded
    const voidAudit = await prisma.auditLog.findFirst({
      where: { entity: "QuoteMarginApproval", entityId: approvalId, action: "VOID_MARGIN_APPROVAL" },
    });
    expect(voidAudit).not.toBeNull();
  });

  it("5. Per-material minMarginPct overrides system setting tradingMinMarginPct (both higher and lower)", async () => {
    // A) Higher material override (15%): line has 10% margin (cost 90, sell 100) — beats 5% default, FAILS 15% material override!
    const qtHigh = await createQuote("HIGH-MAT", [
      {
        materialId: highMinMaterial.id,
        description: "Specialty Pump 10% margin vs 15% SKU min",
        quantity: 5,
        unitCostSnapshot: 90,
        costPricePerUnitExVat: 90,
        sellingPricePerUnitExVat: 100, // 10% margin
      },
    ]);

    const highRes = await api("POST", `/api/transactions/${qtHigh.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(highRes.status).toBe(409);
    expect(highRes.data.code).toBe("MARGIN_APPROVAL_REQUIRED");
    expect(highRes.data.overallBelowMinimum).toBe(false); // 10% >= 5% overall
    expect(highRes.data.failingLines).toHaveLength(1);
    expect(highRes.data.failingLines[0].requiredMinMarginPct).toBe(15);
    expect(highRes.data.failingLines[0].minMarginSource).toBe("MATERIAL");
    expect(highRes.data.failingLines[0].marginPct).toBe(10);

    // B) Lower material override (2%): line 1 is commodity bolt at 3% margin (passes 2% SKU min),
    // paired with line 2 at 20% margin so overall margin (11.5%) >= 5% default setting -> SUBMITS normally!
    const qtLowOverride = await createQuote("LOW-MAT", [
      {
        materialId: lowMinMaterial.id,
        description: "Commodity Bolt 3% margin vs 2% SKU min",
        quantity: 10,
        unitCostSnapshot: 97,
        costPricePerUnitExVat: 97,
        sellingPricePerUnitExVat: 100, // 3% margin >= 2% material override
      },
      {
        materialId: stdMaterial.id,
        description: "Standard Valve 20% margin",
        quantity: 10,
        unitCostSnapshot: 80,
        costPricePerUnitExVat: 80,
        sellingPricePerUnitExVat: 100, // 20% margin
      },
    ]);

    const lowRes = await api("POST", `/api/transactions/${qtLowOverride.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(lowRes.status).toBe(200);
    expect(lowRes.data.status).toBe("Pending Approval");
    expect(lowRes.data.marginEvaluation.failingLines).toHaveLength(0);
    expect(lowRes.data.marginEvaluation.lines[0].requiredMinMarginPct).toBe(2);
    expect(lowRes.data.marginEvaluation.lines[0].minMarginSource).toBe("MATERIAL");
  });

  it("6. Review fix: editing a line after approval voids it, non-rfqs:approve user is blocked, Idempotency-Key replay returns stored result with 1 row, and NEEDS_MARGIN_APPROVAL shows in list and status filter", async () => {
    const ts = Date.now();
    // Create a below-margin quote and submit -> NEEDS_MARGIN_APPROVAL
    const qt = await createQuote(`REV6-${ts}`, [
      {
        materialId: stdMaterial.id,
        description: "Review Test Valve",
        quantity: 10,
        unitCostSnapshot: 100,
        costPricePerUnitExVat: 100,
        sellingPricePerUnitExVat: 102, // 1.96% < 5%
      },
    ]);

    const subRes = await api("POST", `/api/transactions/${qt.id}/workflow`, creatorAdminToken, {
      action: "SUBMIT",
    });
    expect(subRes.status).toBe(409);
    expect(subRes.data.status).toBe("NEEDS_MARGIN_APPROVAL");

    // 1. Verify NEEDS_MARGIN_APPROVAL shows in unfiltered list AND matches ?status=NEEDS_MARGIN_APPROVAL filter
    const listAll = await api("GET", "/api/transactions?limit=500", creatorAdminToken);
    expect(listAll.status).toBe(200);
    const inAll = (listAll.data as any[]).find((row: any) => row.id === qt.id);
    expect(inAll).toBeTruthy();
    expect(inAll.status).toBe("NEEDS_MARGIN_APPROVAL");

    const listFiltered = await api(
      "GET",
      "/api/transactions?status=NEEDS_MARGIN_APPROVAL&limit=500",
      creatorAdminToken
    );
    expect(listFiltered.status).toBe(200);
    expect((listFiltered.data as any[]).some((row: any) => row.id === qt.id)).toBe(true);
    expect((listFiltered.data as any[]).every((row: any) => row.status === "NEEDS_MARGIN_APPROVAL")).toBe(true);

    // 2. User without rfqs:approve (Salesperson) cannot approve margin -> 403 and 0 approval rows
    const kNoPerm = `g3-rev6-noperm-${ts}`;
    createdIdemKeys.push(kNoPerm);
    const noPermRes = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      salespersonToken,
      { reason: "Salesperson attempting unauthorized margin override approval." },
      { "Idempotency-Key": kNoPerm }
    );
    expect(noPermRes.status).toBe(403);
    expect(await prisma.quoteMarginApproval.count({ where: { transactionId: qt.id } })).toBe(0);

    // 3. Independent approver approves margin; replaying exact same Idempotency-Key returns exact stored result & creates no second row
    const kReplay = `g3-rev6-replay-${ts}`;
    createdIdemKeys.push(kReplay);
    const approvalReason = "Approved 1.96% introductory margin for strategic industrial client.";
    const firstAppr = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      approverManagerToken,
      { reason: approvalReason },
      { "Idempotency-Key": kReplay }
    );
    expect(firstAppr.status).toBe(200);
    expect(firstAppr.data.status).toBe("Pending Approval");
    const firstApprovalId = firstAppr.data.approval.id;

    const replayAppr = await api(
      "POST",
      `/api/transactions/${qt.id}/approve-margin`,
      approverManagerToken,
      { reason: approvalReason },
      { "Idempotency-Key": kReplay }
    );
    expect(replayAppr.status).toBe(200);
    expect(replayAppr.data.approval.id).toBe(firstApprovalId);
    expect(replayAppr.data.status).toBe(firstAppr.data.status);
    expect(replayAppr.data.approval.reason).toBe(approvalReason);
    expect(await prisma.quoteMarginApproval.count({ where: { transactionId: qt.id } })).toBe(1);

    // 4. Editing a line item after approval voids the active QuoteMarginApproval and returns quote to NEEDS_MARGIN_APPROVAL
    const linesBefore = await prisma.transactionLineItem.findMany({ where: { transactionId: qt.id } });
    expect(linesBefore).toHaveLength(1);
    const lineId = linesBefore[0].id;

    const editRes = await api(
      "PUT",
      `/api/transactions/${qt.id}/line-items/${lineId}`,
      creatorAdminToken,
      { sellingPricePerUnitExVat: 101 } // still below 5% minimum (0.99% margin)
    );
    expect(editRes.status).toBe(200);

    const approvalAfterEdit = await prisma.quoteMarginApproval.findUniqueOrThrow({
      where: { id: firstApprovalId },
    });
    expect(approvalAfterEdit.status).toBe("VOIDED");
    expect(approvalAfterEdit.voidedAt).not.toBeNull();
    expect(approvalAfterEdit.voidReason).toContain("BoQ line item updated");

    const quoteAfterEdit = await prisma.transactionHeader.findUniqueOrThrow({ where: { id: qt.id } });
    expect(quoteAfterEdit.status).toBe("NEEDS_MARGIN_APPROVAL");

    // Re-appears in ?status=NEEDS_MARGIN_APPROVAL filter after line edit
    const listFilteredAgain = await api(
      "GET",
      "/api/transactions?status=NEEDS_MARGIN_APPROVAL&limit=500",
      creatorAdminToken
    );
    expect(listFilteredAgain.status).toBe(200);
    expect((listFilteredAgain.data as any[]).some((row: any) => row.id === qt.id)).toBe(true);
  });
});
