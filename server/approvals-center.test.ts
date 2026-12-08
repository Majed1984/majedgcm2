import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "approvals-center-test-secret";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("approvals-center");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, logAudit } from "./utils";
import dashboardRouter from "./routes/dashboard";

let server: any;
let baseUrl = "";
let tokens: Record<string, string> = {};
let ids: Record<string, string> = {};

function makeToken(user: { id: string; email: string; name: string; role: string }) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    process.env.JWT_SECRET!,
    { expiresIn: "1h" }
  );
}

async function getJson(path: string, roleKey: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${tokens[roleKey]}` },
  });
  return { status: res.status, data: await res.json() };
}

beforeAll(async () => {
  const users = await Promise.all([
    prisma.user.create({ data: { email: "director@ac.test", name: "Executive Director", role: "MD / Executive Director", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "finance@ac.test", name: "Finance Lead", role: "Finance Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "proc@ac.test", name: "Procurement Lead", role: "Procurement Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "sales@ac.test", name: "Sales Manager", role: "Sales Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "viewer@ac.test", name: "Read Only", role: "Viewer", passwordHash: "x", isActive: true } }),
  ]);

  tokens.director = makeToken(users[0]);
  tokens.finance = makeToken(users[1]);
  tokens.procurement = makeToken(users[2]);
  tokens.sales = makeToken(users[3]);
  tokens.viewer = makeToken(users[4]);

  const client = await prisma.client.create({
    data: { code: "CL-AC-001", name: "Saudi Trading Co." },
  });

  // 1. Contract created by Sales Manager (Maker-Checker: Sales Manager blocked, Director can approve)
  const contract = await prisma.contract.create({
    data: {
      code: "CON-AC-001",
      title: "Industrial Supply Framework",
      clientId: client.id,
      status: "PENDING_APPROVAL",
      value: 250000,
    },
  });
  ids.contractId = contract.id;
  await logAudit("CREATE", "Contract", contract.id, "Created contract draft", users[3]);

  // 2. Purchase Order awaiting Procurement / Finance / Director approval
  const po = await prisma.purchaseOrder.create({
    data: {
      code: "PO-AC-001",
      supplierName: "Gulf Steel Factory",
      totalAmount: 48000,
      status: "PENDING_APPROVAL",
    },
  });
  ids.poId = po.id;

  const app = express();
  app.use(express.json());
  app.use("/api", authenticateToken);
  app.use("/api/dashboard", dashboardRouter);
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}, 60000);

afterAll(async () => {
  if (server) await new Promise<void>((r) => server.close(() => r()));
  await prisma.$disconnect();
  fixture.cleanup();
});

describe("Unified Approvals Center API", () => {
  it("directs each approval to independent responsible roles and exposes requiredRoles + responsibleApprovers", async () => {
    const dir = await getJson("/api/dashboard/approvals-center", "director");
    expect(dir.status).toBe(200);
    expect(dir.data.summary.actionRequiredCount).toBe(2);

    const conItem = dir.data.actionRequired.find((x: any) => x.id === ids.contractId);
    expect(conItem).toBeTruthy();
    expect(conItem.route).toBe(`/contracts/${ids.contractId}/approval`);
    expect(conItem.requiredRoles).toContain("MD / Executive Director");
    expect(conItem.responsibleApprovers.some((u: any) => u.email === "director@ac.test")).toBe(true);
    // Maker-Checker excludes creator (Sales Manager) from responsibleApprovers
    expect(conItem.responsibleApprovers.some((u: any) => u.email === "sales@ac.test")).toBe(false);

    const poItem = dir.data.actionRequired.find((x: any) => x.id === ids.poId);
    expect(poItem).toBeTruthy();
    expect(poItem.route).toBe(`/procurement/pos/${ids.poId}/approval`);
    expect(poItem.requiredRoles).toContain("Procurement Manager");
    expect(poItem.requiredRoles).toContain("Finance Manager");
  });

  it("moves self-created contracts into awaitingOthers with Maker-Checker blocker for creator", async () => {
    const sales = await getJson("/api/dashboard/approvals-center", "sales");
    expect(sales.status).toBe(200);
    expect(sales.data.actionRequired.some((x: any) => x.id === ids.contractId)).toBe(false);

    const waitingCon = sales.data.awaitingOthers.find((x: any) => x.id === ids.contractId);
    expect(waitingCon).toBeTruthy();
    expect(waitingCon.canApprove).toBe(false);
    expect(waitingCon.approvalBlocker).toContain("Maker-Checker");
    expect(waitingCon.responsibleApprovers.some((u: any) => u.email === "director@ac.test")).toBe(true);
  });

  it("enforces role scoping and RBAC amount masking for Viewer and Finance Manager", async () => {
    const fin = await getJson("/api/dashboard/approvals-center", "finance");
    expect(fin.status).toBe(200);
    // Finance Manager can approve PO, cannot approve Contract (view-only)
    expect(fin.data.actionRequired.some((x: any) => x.id === ids.poId)).toBe(true);
    expect(fin.data.actionRequired.some((x: any) => x.id === ids.contractId)).toBe(false);
    expect(fin.data.awaitingOthers.some((x: any) => x.id === ids.contractId)).toBe(true);

    const viewer = await getJson("/api/dashboard/approvals-center", "viewer");
    expect(viewer.status).toBe(200);
    expect(viewer.data.summary.actionRequiredCount).toBe(0);
    expect(viewer.data.actionRequired).toHaveLength(0);
    const viewerCon = viewer.data.awaitingOthers.find((x: any) => x.id === ids.contractId);
    expect(viewerCon).toBeTruthy();
    expect(viewerCon.amount).toBe("Restricted");

    const countRes = await getJson("/api/dashboard/approvals-count", "procurement");
    expect(countRes.status).toBe(200);
    expect(countRes.data.actionRequiredCount).toBe(1);
  });
});
