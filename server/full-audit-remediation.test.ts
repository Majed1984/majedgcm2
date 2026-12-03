import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import {
  prisma,
  authenticateToken,
  maskEntity,
  sanitizeCsvCell,
  checkTransition,
  generateCode,
} from "./utils";
import {
  calculateLeaveSalary,
  calculateSaudiEosb,
  isSaudiWorker,
} from "./services/saudi-payroll-engine";
import {
  generateEphemeralCryptoStamp,
  encodeTlvTag,
} from "./modules/zatca/zatca-qr-tlv.service";
import { ZatcaUblBuilderService } from "./modules/zatca/zatca-ubl-builder.service";
import authRouter from "./routes/auth";
import projectsRouter from "./routes/projects";
import financeRouter from "./routes/finance";
import treasuryRouter from "./routes/treasury";
import manpowerRouter from "./routes/manpower";
import documentsRouter from "./routes/documents";
import procurementRouter from "./routes/procurement";
import apiIndexRouter from "./routes/api/index";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Full-Stack Audit Remediation Regressions (P0–P2 Security, ZATCA, Accounting & Operations)", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let viewerAuth = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const createdIds: {
    workerId?: string;
    invoiceId?: string;
    contractBillingId?: string;
    jvIds: string[];
  } = { jvIds: [] };

  beforeAll(async () => {
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirst({ where: { role: "Admin" } });
    const viewerUser = await prisma.user.findFirst({ where: { role: "Viewer" } });

    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser?.id || "admin-id", email: adminUser?.email || "admin@gcm.com", name: "Audit Admin", role: "Admin" },
      secret,
      { expiresIn: "1h", algorithm: "HS256" }
    )}`;
    viewerAuth = `Bearer ${jwt.sign(
      { id: viewerUser?.id || "viewer-id", email: viewerUser?.email || "viewer@gcm.com", name: "Audit Viewer", role: "Viewer" },
      secret,
      { expiresIn: "1h", algorithm: "HS256" }
    )}`;

    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRouter);
    app.use("/api/projects", authenticateToken, projectsRouter);
    app.use("/api/finance", authenticateToken, financeRouter);
    app.use("/api/treasury", authenticateToken, treasuryRouter);
    app.use("/api/manpower", authenticateToken, manpowerRouter);
    app.use("/api/documents", authenticateToken, documentsRouter);
    app.use("/api/procurement", authenticateToken, procurementRouter);
    app.use("/api", authenticateToken, apiIndexRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (createdIds.contractBillingId) {
      await prisma.contractBillingLedger.deleteMany({ where: { id: createdIds.contractBillingId } }).catch(() => {});
    }
    if (createdIds.jvIds.length > 0) {
      await prisma.journalEntryLine.deleteMany({ where: { journalEntryId: { in: createdIds.jvIds } } }).catch(() => {});
      await prisma.journalEntry.deleteMany({ where: { id: { in: createdIds.jvIds } } }).catch(() => {});
    }
    if (createdIds.invoiceId) {
      await prisma.financeInvoice.deleteMany({ where: { id: createdIds.invoiceId } }).catch(() => {});
    }
    if (createdIds.workerId) {
      await prisma.worker.deleteMany({ where: { id: createdIds.workerId } }).catch(() => {});
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("1. Masks HR GOSI/EOSB/leave/Wave 2-5 fields and safely handles shared object references via WeakMap", () => {
    const sharedSensitive = {
      gosiBase: 12000,
      totalGosi: 2580,
      fullTerminationAward: 45000,
      paidSalary: 3200,
      billing_rate: 85,
      fxGainLossSar: 300,
      netSettlementAmount: 1950,
      effectiveUnitPrice: 420,
    };
    const payload = { first: sharedSensitive, second: sharedSensitive };
    const masked = maskEntity(payload, "Viewer");

    expect(masked.first.gosiBase).toBe("Restricted");
    expect(masked.second.gosiBase).toBe("Restricted");
    expect(masked.second.totalGosi).toBe("Restricted");
    expect(masked.second.fullTerminationAward).toBe("Restricted");
    expect(masked.second.paidSalary).toBe("Restricted");
    expect(masked.second.billing_rate).toBe("Restricted");
    expect(masked.second.fxGainLossSar).toBe("Restricted");
    expect(masked.second.netSettlementAmount).toBe("Restricted");
    expect(masked.second.effectiveUnitPrice).toBe("Restricted");
  });

  it("2. Neutralizes CSV formula injection while leaving safe plain headers unquoted", () => {
    expect(sanitizeCsvCell("Worker Code")).toBe("Worker Code");
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toMatch(/^"'=CMD/);
    expect(sanitizeCsvCell("+1+1")).toMatch(/^"'\+1\+1"/);
    expect(sanitizeCsvCell("-100")).toMatch(/^"'-100"/);
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toMatch(/^"'@SUM/);
  });

  it("3. Locks PayrollBatch REJECTED as a terminal state and unifies PayrollAdjustment numbering", async () => {
    expect(checkTransition("PayrollBatch", "REJECTED", "DRAFT")).toBe(false);
    expect(checkTransition("PayrollBatch", "REJECTED", "APPROVED")).toBe(false);
    expect(checkTransition("PayrollBatch", "REJECTED", "PAID")).toBe(false);

    const c1 = await generateCode("PayrollAdj", "hr");
    const c2 = await generateCode("PayrollAdjustment", "hr");
    expect(c1).toMatch(/^PADJ-\d{4}-\d{6}$/);
    expect(c2).toMatch(/^PADJ-\d{4}-\d{6}$/);
    expect(c1).not.toBe(c2);
  });

  it("4. Enforces Saudi Labor Law Art. 117 tiered sick leave, invalid hireDate EOSB safety, and explicit isSaudiNational=false", () => {
    // 3,000 SAR/month -> 100 SAR/day
    expect(calculateLeaveSalary(3000, 10, "SICK", 0)).toBe(1000); // 10 days @ 100%
    expect(calculateLeaveSalary(3000, 20, "SICK", 20)).toBe(1750); // 10 @ 100% (1000) + 10 @ 75% (750)
    expect(calculateLeaveSalary(3000, 20, "SICK", 85)).toBe(375); // 5 @ 75% (375) + 15 @ 0% (0)
    expect(calculateLeaveSalary(3000, 5, "SICK", 95)).toBe(0); // All > 90 days unpaid

    const eosb = calculateSaudiEosb({
      employmentType: "EMPLOYEE",
      hireDate: "not-a-valid-date",
      monthlyWageBase: 6000,
    });
    expect(Number.isFinite(eosb.yearsOfService)).toBe(true);
    expect(Number.isFinite(eosb.fullTerminationAward)).toBe(true);

    expect(isSaudiWorker(false, "Saudi")).toBe(false);
    expect(isSaudiWorker(true, "Indian")).toBe(true);
  });

  it("5. Produces ZATCA Phase 2 secp256k1 crypto stamps, unsigned single-byte TLV lengths (128-255B), and BR-CO-10 discounted UBL XML", () => {
    const stamp = generateEphemeralCryptoStamp(Buffer.from("zatca-invoice-hash"));
    expect(stamp.signature.length).toBeGreaterThan(32);
    expect(stamp.publicKeyDer.length).toBeGreaterThan(32);

    const payload200 = Buffer.alloc(200, 0x41);
    const tlv = encodeTlvTag(8, payload200);
    expect(tlv[0]).toBe(8);
    expect(tlv[1]).toBe(200); // Single-byte unsigned length, NOT BER 0x81
    expect(tlv.length).toBe(202);

    const built = ZatcaUblBuilderService.buildInvoiceXml({
      code: "INV-AUDIT-001",
      uuid: "11111111-2222-4333-8444-555555555555",
      icv: 42,
      previousInvoiceHash: "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==",
      issueDate: "2026-12-01",
      issueTime: "10:00:00",
      invoiceTypeCode: "388",
      invoiceSubtype: "STANDARD",
      seller: {
        name: "Al-Khobar & Yanbu Contracting",
        vatNumber: "310123456700003",
        city: "Yanbu",
      },
      buyer: {
        name: "Riyadh Steel & Pipe Co",
        vatNumber: "300987654300003",
      },
      lines: [
        {
          id: "1",
          name: "Pipe & Valve Supply",
          quantity: 10,
          unitPrice: 100,
          discountAmount: 100,
          taxCategoryCode: "S",
          vatRate: 0.15,
        },
      ],
    });

    expect(built.baseAmount).toBe(900);
    expect(built.vatAmount).toBe(135);
    expect(built.totalWithVat).toBe(1035);
    expect(built.xml).toContain("<cbc:LineExtensionAmount currencyID=\"SAR\">900.00</cbc:LineExtensionAmount>");
    expect(built.xml).toContain("Al-Khobar &amp; Yanbu Contracting");
    expect(built.xml).not.toContain("&amp;amp;");
  });

  it("6. Enforces live API security & accounting guards: download-token rejection on /me, nested project masking, CN payment block, core GL account guard, retention cap, terminated worker block & MIME allowlist", async () => {
    // A. Download-scoped JWT rejected on /api/auth/me
    const dlToken = jwt.sign(
      { id: "admin-id", email: "admin@gcm.com", role: "Admin", purpose: "download", resourcePath: "/api/documents/1/download" },
      secret,
      { expiresIn: "5m", algorithm: "HS256" }
    );
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${dlToken}` },
    });
    expect(meRes.status).toBe(401);

    // B. GET /api/projects masks nested contract & milestone financials for Viewer
    const projRes = await fetch(`${baseUrl}/projects?page=1&pageSize=3`, {
      headers: { Authorization: viewerAuth },
    });
    expect(projRes.status).toBe(200);
    const projData = await projRes.json();
    const withContract = (projData.items || []).find((p: any) => p.contract && p.contract.value !== undefined);
    if (withContract) {
      expect(withContract.contract.value).toBe("Restricted");
    }

    // C. POST /api/finance/invoices/:id/payments rejects Credit Notes (381)
    const anyClient = await prisma.client.findFirst({ select: { id: true } });
    const cnInv = await prisma.financeInvoice.create({
      data: {
        code: `CN-AUDIT-${Date.now()}`,
        clientId: anyClient!.id,
        amount: 500,
        vatAmount: 75,
        grossAmount: 575,
        status: "ISSUED",
        isIssued: true,
        invoiceTypeCode: "381",
      },
    });
    createdIds.invoiceId = cnInv.id;

    const payCnRes = await fetch(`${baseUrl}/finance/invoices/${cnInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ amount: 100, paymentMethod: "BANK_TRANSFER" }),
    });
    expect(payCnRes.status).toBe(400);

    // D. PUT /api/finance/accounts/:id blocks deactivating core SOCPA account with non-zero balance
    const acc1010 = await prisma.account.findUnique({ where: { code: "1010" } });
    if (acc1010 && Math.abs(Number(acc1010.balance || 0)) > 0.01) {
      const deactRes = await fetch(`${baseUrl}/finance/accounts/${acc1010.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({ isActive: false }),
      });
      expect(deactRes.status).toBe(400);
      const deactBody = await deactRes.json();
      expect(deactBody.code).toBe("CORE_ACCOUNT_NONZERO_BALANCE");
    }

    // E. Treasury contract-billing respects retentionPct: 0 and blocks releasing more retention than held
    const fakeContractId = `con-ret-audit-${Date.now()}`;
    const zeroRetRes = await fetch(`${baseUrl}/treasury/contract-billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ contractId: fakeContractId, entryType: "IPC_PROGRESS", amount: 1000, retentionPct: 0 }),
    });
    expect(zeroRetRes.status).toBe(201);
    const zeroRetBody = await zeroRetRes.json();
    createdIds.contractBillingId = zeroRetBody.record.id;
    if (zeroRetBody.journalEntry?.id) createdIds.jvIds.push(zeroRetBody.journalEntry.id);
    expect(zeroRetBody.record.retentionPct).toBe(0);
    expect(zeroRetBody.record.retentionHeld).toBe(0);

    const overRelRes = await fetch(`${baseUrl}/treasury/contract-billing`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ contractId: fakeContractId, entryType: "RETENTION_RELEASE", amount: 500 }),
    });
    expect(overRelRes.status).toBe(400);
    const overRelBody = await overRelRes.json();
    expect(overRelBody.code).toBe("RETENTION_RELEASE_EXCEEDS_HELD");

    // F. Manpower blocks assigning TERMINATED workers
    const termWorker = await prisma.worker.create({
      data: {
        code: `WRK-TERM-${Date.now()}`,
        first_name: "Terminated",
        last_name: "Audit Worker",
        full_name: "Terminated Audit Worker",
        trade: "Welder",
        status: "TERMINATED",
      },
    });
    createdIds.workerId = termWorker.id;

    const anyProj = await prisma.project.findFirst({ select: { id: true } });
    const termAsgRes = await fetch(`${baseUrl}/manpower/assignments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ project_id: anyProj!.id, worker_ids: [termWorker.id] }),
    });
    expect(termAsgRes.status).toBe(400);
    const termAsgBody = await termAsgRes.json();
    expect(termAsgBody.code).toBe("WORKER_TERMINATED");

    // G. Document Vault rejects executable/XSS MIME types (text/html, image/svg+xml)
    const xssDocRes = await fetch(`${baseUrl}/documents/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: "payload.html",
        fileType: "text/html",
        fileBase64: Buffer.from("<script>alert(1)</script>").toString("base64"),
      }),
    });
    expect(xssDocRes.status).toBe(400);
  });

  it("7. Clears full GRNI (2020) and credits Purchase Price Variance (5010) when vendor bills below PO price", async () => {
    const suffix = Date.now().toString().slice(-6);
    const poRes = await fetch(`${baseUrl}/procurement/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        supplierName: `PPV Discount Supplier ${suffix}`,
        items: [{ description: "Discounted Steel Plate", quantity: 10, unitPrice: 100 }],
      }),
    });
    expect(poRes.status).toBe(201);
    const po = await poRes.json();

    // Approve PO -> APPROVED -> ORDERED
    const appRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(appRes.status).toBe(200);

    const ordRes = await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "ORDERED" }),
    });
    expect(ordRes.status).toBe(200);

    // Receive full 10 units @ PO price 100 -> accrues Dr 1300 (1000) / Cr 2020 GRNI (1000)
    const grnRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        receivedBy: "Storekeeper PPV",
        items: [{ itemId: po.items[0].id, receivedQuantity: 10 }],
      }),
    });
    expect([200, 201]).toContain(grnRes.status);

    // Vendor gives 10% discount -> bills 10 units @ 90 (= 900 net + 135 VAT = 1035 gross)
    const vbRes = await fetch(`${baseUrl}/procurement/vendor-bills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        poId: po.id,
        vendorBillNo: `VINV-PPV-${suffix}`,
        supplierName: `PPV Discount Supplier ${suffix}`,
        billItems: [{ poItemId: po.items[0].id, description: "Discounted Steel Plate", quantityBilled: 10, unitPrice: 90 }],
      }),
    });
    expect(vbRes.status).toBe(201);
    const vbBody = await vbRes.json();
    const createdBill = vbBody.vendorBill;
    expect(createdBill.status).toBe("APPROVED");

    const jv = await prisma.journalEntry.findUnique({
      where: { id: vbBody.journalEntry.id },
      include: { lines: { include: { account: true } } },
    });
    expect(jv).toBeTruthy();
    expect(jv!.totalDebit).toBe(1135);
    expect(jv!.totalCredit).toBe(1135);
    expect(jv!.lines.some((l) => l.account.code === "2020" && l.debit === 1000)).toBe(true);
    expect(jv!.lines.some((l) => l.account.code === "1050" && l.debit === 135)).toBe(true);
    expect(jv!.lines.some((l) => l.account.code === "2010" && l.credit === 1035)).toBe(true);
    expect(jv!.lines.some((l) => l.account.code === "5010" && l.credit === 100)).toBe(true);

    // Clean up test PO/GRN/Bill/JVs
    if (jv?.id) createdIds.jvIds.push(jv.id);
    const grnRow = await prisma.grn.findFirst({ where: { poId: po.id } });
    if (grnRow) {
      const grnJv = await prisma.journalEntry.findFirst({ where: { referenceType: "GRN", referenceId: grnRow.id } });
      if (grnJv?.id) createdIds.jvIds.push(grnJv.id);
    }
    await prisma.vendorBillItem.deleteMany({ where: { billId: createdBill.id } }).catch(() => {});
    await prisma.vendorBill.deleteMany({ where: { id: createdBill.id } }).catch(() => {});
    await prisma.grn.deleteMany({ where: { poId: po.id } }).catch(() => {});
    await prisma.poItem.deleteMany({ where: { poId: po.id } }).catch(() => {});
    await prisma.purchaseOrder.deleteMany({ where: { id: po.id } }).catch(() => {});
  });
});
