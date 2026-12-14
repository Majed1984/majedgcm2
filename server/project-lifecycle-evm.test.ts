import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "./db";
import projectsRouter from "./routes/projects";
import { projectControlsRouter } from "./routes/project-controls";
import { authenticateToken, JWT_SECRET } from "./utils";
import { computeProjectCostControlLedger } from "./modules/projects/project-cost-control.service";

let server: any;
let baseUrl = "";
const tokens: Record<string, string> = {};
const userIds: Record<string, string> = {};
const suffix = Date.now().toString().slice(-6);

beforeAll(async () => {
  for (const role of ["Admin", "Project Manager", "Supervisor", "Finance Manager"]) {
    const email = `${role.replace(/\W+/g, "").toLowerCase()}-lc-${suffix}@test.invalid`;
    const u = await prisma.user.create({
      data: {
        email,
        name: `${role} Lifecycle`,
        role,
        passwordHash: "not-a-login-password",
        isActive: true,
      },
    });
    userIds[role] = u.id;
    tokens[role] = `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role }, JWT_SECRET)}`;
  }

  const app = express();
  app.use(express.json());
  app.use(authenticateToken);
  app.use("/projects", projectsRouter);
  app.use("/projects", projectControlsRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as any).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

async function api(role: string, path: string, method = "GET", body?: any, idempKey?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: tokens[role],
      ...(idempKey ? { "Idempotency-Key": idempKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

describe("Unified Project Lifecycle, Charter & PMI EVM Engine", () => {
  let projectId = "";

  it("computes 7-gate lifecycle readiness, allows CHARTER & STAKEHOLDER records, and tracks gate transitions", async () => {
    const client = await prisma.client.create({
      data: { code: `CLI-LC-${suffix}`, name: "Lifecycle Test Client" },
    });

    const created = await api("Project Manager", "/projects", "POST", {
      title: "Unified Lifecycle Plant Expansion",
      clientId: client.id,
      projectManagerId: userIds["Project Manager"],
      billingModel: "LUMP_SUM_IPC",
      contractValue: 200000,
      estimatedCost: 120000,
      startDate: "2026-01-01",
      targetEndDate: "2026-12-31",
    });
    expect(created.status).toBe(201);
    projectId = created.data.id;

    // Gate 1 starts on INITIATION until charter/stakeholders are recorded
    const lc1 = await api("Project Manager", `/projects/${projectId}/lifecycle`);
    expect(lc1.status).toBe(200);
    expect(lc1.data.lifecycle.totalGates).toBe(7);
    expect(lc1.data.lifecycle.currentStage).toBe("INITIATION");

    // Record CHARTER & STAKEHOLDER
    const charter = await api(
      "Project Manager",
      `/projects/${projectId}/controls`,
      "POST",
      {
        kind: "CHARTER",
        title: "Plant Expansion Charter",
        description: "Build substation and utilities within SAR 120k cost baseline.",
        reference: "CHARTER-01",
      },
      `charter-${suffix}`
    );
    expect(charter.status).toBe(201);

    const stakeholder = await api(
      "Project Manager",
      `/projects/${projectId}/controls`,
      "POST",
      {
        kind: "STAKEHOLDER",
        title: "Client Engineering Sponsor",
        description: "Primary authority for monthly IPC & technical submittals.",
        reference: "HIGH_INFLUENCE",
      },
      `stakeholder-${suffix}`
    );
    expect(stakeholder.status).toBe(201);

    // Gate 1 passes -> currentStage advances to PLANNING_BASELINE
    const lc2 = await api("Project Manager", `/projects/${projectId}/lifecycle`);
    expect(lc2.data.lifecycle.currentStage).toBe("PLANNING_BASELINE");
    expect(lc2.data.lifecycle.completedGates).toBeGreaterThanOrEqual(1);
  });

  it("computes complete PMI EVM indicators (PV, EV, AC, SV, CV, SPI, CPI, EAC, ETC, VAC, TCPI) and masks financial fields for Supervisor", async () => {
    const m = await prisma.milestone.create({
      data: {
        code: `MS-LC-${suffix}`,
        name: "Civil Foundation",
        projectId,
        weight: 100,
        progress: 50,
        approvedProgress: 50,
      },
    });
    const s = await prisma.stage.create({
      data: {
        code: `STG-LC-${suffix}`,
        name: "Excavation",
        milestoneId: m.id,
        weight: 100,
        progress: 50,
        approvedProgress: 50,
        estMaterials: 120000,
      },
    });
    await prisma.projectCost.create({
      data: {
        code: `PC-LC-${suffix}`,
        projectId,
        stageId: s.id,
        category: "MATERIALS",
        description: "Concrete supply",
        actualCost: 75000,
        sourceModule: "MANUAL",
        sourceKey: `COST-LC-${suffix}`,
      },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { progress: 50, actualCost: 75000 },
    });

    const ledger = await computeProjectCostControlLedger(prisma, projectId);
    expect(ledger).not.toBeNull();
    expect(ledger!.evm.bac).toBe(120000);
    expect(ledger!.evm.ev).toBe(60000);
    expect(ledger!.evm.ac).toBe(75000);
    expect(ledger!.evm.cv).toBe(-15000);
    expect(ledger!.evm.cpi).toBe(0.8);
    expect(ledger!.evm.costHealth).toBe("AT_RISK");
    expect(ledger!.evm.etc).toBeGreaterThan(0);

    // Full view for Admin / PM
    const adminAn = await api("Admin", `/projects/${projectId}/analytics`);
    expect(adminAn.status).toBe(200);
    expect(adminAn.data.evm.cv).toBe(-15000);
    expect(adminAn.data.evm.etc).toBe(adminAn.data.evm.eac - 75000);
    expect(adminAn.data.progress.costHealth).toBe("AT_RISK");

    // Masked view for Supervisor (grant Supervisor membership first so project is in scope)
    await prisma.projectMembership.create({
      data: {
        userId: userIds["Supervisor"],
        projectId,
        assignedBy: userIds["Admin"],
      },
    });
    const supAn = await api("Supervisor", `/projects/${projectId}/analytics`);
    expect(supAn.status).toBe(200);
    expect(supAn.data.evm.cv).toBe("Restricted");
    expect(supAn.data.evm.ev).toBe("Restricted");
    expect(supAn.data.progress.costHealth).toBe("Restricted");
    expect(typeof supAn.data.progress.spi).toBe("number");
    expect(supAn.data.progress.scheduleHealth).toBeDefined();
  });

  it("allows LESSONS_LEARNED on completed projects before archive and exposes portfolio lifecycleBreakdown", async () => {
    await prisma.project.update({
      where: { id: projectId },
      data: { status: "COMPLETED" },
    });

    const lesson = await api(
      "Project Manager",
      `/projects/${projectId}/controls`,
      "POST",
      {
        kind: "LESSONS_LEARNED",
        title: "Early rebar procurement buffer",
        description: "Lock steel supplier pricing at Gate 2 baseline to avoid cost variance.",
        reference: "LL-01",
      },
      `lesson-${suffix}`
    );
    expect(lesson.status).toBe(201);

    const stats = await api("Admin", "/projects/dashboard/stats");
    expect(stats.status).toBe(200);
    expect(stats.data.lifecycleBreakdown).toBeDefined();
    expect(typeof stats.data.budgetUtilizationPct).toBe("number");
    expect(typeof stats.data.grossMarginPct).toBe("number");
  });
});
