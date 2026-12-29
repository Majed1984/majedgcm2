import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import path from "path";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group4-validation");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import {
  prisma,
  authenticateToken,
  InvoiceRequestUpdateSchema,
  PurchaseOrderUpdateSchema,
} from "./utils";
import clientsRouter from "./routes/clients";
import materialsRouter from "./routes/materials";
import inventoryRouter from "./routes/inventory";
import invoiceRequestsRouter from "./routes/invoice_requests";
import procurementRouter from "./routes/procurement";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Group 4 — Strict Zod Validation, Axios Hygiene & Codebase Guardrails", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  let adminAuth = "";
  let seededClientId = "";
  let seededMaterialId = "";
  let seededWarehouseId = "";
  let seededProjectId = "";
  let seededPoId = "";

  async function apiReq(method: "POST" | "PUT" | "PATCH", urlPath: string, body: unknown) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Authorization: adminAuth,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json, rawText: text };
  }

  function expectStrict400(
    res: { status: number; json: any; rawText: string },
    label: string
  ) {
    expect(res.status, `${label} should return HTTP 400`).toBe(400);
    expect(typeof res.json?.error, `${label} error should be string`).toBe("string");
    expect(res.json.error.length, `${label} error non-empty`).toBeGreaterThan(0);
    expect(res.json?.fieldErrors, `${label} should include fieldErrors`).toBeTruthy();
    expect(typeof res.json.fieldErrors).toBe("object");
    expect(res.rawText).not.toMatch(/PrismaClient|ZodError|\bat\s+\w+\s+\(/);
  }

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group4-validation");
    await AccountingAutomationService.ensureChartOfAccounts();

    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    adminAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, name: adminUser.name, role: adminUser.role },
      secret,
      { expiresIn: "1h" }
    )}`;

    const suffix = Date.now().toString().slice(-6);
    const client = await prisma.client.findFirstOrThrow();
    seededClientId = client.id;

    const wh = await prisma.warehouse.create({
      data: {
        code: `WH-G4-${suffix}`,
        name: "Group4 Validation Warehouse",
        location: "Riyadh",
        isActive: true,
        isDefault: true,
      },
    });
    seededWarehouseId = wh.id;

    const mat = await prisma.material.create({
      data: {
        code: `MAT-G4-${suffix}`,
        name: "Group4 Steel Beam",
        unit: "TON",
        quantity: 20,
        minStock: 2,
        unitCost: 1000,
        sellingPrice: 1300,
      },
    });
    seededMaterialId = mat.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CNT-G4-${suffix}`,
        clientId: client.id,
        title: "Group4 Validation Contract",
        value: 100000,
        status: "ACTIVE",
        startDate: new Date("2026-01-01"),
        endDate: new Date("2026-12-31"),
      },
    });
    const project = await prisma.project.create({
      data: {
        code: `PRJ-G4-${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        title: "Group4 Validation Project",
        contractValue: 100000,
        status: "IN_PROGRESS",
      },
    });
    seededProjectId = project.id;

    const po = await prisma.purchaseOrder.create({
      data: {
        code: `PO-G4-${suffix}`,
        supplierName: "Group4 Supplier Co",
        totalAmount: 5000,
        status: "DRAFT",
        createdById: adminUser.id,
        items: {
          create: [
            {
              description: "Group4 Steel Beam",
              materialId: mat.id,
              quantity: 5,
              unitPrice: 1000,
            },
          ],
        },
      },
    });
    seededPoId = po.id;

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/clients", clientsRouter);
    app.use("/api/materials", materialsRouter);
    app.use("/api/inventory", inventoryRouter);
    app.use("/api/invoice-requests", invoiceRequestsRouter);
    app.use("/api/procurement", procurementRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("rejects unknown/extra keys with HTTP 400 + fieldErrors across all 5 route modules", async () => {
    const cases: Array<{ label: string; method: "POST" | "PUT"; path: string; body: Record<string, unknown> }> = [
      // 1. clients.ts
      { label: "POST /clients", method: "POST", path: "/clients", body: { name: "Acme", injectedRole: "Admin" } },
      { label: "PUT /clients/:id", method: "PUT", path: `/clients/${seededClientId}`, body: { name: "Acme", hacked: true } },
      { label: "POST /clients/:id/contacts", method: "POST", path: `/clients/${seededClientId}/contacts`, body: { name: "Ali", extra: 1 } },
      { label: "PUT /clients/:id/archive", method: "PUT", path: `/clients/${seededClientId}/archive`, body: { unexpected: "x" } },
      { label: "PUT /clients/:id/restore", method: "PUT", path: `/clients/${seededClientId}/restore`, body: { unexpected: "x" } },

      // 2. materials.ts
      { label: "POST /materials", method: "POST", path: "/materials", body: { name: "Cement", unknownField: 99 } },
      { label: "PUT /materials/:id", method: "PUT", path: `/materials/${seededMaterialId}`, body: { name: "Cement", secret: "no" } },
      { label: "POST /materials/:id/receive", method: "POST", path: `/materials/${seededMaterialId}/receive`, body: { quantity: 5, extra: true } },
      { label: "POST /materials/:id/issue", method: "POST", path: `/materials/${seededMaterialId}/issue`, body: { quantity: 1, spoof: "x" } },
      { label: "POST /materials/:id/movements", method: "POST", path: `/materials/${seededMaterialId}/movements`, body: { type: "ISSUE", quantity: 1, badKey: 1 } },

      // 3. inventory.ts
      { label: "POST /inventory/warehouses", method: "POST", path: "/inventory/warehouses", body: { name: "WH2", bogus: 1 } },
      { label: "POST /inventory/replenish", method: "POST", path: "/inventory/replenish", body: { materialId: seededMaterialId, extra: "no" } },
      { label: "POST /inventory/transfers", method: "POST", path: "/inventory/transfers", body: { materialId: seededMaterialId, fromWarehouseId: seededWarehouseId, toWarehouseId: seededWarehouseId, quantity: 1, extra: 1 } },
      { label: "POST /inventory/adjustments", method: "POST", path: "/inventory/adjustments", body: { materialId: seededMaterialId, quantityDelta: -1, reason: "Test", extra: 1 } },
      { label: "POST /inventory/adjustments/:id/approve", method: "POST", path: "/inventory/adjustments/nonexistent/approve", body: { extra: 1 } },
      { label: "POST /inventory/cycle-counts", method: "POST", path: "/inventory/cycle-counts", body: { warehouseId: seededWarehouseId, items: [{ materialId: seededMaterialId, countedQty: 10 }], extra: 1 } },
      { label: "POST /inventory/cycle-counts/:id/reconcile", method: "POST", path: "/inventory/cycle-counts/nonexistent/reconcile", body: { extra: 1 } },

      // 4. invoice_requests.ts
      { label: "POST /invoice-requests", method: "POST", path: "/invoice-requests", body: { projectId: seededProjectId, amount: 100, extra: 1 } },
      { label: "PUT /invoice-requests/:id", method: "PUT", path: "/invoice-requests/nonexistent", body: { description: "ok", extra: 1 } },
      { label: "POST /invoice-requests/:id/approve", method: "POST", path: "/invoice-requests/nonexistent/approve", body: { extra: 1 } },
      { label: "POST /invoice-requests/:id/reject", method: "POST", path: "/invoice-requests/nonexistent/reject", body: { reason: "No", extra: 1 } },

      // 5. procurement.ts
      { label: "POST /procurement/suppliers", method: "POST", path: "/procurement/suppliers", body: { name: "Sup", extra: 1 } },
      { label: "POST /procurement/pos", method: "POST", path: "/procurement/pos", body: { supplierName: "Sup", items: [{ description: "Bolt", quantity: 1, unitPrice: 10 }], extra: 1 } },
      { label: "PUT /procurement/pos/:id", method: "PUT", path: `/procurement/pos/${seededPoId}`, body: { status: "PENDING_APPROVAL", extra: 1 } },
      { label: "POST /procurement/pos/:id/grn", method: "POST", path: `/procurement/pos/${seededPoId}/grn`, body: { receivedQty: 1, extra: 1 } },
      { label: "POST /procurement/pos/:id/verify-3way-match", method: "POST", path: `/procurement/pos/${seededPoId}/verify-3way-match`, body: { extra: 1 } },
      { label: "POST /procurement/pos/:id/vendor-invoices/approve", method: "POST", path: `/procurement/pos/${seededPoId}/vendor-invoices/approve`, body: { invoiceNumber: "INV-1", extra: 1 } },
      { label: "POST /procurement/vendor-invoices/approve", method: "POST", path: "/procurement/vendor-invoices/approve", body: { poId: seededPoId, extra: 1 } },
      { label: "POST /procurement/vendor-bills/:id/approve-override", method: "POST", path: "/procurement/vendor-bills/nonexistent/approve-override", body: { reason: "x", extra: 1 } },
      { label: "POST /procurement/vendor-bills/:id/cancel", method: "POST", path: "/procurement/vendor-bills/nonexistent/cancel", body: { reason: "x", extra: 1 } },
    ];

    for (const c of cases) {
      const res = await apiReq(c.method, c.path, c.body);
      expectStrict400(res, c.label);
    }
  });

  it("rejects out-of-range numbers, invalid enums, and oversized strings with HTTP 400 + fieldErrors", async () => {
    const badCases: Array<{ label: string; method: "POST" | "PUT"; path: string; body: Record<string, unknown> }> = [
      { label: "client negative creditLimit", method: "POST", path: "/clients", body: { name: "BadClient", creditLimit: -500 } },
      { label: "client discount > 100", method: "POST", path: "/clients", body: { name: "BadClient", defaultDiscountPct: 150 } },
      { label: "client invalid type enum", method: "POST", path: "/clients", body: { name: "BadClient", type: "ALIEN_CORP" } },
      { label: "client name too long", method: "POST", path: "/clients", body: { name: "A".repeat(250) } },
      { label: "material negative unitCost", method: "POST", path: "/materials", body: { name: "Sand", unitCost: -10 } },
      { label: "material invalid taxCategoryCode", method: "POST", path: "/materials", body: { name: "Sand", taxCategoryCode: "INVALID" } },
      { label: "material zero issue qty", method: "POST", path: `/materials/${seededMaterialId}/issue`, body: { quantity: 0 } },
      { label: "inventory adjustment zero delta", method: "POST", path: "/inventory/adjustments", body: { materialId: seededMaterialId, quantityDelta: 0, reason: "Zero" } },
      { label: "inventory cycle-count empty items", method: "POST", path: "/inventory/cycle-counts", body: { warehouseId: seededWarehouseId, items: [] } },
      { label: "invoice request progress > 100", method: "POST", path: "/invoice-requests", body: { projectId: seededProjectId, progressPercent: 125 } },
      { label: "invoice request invalid requestType", method: "POST", path: "/invoice-requests", body: { projectId: seededProjectId, requestType: "RANDOM" } },
      { label: "PO empty items", method: "POST", path: "/procurement/pos", body: { supplierName: "Sup", items: [] } },
      { label: "PO negative unitPrice", method: "POST", path: "/procurement/pos", body: { supplierName: "Sup", items: [{ description: "Bolt", quantity: 2, unitPrice: -5 }] } },
      { label: "PO invalid deliveryMode", method: "POST", path: "/procurement/pos", body: { supplierName: "Sup", deliveryMode: "TELEPORT", items: [{ description: "Bolt", quantity: 2, unitPrice: 5 }] } },
      { label: "PO update invalid status enum", method: "PUT", path: `/procurement/pos/${seededPoId}`, body: { status: "NOT_A_STATUS" } },
      { label: "GRN negative receivedQty", method: "POST", path: `/procurement/pos/${seededPoId}/grn`, body: { receivedQty: -3 } },
      { label: "Vendor invoice root missing poId", method: "POST", path: "/procurement/vendor-invoices/approve", body: { invoiceNumber: "INV-1" } },
    ];

    for (const c of badCases) {
      const res = await apiReq(c.method, c.path, c.body);
      expectStrict400(res, c.label);
    }
  });

  it("accepts valid payloads cleanly across all 5 modules", async () => {
    // 1. Clients: create, update, contact, archive, restore
    const cRes = await apiReq("POST", "/clients", {
      name: "Group4 Valid Client",
      type: "LOCAL",
      creditLimit: 25000,
      defaultDiscountPct: 5,
    });
    expect([200, 201]).toContain(cRes.status);
    const createdClientId = cRes.json.id;
    expect(createdClientId).toBeTruthy();

    const cUpd = await apiReq("PUT", `/clients/${createdClientId}`, { city: "Jeddah" });
    expect(cUpd.status).toBe(200);

    const cContact = await apiReq("POST", `/clients/${createdClientId}/contacts`, {
      name: "Tariq Al-Qahtani",
      role: "Buyer",
    });
    expect([200, 201]).toContain(cContact.status);

    const cArch = await apiReq("PUT", `/clients/${createdClientId}/archive`, {});
    expect(cArch.status).toBe(200);
    const cRest = await apiReq("PUT", `/clients/${createdClientId}/restore`, {});
    expect(cRest.status).toBe(200);

    // 2. Materials: create & update
    const mRes = await apiReq("POST", "/materials", {
      name: "Group4 Copper Wire",
      unit: "M",
      unitCost: 15,
      sellingPrice: 22,
      taxCategoryCode: "S",
    });
    expect([200, 201]).toContain(mRes.status);
    const mUpd = await apiReq("PUT", `/materials/${mRes.json.id}`, { minStock: 10 });
    expect(mUpd.status).toBe(200);

    // 3. Inventory: create warehouse
    const wRes = await apiReq("POST", "/inventory/warehouses", {
      name: "Group4 Dammam Depot",
      location: "Dammam",
    });
    expect([200, 201]).toContain(wRes.status);

    // 4. Procurement: create supplier, create PO, update PO status, dry-run verify-3way-match
    const sRes = await apiReq("POST", "/procurement/suppliers", {
      name: "Group4 Valid Vendor",
      email: "vendor@group4.test",
    });
    expect([200, 201]).toContain(sRes.status);

    const poRes = await apiReq("POST", "/procurement/pos", {
      supplierName: "Group4 Valid Vendor",
      deliveryMode: "WAREHOUSE_STOCK",
      items: [{ description: "Group4 Copper Wire", quantity: 10, unitPrice: 15 }],
    });
    expect([200, 201]).toContain(poRes.status);

    const poUpd = await apiReq("PUT", `/procurement/pos/${poRes.json.id}`, {
      status: "PENDING_APPROVAL",
    });
    expect(poUpd.status).toBe(200);

    const matchRes = await apiReq("POST", `/procurement/pos/${poRes.json.id}/verify-3way-match`, {});
    expect(matchRes.status).toBe(200);
    expect(typeof matchRes.json?.passed).toBe("boolean");

    // 5. Invoice Requests: valid create on seeded project (may return 201 or domain 400/409, never schema failure)
    const irRes = await apiReq("POST", "/invoice-requests", {
      projectId: seededProjectId,
      requestType: "PROGRESS_BILLING",
      description: "Valid claim description",
      amount: 1000,
    });
    expect([200, 201, 400, 409]).toContain(irRes.status);
    if (irRes.status === 400) {
      expect(irRes.json?.fieldErrors).toBeUndefined();
    }
  });

  it("shared update schemas in server/utils.ts are strict and reject unknown keys", () => {
    const irBad = InvoiceRequestUpdateSchema.safeParse({ description: "ok", injected: true });
    expect(irBad.success).toBe(false);
    const poBad = PurchaseOrderUpdateSchema.safeParse({ status: "DRAFT", injected: true });
    expect(poBad.success).toBe(false);
  });

  it("hygiene: .gitignore ignores generated prisma-postgres client and package.json uses axios >= 1.23.0", () => {
    const gitignore = fs.readFileSync(path.resolve(process.cwd(), ".gitignore"), "utf8");
    expect(gitignore).toMatch(/server\/generated\/prisma-postgres/);

    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"));
    const axiosSpec = String(pkg.dependencies?.axios || "");
    const m = axiosSpec.match(/(\d+)\.(\d+)\.(\d+)/);
    expect(m, `axios spec ${axiosSpec} should be semver`).toBeTruthy();
    const major = Number(m![1]);
    const minor = Number(m![2]);
    expect(major > 1 || (major === 1 && minor >= 23)).toBe(true);
  });
});
