import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("tenth-review-group2-retention-override");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import projectsRouter from "./routes/projects";
import invoiceRequestsRouter from "./routes/invoice_requests";
import { AccountingAutomationService } from "./services/accounting-automation.service";

let server: any;
let baseUrl: string;

let adminUser: any;
let pmUser: any;
let fm1User: any;
let fm2User: any;

let adminToken: string;
let pmToken: string;
let fm1Token: string;
let fm2Token: string;

let client: any;

async function api(
  path: string,
  token: string,
  options: { method?: string; body?: any; headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "POST",
    headers: {
      Authorization: token,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function createAssignedProject(code: string, contractValue = 500000) {
  const contract = await prisma.contract.create({
    data: {
      code: `CON-${code}`,
      title: `Contract ${code}`,
      clientId: client.id,
      value: contractValue,
      status: "ACTIVE",
    },
  });
  const project = await prisma.project.create({
    data: {
      code,
      title: `Project ${code}`,
      clientId: client.id,
      contractId: contract.id,
      contractValue,
      status: "ACTIVE",
    },
  });
  await prisma.projectMembership.create({
    data: {
      projectId: project.id,
      userId: pmUser.id,
      assignedBy: adminUser.id,
    },
  });
  return project;
}

async function createClaimableMeasurement(projectId: string, codeSuffix: string) {
  const boq = await prisma.boqItem.create({
    data: {
      code: `BOQ-${codeSuffix}`,
      projectId,
      section: "Civil",
      itemNo: `1.${codeSuffix}`,
      description: "Concrete foundation",
      unit: "m3",
      contractQty: 1000,
      unitRate: 100,
      contractAmount: 100000,
      costCode: "MATERIALS",
    },
  });
  const activity = await prisma.projectActivity.create({
    data: {
      projectId,
      sourceActivityId: `ACT-${codeSuffix}`,
      code: `ACT-${codeSuffix}`,
      name: `Concrete activity ${codeSuffix}`,
    },
  });
  const entry = await prisma.progressMeasurementEntry.create({
    data: {
      code: `MEAS-${codeSuffix}`,
      projectId,
      activityId: activity.id,
      boqItemId: boq.id,
      entryDate: "2026-06-01",
      unit: "m3",
      reportedQty: 500,
      approvedQty: 500,
      status: "APPROVED",
      eligibleForClaim: true,
      isAdjustment: false,
      submittedById: adminUser.id,
      submittedByName: adminUser.name,
      approvedById: adminUser.id,
      approvedByName: adminUser.name,
    },
  });
  return { boq, entry };
}

beforeAll(async () => {
  await AccountingAutomationService.ensureChartOfAccounts(prisma);

  adminUser = await prisma.user.create({
    data: { email: "g2-admin@test.invalid", name: "G2 Admin", role: "Admin", passwordHash: "x", isActive: true },
  });
  pmUser = await prisma.user.create({
    data: { email: "g2-pm@test.invalid", name: "G2 Project Manager", role: "Project Manager", passwordHash: "x", isActive: true },
  });
  fm1User = await prisma.user.create({
    data: { email: "g2-fm1@test.invalid", name: "G2 Finance Manager 1", role: "Finance Manager", passwordHash: "x", isActive: true },
  });
  fm2User = await prisma.user.create({
    data: { email: "g2-fm2@test.invalid", name: "G2 Finance Manager 2", role: "Finance Manager", passwordHash: "x", isActive: true },
  });

  adminToken = "Bearer " + jwt.sign({ id: adminUser.id, role: adminUser.role, email: adminUser.email, name: adminUser.name }, JWT_SECRET);
  pmToken = "Bearer " + jwt.sign({ id: pmUser.id, role: pmUser.role, email: pmUser.email, name: pmUser.name }, JWT_SECRET);
  fm1Token = "Bearer " + jwt.sign({ id: fm1User.id, role: fm1User.role, email: fm1User.email, name: fm1User.name }, JWT_SECRET);
  fm2Token = "Bearer " + jwt.sign({ id: fm2User.id, role: fm2User.role, email: fm2User.email, name: fm2User.name }, JWT_SECRET);

  client = await prisma.client.create({
    data: { code: "G2-CLI", name: "Group 2 Client" },
  });

  const app = express();
  app.use(express.json());
  app.use(authenticateToken);
  app.use("/projects", projectsRouter);
  app.use("/invoice-requests", invoiceRequestsRouter);

  server = await new Promise<any>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await prisma.$disconnect();
  fixture.cleanup();
});

describe("Tenth Review Group 2 — Retention override governance across all claim paths", () => {
  it("blocks unauthorized retention override on measurement queue claims and audits authorized overrides", async () => {
    const project = await createAssignedProject("G2-QUEUE-1");
    const { entry } = await createClaimableMeasurement(project.id, "Q1");

    // Project Manager (projects:edit only) CANNOT override retentionRate to 0% on measurement queue
    const pmBlocked = await api(`/projects/${project.id}/claims-queue/reserve`, pmToken, {
      body: {
        allocations: [{ measurementEntryId: entry.id, claimQty: 50 }],
        retentionRate: 0,
      },
    });
    expect(pmBlocked.status).toBe(403);
    expect(pmBlocked.data.code).toBe("RETENTION_OVERRIDE_FORBIDDEN");

    // Project Manager CAN submit at default rate (10%) without override
    const pmDefault = await api(`/projects/${project.id}/claims-queue/reserve`, pmToken, {
      body: {
        allocations: [{ measurementEntryId: entry.id, claimQty: 50 }],
      },
    });
    expect(pmDefault.status).toBe(201);
    expect(pmDefault.data.claim.retentionRate).toBe(10);
    expect(pmDefault.data.claim.retentionDefaultRate).toBe(10);
    expect(pmDefault.data.claim.retentionOverriddenById).toBeNull();

    // Blank whitespace override reason rejected with 400
    const badReason = await api(`/projects/${project.id}/claims-queue/reserve`, fm1Token, {
      body: {
        allocations: [{ measurementEntryId: entry.id, claimQty: 50 }],
        retentionRate: 0,
        retentionOverrideReason: "    ",
      },
    });
    expect(badReason.status).toBe(400);
    expect(badReason.data.code).toBe("INVALID_RETENTION_OVERRIDE_REASON");

    // Finance Manager (HAS finance:approve) CAN override retentionRate with reason; persisted & audited
    const fmOverride = await api(`/projects/${project.id}/claims-queue/reserve`, fm1Token, {
      body: {
        allocations: [{ measurementEntryId: entry.id, claimQty: 100 }],
        retentionRate: 2.5,
        retentionOverrideReason: "Client addendum #4 reduced retention to 2.5% for foundation phase",
      },
    });
    expect(fmOverride.status).toBe(201);
    expect(fmOverride.data.claim.retentionRate).toBe(2.5);
    expect(fmOverride.data.claim.retentionDefaultRate).toBe(10);
    expect(fmOverride.data.claim.retentionOverriddenById).toBe(fm1User.id);
    expect(fmOverride.data.claim.retentionOverrideReason).toBe(
      "Client addendum #4 reduced retention to 2.5% for foundation phase"
    );
    expect(fmOverride.data.claim.retentionDeducted).toBe(250); // 2.5% of 10,000

    const overrideAudit = await prisma.auditLog.findFirst({
      where: {
        entity: "InvoiceRequest",
        entityId: fmOverride.data.claim.id,
        action: "RETENTION_OVERRIDE",
      },
    });
    expect(overrideAudit).toBeTruthy();
    expect(overrideAudit?.details).toContain("10%");
    expect(overrideAudit?.details).toContain("2.5%");
    expect(overrideAudit?.details).toContain("Client addendum #4");
  });

  it("gates closeout checklist retentionPct changes and propagates configured project default across IPC, BOQ IPC, and queue claims", async () => {
    const projectIpc = await createAssignedProject("G2-DEF-IPC");
    const projectBoq = await createAssignedProject("G2-DEF-BOQ");

    // Project Manager CANNOT change retentionPct on closeout checklist
    const pmSetPct = await api(`/projects/${projectIpc.id}/closeout-checklist`, pmToken, {
      method: "PUT",
      body: { retentionPct: 0 },
    });
    expect(pmSetPct.status).toBe(403);
    expect(pmSetPct.data.code).toBe("RETENTION_OVERRIDE_FORBIDDEN");

    // Finance Manager (HAS finance:approve) configures 5% project default retention
    expect(
      (
        await api(`/projects/${projectIpc.id}/closeout-checklist`, fm1Token, {
          method: "PUT",
          body: { retentionPct: 5 },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await api(`/projects/${projectBoq.id}/closeout-checklist`, fm1Token, {
          method: "PUT",
          body: { retentionPct: 5 },
        })
      ).status
    ).toBe(200);

    // GET /projects/:id exposes defaultRetentionRate = 5
    const projDetails = await api(`/projects/${projectIpc.id}`, fm1Token, { method: "GET" });
    expect(projDetails.status).toBe(200);
    expect(projDetails.data.defaultRetentionRate).toBe(5);

    // On IPC route: PM omitting retentionRate gets project default (5%), NOT hardcoded 10%
    const pmIpc = await api(`/projects/${projectIpc.id}/ipc`, pmToken, {
      headers: { "Idempotency-Key": "g2-def-ipc-001" },
      body: { cumulativeWorkVal: 100000 },
    });
    expect(pmIpc.status).toBe(201);
    const savedIpc = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: pmIpc.data.id } });
    expect(savedIpc.retentionRate).toBe(5);
    expect(savedIpc.retentionDefaultRate).toBe(5);
    expect(savedIpc.retentionDeducted).toBe(5000);
    expect(savedIpc.netPayable).toBe(95000);

    // Approve first IPC so a second IPC can be tested
    expect((await api(`/invoice-requests/${savedIpc.id}/approve`, fm2Token, { body: {} })).status).toBe(200);

    // PM trying to submit 10% (deviating from project's 5% default) is rejected with 403
    const pmDeviate = await api(`/projects/${projectIpc.id}/ipc`, pmToken, {
      headers: { "Idempotency-Key": "g2-def-ipc-002" },
      body: { cumulativeWorkVal: 150000, retentionRate: 10 },
    });
    expect(pmDeviate.status).toBe(403);
    expect(pmDeviate.data.code).toBe("RETENTION_OVERRIDE_FORBIDDEN");

    // On BOQ generate-ipc route: PM omitting retentionRate also gets project default (5%), NOT hardcoded 10%
    await prisma.boqItem.create({
      data: {
        code: "BOQ-G2-DEF",
        projectId: projectBoq.id,
        section: "MEP",
        itemNo: "2.1",
        description: "Chiller installation",
        unit: "LS",
        contractQty: 10,
        certifiedQty: 4,
        unitRate: 10000,
        contractAmount: 100000,
        costCode: "MATERIALS",
      },
    });
    const pmBoqIpc = await api(`/projects/${projectBoq.id}/boq/generate-ipc`, pmToken, {
      headers: { "Idempotency-Key": "g2-def-boq-001" },
      body: {},
    });
    expect(pmBoqIpc.status).toBe(201);
    const savedBoqIpc = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: pmBoqIpc.data.claim.id } });
    expect(savedBoqIpc.retentionRate).toBe(5);
    expect(savedBoqIpc.retentionDefaultRate).toBe(5);
    expect(savedBoqIpc.retentionDeducted).toBe(2000); // 5% of 40,000
    expect(savedBoqIpc.netPayable).toBe(38000);
  });

  it("enforces two-person approval and records retentionOverrideApprovedById across invoice-requests and project billing approval routes", async () => {
    const project1 = await createAssignedProject("G2-APR-1");
    const project2 = await createAssignedProject("G2-APR-2");
    const project3 = await createAssignedProject("G2-APR-3");

    // Claim 1: Finance Manager 1 overrides retention to 0% -> approved via POST /invoice-requests/:id/approve by FM2
    const c1 = await api(`/projects/${project1.id}/ipc`, fm1Token, {
      headers: { "Idempotency-Key": "g2-apr-claim-1" },
      body: {
        cumulativeWorkVal: 50000,
        retentionRate: 0,
        retentionOverrideReason: "Retention waived under performance bond #PB-101",
      },
    });
    expect(c1.status).toBe(201);

    // Self-approval by FM1 (who HAS finance:approve) MUST be rejected with 403
    const selfPost = await api(`/invoice-requests/${c1.data.id}/approve`, fm1Token, { body: {} });
    expect(selfPost.status).toBe(403);
    const selfPut = await api(`/invoice-requests/${c1.data.id}`, fm1Token, {
      method: "PUT",
      body: { status: "APPROVED" },
    });
    expect(selfPut.status).toBe(403);

    // Second approver FM2 approves via POST /invoice-requests/:id/approve
    const approved1 = await api(`/invoice-requests/${c1.data.id}/approve`, fm2Token, { body: {} });
    expect(approved1.status).toBe(200);
    const reloaded1 = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: c1.data.id } });
    expect(reloaded1.retentionOverrideApprovedById).toBe(fm2User.id);
    const audit1 = await prisma.auditLog.findFirst({
      where: { entity: "InvoiceRequest", entityId: c1.data.id, action: "approve" },
    });
    expect(audit1?.details).toContain("Approved retention override: default 10% -> 0%");

    // Claim 2: approved via PUT /invoice-requests/:id by FM2
    const c2 = await api(`/projects/${project2.id}/ipc`, fm1Token, {
      headers: { "Idempotency-Key": "g2-apr-claim-2" },
      body: {
        cumulativeWorkVal: 40000,
        retentionRate: 3,
        retentionOverrideReason: "Special mobilization milestone terms",
      },
    });
    expect(c2.status).toBe(201);
    const approved2 = await api(`/invoice-requests/${c2.data.id}`, fm2Token, {
      method: "PUT",
      body: { status: "APPROVED" },
    });
    expect(approved2.status).toBe(200);
    const reloaded2 = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: c2.data.id } });
    expect(reloaded2.retentionOverrideApprovedById).toBe(fm2User.id);

    // Claim 3: approved via POST /projects/:id/billing/:reqId/approve by FM2
    const c3 = await api(`/projects/${project3.id}/ipc`, fm1Token, {
      headers: { "Idempotency-Key": "g2-apr-claim-3" },
      body: {
        cumulativeWorkVal: 30000,
        retentionRate: 0,
        retentionOverrideReason: "Bank guarantee substitute filed with Treasury",
      },
    });
    expect(c3.status).toBe(201);
    const approved3 = await api(`/projects/${project3.id}/billing/${c3.data.id}/approve`, fm2Token, { body: {} });
    expect(approved3.status).toBe(200);
    const reloaded3 = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: c3.data.id } });
    expect(reloaded3.retentionOverrideApprovedById).toBe(fm2User.id);
  });
});
