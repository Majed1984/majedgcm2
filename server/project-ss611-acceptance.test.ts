// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import { vi, beforeAll, afterAll, describe, it, expect } from "vitest";

const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "ss611-acceptance-test-secret";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("ss611-acceptance");
});

import express from "express";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import projectsRouter from "./routes/projects";
import { countWorkingDaysInclusive, parseCalendarSpec } from "./modules/projects/project-planning.service";

let server: any;
let baseUrl = "";
let tokens: Record<string, string> = {};
let projectId = "";
let boqExcavationId = "";
let ss611LocId = "";
let ss16LocId = "";
let secAId = "";
let a610Id = "";
let a420Id = "";
let a640Id = "";
let a710Id = "";
let approvedExcavEntryId = "";

function makeToken(user: { id: string; email: string; name: string; role: string }) {
  return jwt.sign(user, process.env.JWT_SECRET!, { expiresIn: "1h" });
}

async function api(method: string, path: string, roleKey: string, body?: any) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokens[roleKey]}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

beforeAll(async () => {
  const [adminUser, pmUser, siteEngUser, finUser, viewerUser] = await Promise.all([
    prisma.user.create({ data: { email: "admin@ss611.test", name: "Admin Director", role: "Admin", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "pm@ss611.test", name: "PM Lead", role: "Project Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "site@ss611.test", name: "Site Engineer", role: "Supervisor", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "fin@ss611.test", name: "Finance Manager", role: "Finance Manager", passwordHash: "x", isActive: true } }),
    prisma.user.create({ data: { email: "view@ss611.test", name: "Viewer User", role: "Viewer", passwordHash: "x", isActive: true } }),
  ]);

  tokens.admin = makeToken({ id: adminUser.id, email: adminUser.email, name: adminUser.name, role: adminUser.role });
  tokens.pm = makeToken({ id: pmUser.id, email: pmUser.email, name: pmUser.name, role: pmUser.role });
  tokens.site = makeToken({ id: siteEngUser.id, email: siteEngUser.email, name: siteEngUser.name, role: siteEngUser.role });
  tokens.finance = makeToken({ id: finUser.id, email: finUser.email, name: finUser.name, role: finUser.role });
  tokens.viewer = makeToken({ id: viewerUser.id, email: viewerUser.email, name: viewerUser.name, role: viewerUser.role });

  const client = await prisma.client.create({
    data: { code: "CL-CG-205", name: "Carlo Gavazzi", status: "ACTIVE" },
  });
  const contract = await prisma.contract.create({
    data: { code: "CG-205-CTR", clientId: client.id, title: "SS-611 and SS-16 Substations Civil Works", value: 1500000, status: "ACTIVE" },
  });
  const project = await prisma.project.create({
    data: {
      code: "PRJ-SS611-SS16",
      title: "SS-611 & SS-16 Substations Civil Works, Yasref",
      clientId: client.id,
      contractId: contract.id,
      contractValue: 1500000,
      status: "ACTIVE",
      startDate: "2027-01-03",
      targetEndDate: "2027-05-17",
      billingModel: "UNIT_RATE_BOQ",
      projectManagerId: pmUser.id,
      memberships: {
        create: [
          { userId: pmUser.id, assignedBy: adminUser.id },
          { userId: siteEngUser.id, assignedBy: adminUser.id },
        ],
      },
    },
  });
  projectId = project.id;

  const app = express();
  app.use(express.json());
  app.use("/api", authenticateToken);
  app.use("/api/projects", projectsRouter);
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

// Acceptance schedule fixture covering 7 WBS groups, 22 activities, and 5 milestones (2027-01-03 -> 2027-05-17)
const SS611_TEST_CSV = [
  "sourceId,wbsCode,wbsGroup,activityType,name,durationDays,startDate,finishDate,predecessors,location,sector,sourceQtyText,sourceUnit,sourceCritical,notes",
  "G1,1,Milestones,GROUP,Contractual Milestones,0,2027-01-03,2027-05-17,,,,,,false,",
  "A110,1.1,Milestones,MILESTONE,PO Issuance & 30% Advance Milestone,0,2027-01-03,2027-01-03,,,,,false,Verify 30% advance in contract",
  "A120,1.2,Milestones,MILESTONE,Site Handover Complete,0,2027-01-09,2027-01-09,A210 FS+0,,,,,false,",
  "A130,1.3,Milestones,MILESTONE,Excavation Complete,0,2027-03-05,2027-03-05,A420 FS+0,,,,,false,Check soil disposal A430 requirement",
  "A140,1.4,Milestones,MILESTONE,Civil Field Works Complete,0,2027-04-26,2027-04-26,A640 FS+0,,,,,false,",
  "A150,1.5,Milestones,MILESTONE,Final Acceptance & 10% Retention Milestone,0,2027-05-17,2027-05-17,A750 FS+0,,,,,true,Separate PAC/FAC and retention events",
  "G2,2,Engineering & Permitting,GROUP,Engineering Permitting & Mobilization,28,2027-01-03,2027-01-30,,,,,,false,",
  "A210,2.1,Engineering & Permitting,ACTIVITY,Client Permits Gate Passes & IDs,7,2027-01-03,2027-01-09,A110 FS+0,,,,,true,",
  "A220,2.2,Engineering & Permitting,ACTIVITY,Site Survey & Utility Scanning,10,2027-01-10,2027-01-19,A210 FS+0,,,,,false,",
  "A230,2.3,Engineering & Permitting,ACTIVITY,Submit Material Submittals & Approvals,15,2027-01-03,2027-01-17,A110 FS+0,,,,,true,",
  "A240,2.4,Engineering & Permitting,ACTIVITY,Site Mobilization & Setting Out,11,2027-01-20,2027-01-30,A220 FS+0,,,,,false,",
  "G3,3,Procurement,GROUP,Material Procurement & Delivery,42,2027-01-18,2027-02-28,,,,,,false,",
  "A310,3.1,Procurement,ACTIVITY,Procure Geotextile & Vapor Barrier Materials,25,2027-01-18,2027-02-11,A230 FS+0,,,,,false,",
  "A320,3.2,Procurement,ACTIVITY,Procure 150mm PVC Pipe (310 m),30,2027-01-18,2027-02-16,A230 FS+0,,,310,m,false,",
  "A330,3.3,Procurement,ACTIVITY,Procure Duct Bank Covers & Sleeves,42,2027-01-18,2027-02-28,A230 FS+0,,,,,true,Source PDF colored A330 red despite float to A630",
  "A340,3.4,Procurement,ACTIVITY,Procure Non-Shrink Grout & Joint Sealant,20,2027-01-18,2027-02-06,A230 FS+0,,,,,false,",
  "G4,4,Earthworks & Excavation,GROUP,Earthworks Excavation & Disposal,34,2027-01-31,2027-03-05,,,,,,false,",
  "A420,4.1,Earthworks & Excavation,ACTIVITY,Trench & Foundation Excavation,34,2027-01-31,2027-03-05,A240 FS+0,SS-611,SEC-A,4120,m3,true,",
  "A430,4.2,Earthworks & Excavation,ACTIVITY,Surplus Soil Hauling & Disposal,25,2027-02-09,2027-03-05,A420 SS+9,,,,,false,",
  "G5,5,Substructure & Concrete,GROUP,Vapor Barrier Blinding & Grout Works,35,2027-02-22,2027-03-28,,,,,,false,",
  "A510,5.1,Substructure & Concrete,ACTIVITY,Vapor Barrier Installation,14,2027-02-22,2027-03-07,A420 SS+22,SS-611,SEC-A,\"105,\",m2,false,Truncated qty text from source",
  "A520,5.2,Substructure & Concrete,ACTIVITY,Lean Concrete Blinding,10,2027-03-08,2027-03-17,A510 FS+0,,,,,false,",
  "A530,5.3,Substructure & Concrete,ACTIVITY,Reinforced Plinths & Formwork,12,2027-03-12,2027-03-23,A520 SS+4,,,,,false,",
  "A540,5.4,Substructure & Concrete,ACTIVITY,Non-Shrink Grout Application,7,2027-03-22,2027-03-28,A530 SS+10,,,25,m2,false,Grout unit shown as m2 in source",
  "G6,6,Ducts & Piping,GROUP,PVC Piping Cable Trenches & Backfill,54,2027-03-04,2027-04-26,,,,,,false,",
  "A610,6.1,Ducts & Piping,ACTIVITY,150mm PVC Pipe Laying & Surround,20,2027-03-04,2027-03-23,A420 SS+32,SS-611,SEC-A,310,m,true,",
  "A620,6.2,Ducts & Piping,ACTIVITY,Warning Tape & Clean Sand Bedding,14,2027-03-18,2027-03-31,A610 SS+14,,,,,false,",
  "A630,6.3,Ducts & Piping,ACTIVITY,Duct Bank Sleeve Alignment & Covers,18,2027-03-24,2027-04-10,A610 SS+20;A330 FS+0,,,,,false,",
  "A640,6.4,Ducts & Piping,ACTIVITY,Trench Backfilling & Compaction Testing,16,2027-04-11,2027-04-26,A630 FS+0,,,,,true,",
  "G7,7,Restoration & Closeout,GROUP,Surface Restoration Punch-List & As-Builts,22,2027-04-26,2027-05-17,,,,,,false,",
  "A710,7.1,Restoration & Closeout,ACTIVITY,Asphalt & Surface Restoration,10,2027-04-26,2027-05-05,A640,,,,,true,Same day finish-start requires review",
  "A720,7.2,Restoration & Closeout,ACTIVITY,Preliminary Walkdown & Snag Logging,8,2027-05-02,2027-05-09,A710 SS+6,,,,,false,",
  "A730,7.3,Restoration & Closeout,ACTIVITY,Snag Rectification & Final QC,5,2027-05-10,2027-05-14,A720 FS+0,,,,,false,",
  "A750,7.4,Restoration & Closeout,ACTIVITY,Final Acceptance Dossier Handover,2,2027-05-16,2027-05-17,A730 FS+0,,,,,true,",
].join("\n");

describe("AMOAGC Projects Module SS-611 & SS-16 E2E Acceptance Suite", () => {
  it("Stage 1: verifies calendar counts (135d / 97 Sun-Thu), CSV preview warnings, safe re-import (7G/22A/5M), A420=Jan31, A610 SS+32=Mar4, A330/A640->A710 review flags & cycle detection", async () => {
    const calInclusive = parseCalendarSpec({ durationBasis: "CALENDAR_DAYS" });
    const calSaudi = parseCalendarSpec({ durationBasis: "WORKING_DAYS", workingDays: ["SUN", "MON", "TUE", "WED", "THU"] });
    expect(countWorkingDaysInclusive("2027-01-03", "2027-05-17", calInclusive)).toBe(135);
    expect(countWorkingDaysInclusive("2027-01-03", "2027-05-17", calSaudi)).toBe(97);

    // Permissions check: Viewer denied import preview
    expect((await api("POST", `/api/projects/${projectId}/planning/import-preview`, "viewer", { csvText: SS611_TEST_CSV })).status).toBe(403);

    // Preview CSV & verify row warnings ("105,", m2 grout, unspecified A640->A710)
    const preview = await api("POST", `/api/projects/${projectId}/planning/import-preview`, "pm", {
      sourceFileName: "SS611-SS16-Ref.csv",
      durationBasis: "CALENDAR_DAYS",
      csvText: SS611_TEST_CSV,
    });
    expect(preview.status).toBe(201);
    expect(preview.data.summary.groupCount).toBe(7);
    expect(preview.data.summary.activityCount).toBe(22);
    expect(preview.data.summary.milestoneCount).toBe(5);
    expect(preview.data.errors).toHaveLength(0);
    expect(preview.data.warnings.some((w: any) => w.sourceId === "A510" && w.message.includes("105,"))).toBe(true);
    expect(preview.data.warnings.some((w: any) => w.sourceId === "A540" && w.message.includes("m2"))).toBe(true);
    expect(preview.data.warnings.some((w: any) => w.sourceId === "A710" && w.message.includes("unspecified"))).toBe(true);

    // Apply import twice (safe re-import by sourceActivityId without duplicates)
    const apply1 = await api("POST", `/api/projects/${projectId}/planning/import-apply/${preview.data.batch.id}`, "pm");
    expect(apply1.status).toBe(200);
    expect((await api("POST",`/api/projects/${projectId}/planning/import-apply/${preview.data.batch.id}`,"pm")).status).toBe(409);
    const preview2 = await api("POST", `/api/projects/${projectId}/planning/import-preview`, "pm", { csvText: SS611_TEST_CSV, durationBasis: "CALENDAR_DAYS" });
    const apply2 = await api("POST", `/api/projects/${projectId}/planning/import-apply/${preview2.data.batch.id}`, "pm");
    expect(apply2.status).toBe(200);

    const plan = await api("GET", `/api/projects/${projectId}/planning`, "pm");
    expect(plan.status).toBe(200);
    expect(plan.data.summary.groupCount).toBe(7);
    expect(plan.data.summary.activityCount).toBe(22);
    expect(plan.data.summary.milestoneCount).toBe(5);

    const actsByCode = new Map(plan.data.activities.map((a: any) => [a.sourceActivityId, a]));
    const a420: any = actsByCode.get("A420");
    const a610: any = actsByCode.get("A610");
    const a630: any = actsByCode.get("A630");
    const a640: any = actsByCode.get("A640");
    const a710: any = actsByCode.get("A710");
    a420Id = a420.id;
    a610Id = a610.id;
    a640Id = a640.id;
    a710Id = a710.id;

    expect(a420.plannedStartDate).toBe("2027-01-31");
    expect(a610.plannedStartDate).toBe("2027-03-04");
    expect(a630.plannedStartDate).toBe("2027-03-24");

    // Verify A640 -> A710 review flag and A330 criticality discrepancy flag
    expect(plan.data.dependencies.some((d: any) => d.predecessorId === a640Id && d.successorId === a710Id && d.reviewFlag)).toBe(true);
    expect(plan.data.simulation.reviewFlags.some((f: any) => f.kind === "CRITICALITY_DISCREPANCY" && f.sourceActivityId === "A330")).toBe(true);

    // Submit baseline (dual control: the approver must differ from the submitter), then approve it
    const submitRes = await api("POST", `/api/projects/${projectId}/planning/baselines`, "pm", {
      action: "SUBMIT",
      label: "Contractual Reference Baseline v1 (submission)",
      reason: "Initial acceptance baseline submission",
    });
    expect(submitRes.status).toBe(201);
    expect((await api("POST",`/api/projects/${projectId}/planning/baselines`,"admin",{
      action:"APPROVE",baselineId:"stale-revision",reason:"Wrong revision"
    })).status).toBe(409);

    // Approve baseline
    const baseRes = await api("POST", `/api/projects/${projectId}/planning/baselines`, "admin", {
      action: "APPROVE",
      label: "Contractual Reference Baseline v1",
      reason: "Initial acceptance baseline",
    });
    expect(baseRes.status).toBe(201);
    expect(baseRes.data.baseline.versionNo).toBe(2);

    // Recalculate draft under WORKING_DAYS (Sun-Thu + holiday): forecast changes while approved baseline stays intact!
    const draftRecalc = await api("POST", `/api/projects/${projectId}/planning/recalculate`, "pm", {
      durationBasis: "WORKING_DAYS",
      holidays: ["2027-03-11"],
    });
    expect(draftRecalc.status).toBe(200);
    expect(draftRecalc.data.projectFinishDate > "2027-05-17").toBe(true);

    const planAfterDraft = await api("GET", `/api/projects/${projectId}/planning`, "pm");
    expect(planAfterDraft.data.activeBaseline.plannedFinishDate).toBe("2027-05-17");

    // Dependency cycle check rejects circular link (A710 -> A420)
    const cycleRes = await api("POST", `/api/projects/${projectId}/planning/dependencies`, "pm", {
      predecessorId: a710Id,
      successorId: a420Id,
      dependencyType: "FS",
    });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.data.code).toBe("SCHEDULE_CYCLE_DETECTED");

    const reviewed = plan.data.dependencies.find((d: any) => d.predecessorId === a640Id && d.successorId === a710Id);
    const resolved = await api("POST", `/api/projects/${projectId}/planning/dependencies/${reviewed.id}/resolve`, "pm",
      { dependencyType: "SS", lagDays: 2, note: "Approved overlap" });
    expect(resolved.status).toBe(200);
    const manual = await api("POST", `/api/projects/${projectId}/planning/dependencies`, "pm",
      { predecessorId: a420Id, successorId: a710Id, dependencyType: "SS", lagDays: 1 });
    expect(manual.status).toBe(201);
    const again = await api("POST", `/api/projects/${projectId}/planning/import-preview`, "pm", { csvText: SS611_TEST_CSV, durationBasis: "CALENDAR_DAYS" });
    expect((await api("POST", `/api/projects/${projectId}/planning/import-apply/${again.data.batch.id}`, "pm")).status).toBe(200);
    const refreshed = await api("GET", `/api/projects/${projectId}/planning`, "pm");
    expect(refreshed.data.dependencies).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: reviewed.id, dependencyType: "SS", lagDays: 2, reviewResolved: true }),
      expect.objectContaining({ id: manual.data.id, dependencyType: "SS", lagDays: 1 }),
    ]));
  });

  it("Stage 2: keeps contractual BOQ intact across locations, enforces 1030/4120=25% ONLY on approved entries, and shows A610 PVC shortage readiness blocker", async () => {
    // Configure two locations (SS-611, SS-16) and sector SEC-A
    const loc1 = await api("POST", `/api/projects/${projectId}/locations`, "pm", { code: "SS-611", name: "Substation 611" });
    const loc2 = await api("POST", `/api/projects/${projectId}/locations`, "pm", { code: "SS-16", name: "Substation 16" });
    ss611LocId = loc1.data.id;
    ss16LocId = loc2.data.id;
    const secA = await api("POST", `/api/projects/${projectId}/sectors`, "pm", { code: "SEC-A", name: "Sector A", locationId: ss611LocId });
    secAId = secA.data.id;

    // Create BOQ item: 4,120 m3 Excavation
    const boqRes = await api("POST", `/api/projects/${projectId}/boq`, "pm", {
      section: "Civil Earthworks",
      itemNo: "4.2",
      description: "Trench & Foundation Excavation",
      unit: "m3",
      contractQty: 4120,
      unitRate: 45,
    });
    expect(boqRes.status).toBe(201);
    boqExcavationId = boqRes.data.id;

    // Over-allocating (>4120) must fail
    const overAlloc = await api("POST", `/api/projects/${projectId}/boq/${boqExcavationId}/allocations`, "pm", {
      allocations: [
        { locationId: ss611LocId, allocatedQty: 2500 },
        { locationId: ss16LocId, allocatedQty: 2000 },
      ],
    });
    expect(overAlloc.status).toBe(400);

    // Partial allocation preserves contractual 4120 total & leaves 2120 unallocated Shared scope
    const partialAlloc = await api("POST", `/api/projects/${projectId}/boq/${boqExcavationId}/allocations`, "pm", {
      allocations: [{ locationId: ss611LocId, sectorId: secAId, allocatedQty: 2000 }],
    });
    expect(partialAlloc.status).toBe(200);
    expect(partialAlloc.data.contractQtyPreserved).toBe(4120);
    expect(partialAlloc.data.unallocatedSharedScopeQty).toBe(2120);

    // Site Engineer submits 1,030 m3 daily entry (SUBMITTED, unapproved yet)
    const submitEntry = await api("POST", `/api/projects/${projectId}/execution-progress`, "site", {
      activityId: a420Id,
      boqItemId: boqExcavationId,
      locationId: ss611LocId,
      sectorId: secAId,
      entryDate: "2027-02-15",
      reportedQty: 1030,
      unit: "m3",
      labourHours: 64,
      equipmentHours: 16,
      status: "SUBMITTED",
    });
    expect(submitEntry.status).toBe(201);
    approvedExcavEntryId = submitEntry.data.id;

    // Before approval: approved item progress MUST remain 0% while pendingReportedQty = 1030
    const beforeApprove = await api("GET", `/api/projects/${projectId}/execution-progress?statusDate=2027-03-05`, "pm");
    expect(beforeApprove.status).toBe(200);
    const excItemBefore = beforeApprove.data.items.find((i: any) => i.boqItemId === boqExcavationId);
    expect(excItemBefore.approvedCumulativeQty).toBe(0);
    expect(excItemBefore.pendingReportedQty).toBe(1030);
    expect(excItemBefore.itemProgressPct).toBe(0);

    // Submitter (site engineer) cannot self-approve (403)
    expect((await api("POST", `/api/projects/${projectId}/execution-progress/${approvedExcavEntryId}/review`, "site", { decision: "APPROVED" })).status).toBe(403);

    // Admin approves 1,030 m3 -> item progress = 25% (1030 / 4120), substation % stays deferred without approved weight split!
    const approveRes = await api("POST", `/api/projects/${projectId}/execution-progress/${approvedExcavEntryId}/review`, "admin", {
      decision: "APPROVED",
      approvedQty: 1030,
      eligibleForClaim: true,
    });
    expect(approveRes.status).toBe(200);

    const afterApprove = await api("GET", `/api/projects/${projectId}/execution-progress?statusDate=2027-03-05`, "pm");
    const excItemAfter = afterApprove.data.items.find((i: any) => i.boqItemId === boqExcavationId);
    expect(excItemAfter.approvedCumulativeQty).toBe(1030);
    expect(excItemAfter.itemProgressPct).toBe(25);
    const ss16Rollup = afterApprove.data.locationRollups.find((l: any) => l.code === "SS-16");
    expect(ss16Rollup.overallLocationPct).toBeNull();
    expect(ss16Rollup.deferReason).toContain("deferred");

    // Readiness gate: A610 PVC pipe shortage blocks sector readiness until 310 m received & accepted
    const pvdGate = await api("POST", `/api/projects/${projectId}/readiness`, "pm", {
      activityId: a610Id,
      sectorId: secAId,
      gateType: "PROCUREMENT_RECEIPT",
      title: "150mm PVC Pipe Supply Batch",
      requiredQty: 310,
      requiredUnit: "m",
      receivedQty: 100,
      acceptedQty: 100,
      status: "PENDING",
      responsibleParty: "Procurement",
    });
    expect(pvdGate.status).toBe(201);
    const ready1 = await api("GET", `/api/projects/${projectId}/readiness`, "pm");
    const a610Readiness1 = ready1.data.items.find((i: any) => i.sourceActivityId === "A610");
    expect(a610Readiness1.isReady).toBe(false);
    expect(a610Readiness1.reasons[0].message).toContain("100 m accepted");

    // Update PVC receipt to full 310 m ACCEPTED -> A610 flips to READY
    await api("POST", `/api/projects/${projectId}/readiness`, "pm", {
      id: pvdGate.data.id,
      activityId: a610Id,
      sectorId: secAId,
      gateType: "PROCUREMENT_RECEIPT",
      title: "150mm PVC Pipe Supply Batch",
      requiredQty: 310,
      requiredUnit: "m",
      receivedQty: 310,
      acceptedQty: 310,
      status: "ACCEPTED",
    });
    const ready2 = await api("GET", `/api/projects/${projectId}/readiness`, "pm");
    expect(ready2.data.items.find((i: any) => i.sourceActivityId === "A610").isReady).toBe(true);

    // Record delay event tracking forecast impact separately from EOT approval
    const delayRes = await api("POST", `/api/projects/${projectId}/delays`, "site", {
      eventType: "PERMIT",
      title: "Client Substation Permit Delay",
      eventDate: "2027-01-12",
      durationDays: 4,
      forecastImpactDays: 4,
      allegedResponsibleParty: "Client",
    });
    expect(delayRes.status).toBe(201);
    expect(delayRes.data.approvedExtensionDays).toBe(0);
  });

  it("Stage 3: reserves 600 m3 leaving 430 m3 available, prevents concurrent double-allocation, and enforces separate closeout & retention gates", async () => {
    // 1. Reserve 600 m3 on the 1,030 m3 eligible excavation entry -> 430 m3 remains
    const reserveUrl = `/api/projects/${projectId}/claims-queue/reserve`;
    const allocation = {measurementEntryId:approvedExcavEntryId,claimQty:600};
    const countBefore = await prisma.invoiceRequest.count({where:{projectId}});
    expect((await api("POST",reserveUrl,"pm",{allocations:[allocation,allocation]})).status).toBe(409);
    expect((await api("POST",reserveUrl,"pm",{allocations:[allocation],advanceDeducted:100})).status).toBe(400);
    const manual = await prisma.invoiceRequest.create({data:{projectId,code:"SS611-MANUAL",requestType:"MANUAL",amount:1499999}});
    expect((await api("POST",reserveUrl,"pm",{allocations:[allocation]})).status).toBe(400);
    await prisma.invoiceRequest.delete({where:{id:manual.id}});
    expect(await prisma.invoiceRequest.count({where:{projectId}})).toBe(countBefore);
    expect(await prisma.claimQuantityReservation.count({where:{projectId}})).toBe(0);
    const claim1 = await api("POST", `/api/projects/${projectId}/claims-queue/reserve`, "pm", {
      allocations: [{ measurementEntryId: approvedExcavEntryId, claimQty: 600 }],
      retentionRate: 10,
      submissionKey:"ss611-first-claim",
    });
    expect(claim1.status).toBe(201);
    const replay = await api("POST",reserveUrl,"pm",{allocations:[allocation],submissionKey:"ss611-first-claim"});
    expect(replay.data.claim.id).toBe(claim1.data.claim.id);
    expect((await api("POST",reserveUrl,"pm",{allocations:[{...allocation,claimQty:1}],submissionKey:"ss611-first-claim"})).status).toBe(409);
    expect(await prisma.claimQuantityReservation.count({where:{projectId}})).toBe(1);

    const restricted = await api("GET",`/api/projects/${projectId}/claims-queue`,"site");
    expect(restricted.status).toBe(200);
    const summary = restricted.data.invoiceRequests.find((row:any)=>row.id===claim1.data.claim.id);
    expect(summary.amount).toBe("Restricted");
    expect(summary).not.toHaveProperty("netPayable");
    const reservation = restricted.data.queueItems.find((row:any)=>row.measurementEntryId===approvedExcavEntryId).activeReservations[0];
    expect(reservation.reservedQty).toBe(600);
    expect(reservation).not.toHaveProperty("reservedAmount");
    expect(reservation).not.toHaveProperty("unitRate");
    const queueAfterClaim1 = await api("GET", `/api/projects/${projectId}/claims-queue`, "pm");
    const qItem = queueAfterClaim1.data.queueItems.find((i: any) => i.measurementEntryId === approvedExcavEntryId);
    expect(qItem.approvedQty).toBe(1030);
    expect(qItem.reservedQty).toBe(600);
    expect(qItem.availableQty).toBe(430);
    expect(queueAfterClaim1.data.unresolvedContractItems.length).toBeGreaterThan(0);

    // 2. Concurrent attempt: two parallel requests trying to allocate all 430 m3 remaining -> ONLY ONE succeeds!
    const [r1, r2] = await Promise.all([
      api("POST", `/api/projects/${projectId}/claims-queue/reserve`, "pm", {
        allocations: [{ measurementEntryId: approvedExcavEntryId, claimQty: 430 }],
      }),
      api("POST", `/api/projects/${projectId}/claims-queue/reserve`, "finance", {
        allocations: [{ measurementEntryId: approvedExcavEntryId, claimQty: 430 }],
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const queueExhausted = await api("GET", `/api/projects/${projectId}/claims-queue`, "pm");
    expect(queueExhausted.data.queueItems.find((i: any) => i.measurementEntryId === approvedExcavEntryId).availableQty).toBe(0);

    // 3. Separate closeout events: Retention release stays locked until contractVerified + Final Acceptance + Punch List + As-Builts!
    const checklistUrl = `/api/projects/${projectId}/closeout-checklist`;
    expect((await api("PUT",checklistUrl,"admin",{punchListClosed:"false"})).status).toBe(400);
    expect((await api("PUT",checklistUrl,"admin",{retentionReleaseStatus:"COLLECTED"})).status).toBe(409);
    const defect = await prisma.projectSnagItem.create({data:{projectId,code:"SS611-DEFECT",title:"Missing label",createdBy:"QA"}});
    expect((await api("PUT",checklistUrl,"admin",{punchListClosed:true})).status).toBe(409);
    expect((await api("PUT",checklistUrl,"admin",{finalAcceptanceStatus:"APPROVED"})).status).toBe(409);
    await prisma.projectSnagItem.update({where:{id:defect.id},data:{status:"VERIFIED_CLOSED"}});
    const prematureRet = await api("PUT", `/api/projects/${projectId}/closeout-checklist`, "admin", {
      finalAcceptanceStatus: "APPROVED",
      retentionReleaseStatus: "APPROVED",
    });
    expect(prematureRet.status).toBe(409);

    // Release amount cannot exceed retention actually held (no approved claims carry retention yet).
    expect((await api("PUT", `/api/projects/${projectId}/closeout-checklist`, "admin", { retentionReleaseAmount: 150000 })).status).toBe(409);
    const fullClose = await api("PUT", `/api/projects/${projectId}/closeout-checklist`, "admin", {
      contractVerified: true,
      finalAcceptanceStatus: "APPROVED",
      finalAcceptanceDate: "2027-05-17",
      punchListClosed: true,
      asBuiltDocsApproved: true,
      retentionReleaseStatus: "APPROVED",
    });
    expect(fullClose.status).toBe(200);
    expect(fullClose.data.retentionReleaseStatus).toBe("APPROVED");

    // 4. Verify AuditLog captured baseline, measurement, reservation, and closeout mutations
    const auditCount = await prisma.auditLog.count({
      where: {
        entity: { in: ["ScheduleBaseline", "ProgressMeasurementEntry", "ClaimQuantityReservation", "ProjectCloseoutChecklist"] },
      },
    });
    expect(auditCount).toBeGreaterThanOrEqual(4);

    // 5. P0/P1 Audit Hardening checks:
    // 5a. Saved calendar holidays serialize as an Array (not Set -> {}), and cross-project calendar/gate IDOR returns 404
    const savedCal = await api("POST", `/api/projects/${projectId}/calendars`, "pm", {
      name: "Workweek With Holiday",
      durationBasis: "WORKING_DAYS",
      workingDays: ["SUN", "MON", "TUE", "WED", "THU"],
      holidays: ["2027-03-11"],
      isDefault: true,
    });
    expect(savedCal.status).toBe(201);
    const planWithCal = await api("GET", `/api/projects/${projectId}/planning`, "pm");
    expect(Array.isArray(planWithCal.data.activeCalendar.holidays)).toBe(true);
    expect(planWithCal.data.activeCalendar.holidays).toContain("2027-03-11");

    const otherProject = await prisma.project.create({
      data: { code: "PRJ-OTHER-IDOR", title: "Other Project", status: "ACTIVE" },
    });
    const gateRow = await prisma.projectReadinessGate.findFirstOrThrow({ where: { projectId } });
    const idorCal = await api("POST", `/api/projects/${otherProject.id}/calendars`, "admin", {
      id: savedCal.data.id,
      name: "Hijacked",
    });
    expect(idorCal.status).toBe(404);
    const idorGate = await api("POST", `/api/projects/${otherProject.id}/readiness-gates`, "admin", {
      id: gateRow.id,
      gateType: "PERMIT",
      title: "Hijacked Gate",
      status: "APPROVED",
    });
    expect(idorGate.status).toBe(404);

    // 5b. Negative adjustment reducing net approved below already-reserved returns 409 ADJUSTMENT_BELOW_RESERVED
    const badAdj = await api("POST", `/api/projects/${projectId}/execution-progress/${approvedExcavEntryId}/adjust`, "admin", {
      deltaQty: -500,
      reason: "Over-reduction test",
    });
    expect(badAdj.status).toBe(409);
    expect(badAdj.data.code).toBe("ADJUSTMENT_BELOW_RESERVED");

    // 5c. Releasing claim1 (600 m3) restores 600 m3 to queue & marks claim REJECTED; 100% retention claim keeps netPayable = 0
    const relRes = await api("POST", `/api/projects/${projectId}/claims-queue/${claim1.data.claim.id}/release`, "admin", {
      reason: "Audit release check",
    });
    expect(relRes.status).toBe(200);
    expect(relRes.data.releasedCount).toBe(1);
    const claim1Reloaded = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: claim1.data.claim.id } });
    expect(claim1Reloaded.status).toBe("REJECTED");

    const unauthorizedOverride = await api("POST", `/api/projects/${projectId}/claims-queue/reserve`, "pm", {
      allocations: [{ measurementEntryId: approvedExcavEntryId, claimQty: 100 }],
      retentionRate: 100,
    });
    expect(unauthorizedOverride.status).toBe(403);

    const zeroNetClaim = await api("POST", `/api/projects/${projectId}/claims-queue/reserve`, "admin", {
      allocations: [{ measurementEntryId: approvedExcavEntryId, claimQty: 100 }],
      retentionRate: 100,
      retentionOverrideReason: "Full retention holdback test authorization",
    });
    expect(zeroNetClaim.status).toBe(201);
    expect(zeroNetClaim.data.claim.netPayable).toBe(0);
    expect(zeroNetClaim.data.claim.amount).toBe(0);
    const partial = await api("POST",reserveUrl,"pm",{allocations:[{...allocation,claimQty:50}],retentionRate:10});
    expect(partial.status).toBe(201);
    const approvalUrl = `/api/projects/${projectId}/billing/${partial.data.claim.id}/approve`;
    expect((await api("POST",approvalUrl,"finance",{})).status).toBe(200);
    expect((await api("POST",approvalUrl,"finance",{})).status).toBe(200);
    expect(await prisma.invoiceReadyRecord.count({where:{source_key:partial.data.claim.id}})).toBe(1);
    const billing = await api("GET",`/api/projects/${projectId}?workspace=billing`,"admin");
    expect(billing.status).toBe(200);
    const {total,approved,pending}=billing.data.claimSummary;
    expect(total).toBeCloseTo(approved+pending,2);
  });

  it("rolls back IPC creation if linking certified quantities fails, then retries cleanly",async()=>{
    const project = await prisma.project.create({data:{
      code:"SS611-ROLLBACK",title:"BOQ transaction test",status:"ACTIVE",contractValue:1000
    }});
    const projectId = project.id;
    const item = await prisma.boqItem.create({data:{
      projectId,code:"SS611-BOQ-TX",itemNo:"01",description:"Trench",unitRate:10,contractQty:100,certifiedQty:10
    }});
    const row = await prisma.boqMeasurement.create({data:{
      projectId,boqItemId:item.id,code:"SS611-CERT-TX",measuredBy:"QA",currentQty:10,cumulativeQty:10,measuredAmount:100
    }});
    const url = `/api/projects/${projectId}/boq/generate-ipc`;
    // This suite owns a disposable SQLite database. Fail the last write after claim creation.
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_measurement_link BEFORE UPDATE OF invoiceRequestId ON BoqMeasurement
      WHEN OLD.code='SS611-CERT-TX' BEGIN SELECT abs(-9223372036854775808) /* simulated measurement linkage failure */; END`);
    try {
      expect((await api("POST",url,"admin",{})).status).toBe(500);
      expect(await prisma.invoiceRequest.count({where:{projectId}})).toBe(0);
      expect((await prisma.boqMeasurement.findUniqueOrThrow({where:{id:row.id}})).invoiceRequestId).toBeNull();
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER fail_measurement_link");
    }
    const result=await api("POST",url,"admin",{});
    expect(result.status).toBe(201);
    expect(await prisma.invoiceRequest.count({where:{projectId}})).toBe(1);
    expect((await prisma.boqMeasurement.findUniqueOrThrow({where:{id:row.id}})).invoiceRequestId).toBe(result.data.claim.id);
  });
});
