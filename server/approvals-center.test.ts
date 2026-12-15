import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "approvals-center-test-secret";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("approvals-center");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, logAudit, notificationsRouter } from "./utils";
import dashboardRouter from "./routes/dashboard";
import salesRouter from "./routes/sales";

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

async function postJson(path: string, roleKey: string, body: any = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${tokens[roleKey]}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

beforeAll(async () => {
  const users = await Promise.all([
    prisma.user.create({ data: { email: "director@ac.test", name: "Executive Director", role: "MD / Executive Director", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "admin@ac.test", name: "System Admin User", role: "Admin", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "finance@ac.test", name: "Finance Lead", role: "Finance Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "proc@ac.test", name: "Procurement Lead", role: "Procurement Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "sales@ac.test", name: "Sales Manager", role: "Sales Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "viewer@ac.test", name: "Read Only", role: "Viewer", passwordHash: "x", isActive: true } }),
  ]);

  tokens.director = makeToken(users[0]);
  tokens.admin = makeToken(users[1]);
  tokens.finance = makeToken(users[2]);
  tokens.procurement = makeToken(users[3]);
  tokens.sales = makeToken(users[4]);
  tokens.viewer = makeToken(users[5]);

  const client = await prisma.client.create({
    data: { code: "CL-AC-001", name: "Saudi Trading Co." },
  });
  const rfq = await prisma.rfq.create({
    data: { code: "RFQ-AC-001", clientId: client.id, title: "Admin-Only Bid Review", status: "Accepted" },
  });

  // 1. Proposal where Team Lead slot is ALREADY approved, so ONLY Admin / Executive Director slot remains pending
  const adminOnlyProposal = await prisma.proposal.create({
    data: {
      code: "PROP-AC-ADMIN-ONLY",
      title: "Executive Sign-Off Only Bid",
      clientId: client.id,
      rfqId: rfq.id,
      value: 500000,
      status: "PENDING_APPROVAL",
      approvals: {
        create: [
          { approvalRole: "Admin", approvalStatus: "Pending" },
          {
            approvalRole: "Team Lead",
            approvalStatus: "Approved",
            approvedBy: `${users[4].name} (${users[4].role} <${users[4].email}> [id:${users[4].id}])`,
            approvedAt: new Date(),
          },
        ],
      },
    },
  });
  ids.adminOnlyProposalId = adminOnlyProposal.id;

  // 2. Contract created by Sales Manager (Maker-Checker: Sales Manager blocked, Admin/Director can approve)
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
  await logAudit("CREATE", "Contract", contract.id, "Created contract draft", users[4]);

  // 3. Purchase Order awaiting Procurement / Finance / Admin / Director approval (backdated 36h -> breaches 24h SLA)
  const po = await prisma.purchaseOrder.create({
    data: {
      code: "PO-AC-001",
      supplierName: "Gulf Steel Factory",
      totalAmount: 48000,
      status: "PENDING_APPROVAL",
      createdAt: new Date(Date.now() - 36 * 3_600_000),
    },
  });
  ids.poId = po.id;

  // 4. Historical decided PO audit logs (4h turnaround) for Approvals Audit Trail report
  const historicalPoId = "00000000-0000-4000-8000-000000000099";
  await prisma.auditLog.create({
    data: {
      code: "AUD-AC-HIST-001",
      action: "CREATE",
      entity: "PurchaseOrder",
      entityId: historicalPoId,
      details: `Created PO-2026-000999 [User: Procurement Lead <proc@ac.test> (role:Procurement Manager)]`,
      createdAt: new Date(Date.now() - 10 * 3_600_000),
    },
  });
  await prisma.auditLog.create({
    data: {
      code: "AUD-AC-HIST-002",
      action: "UPDATE",
      entity: "PurchaseOrder",
      entityId: historicalPoId,
      details: `Updated Purchase Order PO-2026-000999 status to APPROVED [User: Finance Lead <finance@ac.test> [id:1111-2222] (role:Finance Manager)]`,
      createdAt: new Date(Date.now() - 6 * 3_600_000),
    },
  });

  const app = express();
  app.use(express.json());
  app.use("/api", authenticateToken);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/sales", salesRouter);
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

describe("Unified Approvals Center API (Responsible-Person Isolation)", () => {
  it("shows an Admin-only pending request ONLY in Admin / Executive approval centers, never in other roles", async () => {
    const adminRes = await getJson("/api/dashboard/approvals-center", "admin");
    const directorRes = await getJson("/api/dashboard/approvals-center", "director");
    const salesRes = await getJson("/api/dashboard/approvals-center", "sales");
    const financeRes = await getJson("/api/dashboard/approvals-center", "finance");
    const procRes = await getJson("/api/dashboard/approvals-center", "procurement");
    const viewerRes = await getJson("/api/dashboard/approvals-center", "viewer");

    // Admin & Executive Director see the Admin-only proposal
    expect(adminRes.data.actionRequired.some((x: any) => x.id === ids.adminOnlyProposalId)).toBe(true);
    expect(directorRes.data.actionRequired.some((x: any) => x.id === ids.adminOnlyProposalId)).toBe(true);

    // Other roles MUST NOT see the Admin-only proposal anywhere in their Approval Center
    for (const other of [salesRes, financeRes, procRes, viewerRes]) {
      expect(other.data.actionRequired.some((x: any) => x.id === ids.adminOnlyProposalId)).toBe(false);
      expect(other.data.awaitingOthers).toHaveLength(0);
    }
  });

  it("hides self-created contracts from the creator's approval center (Maker-Checker) while showing to independent approvers", async () => {
    const sales = await getJson("/api/dashboard/approvals-center", "sales");
    expect(sales.status).toBe(200);
    expect(sales.data.actionRequired.some((x: any) => x.id === ids.contractId)).toBe(false);
    expect(sales.data.awaitingOthers).toHaveLength(0);
    expect(sales.data.summary.totalPending).toBe(0);

    const dir = await getJson("/api/dashboard/approvals-center", "director");
    const conItem = dir.data.actionRequired.find((x: any) => x.id === ids.contractId);
    expect(conItem).toBeTruthy();
    expect(conItem.route).toBe(`/contracts/${ids.contractId}/approval`);
    expect(conItem.responsibleApprovers.some((u: any) => u.email === "sales@ac.test")).toBe(false);
  });

  it("strictly scopes each role's approval center and live count to only requests they can approve", async () => {
    // Finance Manager sees ONLY the PO (not Contract, not Admin-only Proposal)
    const fin = await getJson("/api/dashboard/approvals-center", "finance");
    expect(fin.status).toBe(200);
    expect(fin.data.actionRequired.map((x: any) => x.id)).toEqual([ids.poId]);
    expect(fin.data.awaitingOthers).toHaveLength(0);
    expect(fin.data.summary.totalPending).toBe(1);

    // Procurement Manager sees ONLY the PO
    const proc = await getJson("/api/dashboard/approvals-center", "procurement");
    expect(proc.data.actionRequired.map((x: any) => x.id)).toEqual([ids.poId]);
    const procCount = await getJson("/api/dashboard/approvals-count", "procurement");
    expect(procCount.data.actionRequiredCount).toBe(1);
    expect(procCount.data.totalPending).toBe(1);

    // Viewer sees NOTHING in Approval Center and 0 count
    const viewer = await getJson("/api/dashboard/approvals-center", "viewer");
    expect(viewer.status).toBe(200);
    expect(viewer.data.actionRequired).toHaveLength(0);
    expect(viewer.data.awaitingOthers).toHaveLength(0);
    expect(viewer.data.summary.actionRequiredCount).toBe(0);
    expect(viewer.data.summary.totalPending).toBe(0);

    const viewerCount = await getJson("/api/dashboard/approvals-count", "viewer");
    expect(viewerCount.data.actionRequiredCount).toBe(0);
    expect(viewerCount.data.totalPending).toBe(0);
  });

  it("computes real SLA overdue aging, turnaround metrics in /approvals-audit, and dispatches SLA escalations", async () => {
    // 1. Overdue SLA detection on 36h-old PO (24h SLA -> BREACHED by ~12h)
    const fin = await getJson("/api/dashboard/approvals-center", "finance");
    expect(fin.status).toBe(200);
    expect(fin.data.summary.overdueCount).toBe(1);
    const poItem = fin.data.actionRequired.find((x: any) => x.id === ids.poId);
    expect(poItem.slaStatus).toBe("BREACHED");
    expect(poItem.slaTargetHours).toBe(24);
    expect(poItem.overdueHours).toBeGreaterThanOrEqual(11.5);

    // 2. Audit trail computes ~4h turnaround and respects RBAC scoping
    const finAudit = await getJson("/api/dashboard/approvals-audit", "finance");
    expect(finAudit.status).toBe(200);
    expect(finAudit.data.summary.approvedCount).toBeGreaterThanOrEqual(1);
    expect(finAudit.data.summary.approvalRatePct).toBe(100);
    expect(finAudit.data.summary.avgTurnaroundHours).toBeCloseTo(4, 0);
    expect(finAudit.data.summary.slaBreachedPendingCount).toBe(1);
    const poDecision = finAudit.data.decisions.find((d: any) => d.code === "PO-2026-000999");
    expect(poDecision).toBeTruthy();
    expect(poDecision.decision).toBe("APPROVED");
    expect(poDecision.actorName).toBe("Finance Lead");
    expect(poDecision.actorRole).toBe("Finance Manager");
    expect(poDecision.details).not.toContain("[User:");
    expect(poDecision.details).not.toContain("(role:");
    expect(poDecision.turnaroundHours).toBeCloseTo(4, 0);

    // Viewer gets 0 audit decisions and 403 on escalation
    const viewerAudit = await getJson("/api/dashboard/approvals-audit", "viewer");
    expect(viewerAudit.status).toBe(200);
    expect(viewerAudit.data.decisions).toHaveLength(0);
    expect((await postJson("/api/dashboard/approvals-sla/escalate", "viewer")).status).toBe(403);

    // 3. Authorized escalation dispatches notifications and writes ESCALATE audit log
    const esc = await postJson("/api/dashboard/approvals-sla/escalate", "finance", { itemId: ids.poId });
    expect(esc.status).toBe(200);
    expect(esc.data.escalatedCount).toBe(1);
    expect(esc.data.escalatedCodes).toContain("PO-AC-001");

    const escAudit = await prisma.auditLog.findFirst({
      where: { entity: "PurchaseOrder", entityId: ids.poId, action: "ESCALATE" },
    });
    expect(escAudit).toBeTruthy();

    // 4. Proposal items expose updatedAt & pendingSlots for safe inline 1-click approval
    const adminCenter = await getJson("/api/dashboard/approvals-center", "admin");
    const adminProp = adminCenter.data.actionRequired.find((x: any) => x.id === ids.adminOnlyProposalId);
    expect(adminProp.updatedAt).toBeTruthy();
    expect(adminProp.pendingSlots).toEqual(["Admin"]);
  });

  it("supports scoped /api/notifications/read-all and Sales Order + Delivery Note PDF exports", async () => {
    // Seed unread notifications for Finance Manager and Procurement Manager
    await prisma.notification.createMany({
      data: [
        { code: "NTF-AC-001", role: "Finance Manager", title: "Finance Alert", message: "Review PO", isRead: false },
        { code: "NTF-AC-002", role: "Procurement Manager", title: "Procurement Alert", message: "Review SMR", isRead: false },
      ],
    });

    const readAll = await postJson("/api/notifications/read-all", "finance", {});
    expect(readAll.status).toBe(200);
    expect(readAll.data.updatedCount).toBeGreaterThanOrEqual(1);

    // Finance Manager notifications are all read, Procurement Manager's remain unread
    const finNotifs = await getJson("/api/notifications", "finance");
    expect(finNotifs.data.every((n: any) => n.isRead === true)).toBe(true);
    const procNotifs = await getJson("/api/notifications", "procurement");
    expect(procNotifs.data.some((n: any) => n.isRead === false)).toBe(true);

    // Sales Order & Delivery Note PDF export verification
    const client = await prisma.client.findFirstOrThrow();
    const warehouse = await prisma.warehouse.create({
      data: { code: "WH-PDF-01", name: "Yanbu Central", isDefault: true, isActive: true },
    });
    const so = await prisma.salesOrder.create({
      data: {
        code: "SO-PDF-001",
        clientId: client.id,
        warehouseId: warehouse.id,
        status: "CONFIRMED",
        subtotal: 10000,
        vatTotal: 1500,
        grossTotal: 11500,
        items: {
          create: [{
            description: "Galvanized Steel Pipes",
            quantity: 10,
            unitPrice: 1000,
            lineTotal: 10000,
            vatAmount: 1500,
            grossAmount: 11500,
          }],
        },
      },
    });
    const dn = await prisma.deliveryNote.create({
      data: {
        code: "DN-PDF-001",
        salesOrderId: so.id,
        clientId: client.id,
        warehouseId: warehouse.id,
        status: "DELIVERED",
        items: {
          create: [{ description: "Galvanized Steel Pipes", quantity: 10 }],
        },
      },
    });

    const soPdfRes = await fetch(`${baseUrl}/api/sales/orders/${so.id}/pdf`, {
      headers: { Authorization: `Bearer ${tokens.sales}` },
    });
    expect(soPdfRes.status).toBe(200);
    expect(soPdfRes.headers.get("content-type")).toContain("application/pdf");
    const soBuf = Buffer.from(await soPdfRes.arrayBuffer());
    expect(soBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const dnPdfRes = await fetch(`${baseUrl}/api/sales/delivery-notes/${dn.id}/pdf`, {
      headers: { Authorization: `Bearer ${tokens.sales}` },
    });
    expect(dnPdfRes.status).toBe(200);
    expect(dnPdfRes.headers.get("content-type")).toContain("application/pdf");
    const dnBuf = Buffer.from(await dnPdfRes.arrayBuffer());
    expect(dnBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  }, 60000);

  it("enforces high-value PO (>50k SAR) Maker-Checker SOD and surfaces Variation Orders, Subcontract IPCs, Project Control Gates & Final Settlements", async () => {
    const hvPo = await prisma.purchaseOrder.create({
      data: {
        code: "PO-HV-55000",
        supplierName: "Heavy Crane Corp",
        totalAmount: 55000,
        status: "PENDING_APPROVAL",
      },
    });
    await logAudit(
      "CREATE",
      "PurchaseOrder",
      hvPo.id,
      `Issued Purchase Order ${hvPo.code} for Heavy Crane Corp`,
      { name: "Procurement Lead", email: "proc@ac.test", role: "Procurement Manager" }
    );

    const procHvCenter = await getJson("/api/dashboard/approvals-center", "procurement");
    expect(procHvCenter.status).toBe(200);
    expect(procHvCenter.data.actionRequired.some((x: any) => x.id === hvPo.id)).toBe(false);

    const finHvCenter = await getJson("/api/dashboard/approvals-center", "finance");
    expect(finHvCenter.data.actionRequired.some((x: any) => x.id === hvPo.id)).toBe(true);

    const project = await prisma.project.create({
      data: { code: "PRJ-AC-EXP", title: "Substation Expansion", status: "ACTIVE" },
    });
    const vendor = await prisma.client.create({
      data: { code: "VND-AC-EXP", name: "Subcontract MEP LLC", type: "SUBCONTRACTOR" },
    });
    const subcontract = await prisma.subcontract.create({
      data: { code: "SUB-AC-EXP", projectId: project.id, vendorId: vendor.id, title: "MEP Package", contractValue: 200000, status: "ACTIVE" },
    });
    const amd = await prisma.projectAmendment.create({
      data: { code: "AMD-AC-01", projectId: project.id, type: "VARIATION_ORDER", description: "Extra civil foundation", valueChange: 35000, status: "PENDING" },
    });
    const ipc = await prisma.subcontractIpc.create({
      data: { code: "SIPC-AC-01", subcontractId: subcontract.id, projectId: project.id, periodLabel: "2026-12", cumulativeWorkVal: 50000, previousWorkVal: 0, currentWorkVal: 50000, retentionDeducted: 5000, advanceDeducted: 0, backchargesDeducted: 0, netPayable: 45000, vatAmount: 6750, grossPayable: 51750, status: "PENDING" },
    });
    const ctrl = await prisma.projectControlRecord.create({
      data: { projectId: project.id, kind: "BASELINE", title: "Baseline Rev 1", reference: "BL-AC-01", amount: 150000, createdById: "other-pm-id", ownerId: "other-pm-id", status: "SUBMITTED", payload: "{}" },
    });
    const worker = await prisma.worker.create({
      data: { code: "WRK-AC-EOSB", first_name: "Tariq", last_name: "Nasser", full_name: "Tariq Nasser", trade: "Rigger", iqama_number: "2499999991", nationality: "SA", hireDate: new Date("2024-01-01"), base_salary: 5000, housing_allowance: 1000, transportation_allowance: 500, other_allowances: 0, overtime_rate: 30 },
    });
    const eosb = await prisma.finalSettlement.create({
      data: { code: "EOSB-AC-01", workerId: worker.id, terminationType: "RESIGNATION", lastWorkingDate: new Date("2026-12-15"), yearsOfService: 2, monthlyWageBase: 6500, eosbAward: 4333, netSettlement: 4333, status: "DRAFT", preparedByUserId: "hr-creator-id" },
    });

    const finExpanded = await getJson("/api/dashboard/approvals-center", "finance");
    const finIds = finExpanded.data.actionRequired.map((x: any) => x.id);
    expect(finIds).toEqual(expect.arrayContaining([amd.id, ipc.id, eosb.id]));

    const adminExpanded = await getJson("/api/dashboard/approvals-center", "admin");
    const adminIds = adminExpanded.data.actionRequired.map((x: any) => x.id);
    expect(adminIds).toEqual(expect.arrayContaining([amd.id, ipc.id, ctrl.id, eosb.id]));
  }, 60000);
});
