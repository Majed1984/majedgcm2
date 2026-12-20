// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "project-resource-requisition-test-secret-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("project-resource-requisitions");
});
import express from "express";
import type { Server } from "node:http";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET, hasPermission } from "./utils";
import projectsRouter from "./routes/projects";
import fleetRouter from "./routes/fleet";
import manpowerRouter from "./routes/manpower";
import procurementRouter from "./routes/procurement";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import apiRouter from "./routes/api/index";
let server: Server, url: string, seq = 0;
const users: Record<string, any> = {};
async function request(role: string, endpoint: string, body?: any, method = "GET", key?: string) {
  const user = users[role];
  return fetch(url + endpoint, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: user.id, email: user.email, name: user.name, role }, JWT_SECRET)}`, ...(key ? { "Idempotency-Key": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
async function project() {
  const n = ++seq;
  const client = await prisma.client.create({ data: { code: `REQ-CLIENT-${n}`, name: "Project client" } });
  const contract = await prisma.contract.create({ data: { code: `REQ-CONTRACT-${n}`, title: "Resource contract", clientId: client.id, value: 100000, status: "ACTIVE" } });
  const project = await prisma.project.create({ data: { code: `REQ-PROJECT-${n}`, title: "Project resource request", contractId: contract.id, clientId: client.id, status: "ACTIVE", estimatedCost: 10000 } });
  for (const role of ['Project Manager','Supervisor']) if (users[role]) await prisma.projectMembership.create({data:{userId:users[role].id,projectId:project.id,assignedBy:'EXPLICIT_TEST_FIXTURE'}});
  const milestone = await prisma.milestone.create({ data: { code: `REQ-MILESTONE-${n}`, projectId: project.id, name: "Civil works" } });
  const stage = await prisma.stage.create({ data: { code: `REQ-STAGE-${n}`, milestoneId: milestone.id, name: "Foundations", estMaterials: 10000 } });
  return { ...project, stage, client, contract };
}
const payload = (kind: string, stageId?: string) => ({ kind, title: `${kind} needed for foundations`, startDate: "2026-12-01", endDate: "2026-12-03", stageId, notes: "Deliver to project gate", items: [{ description: kind === "MANPOWER" ? "Welder" : kind === "MATERIAL" ? "Rebar 12mm" : "Mobile Crane 50T", quantity: 1, estimatedCost: 0 }] });
async function submit(projectId: string, kind: string, stageId?: string) {
  const result = await request("Project Manager", `/projects/${projectId}/requisitions`, payload(kind, stageId), "POST", crypto.randomUUID());
  expect(result.status, await result.clone().text()).toBe(201); return result.json() as Promise<any>;
}
async function accept(id: string) { const r = await request("Fleet Manager", `/fleet/requisitions/${id}/review`, { decision: "ACCEPTED", note: "Asset available for requested period" }, "POST"); expect(r.status).toBe(200); }
beforeAll(async () => {
  await AccountingAutomationService.ensureChartOfAccounts();
  await prisma.warehouse.create({data:{code:"REQ-WH",name:"Requisition fixture warehouse",isDefault:true}});
  await prisma.material.create({data:{code:"REQ-REBAR",name:"Rebar 12mm",unit:"TON",quantity:0,unitCost:200}});
  for (const role of ["Project Manager", "Fleet Manager", "Manpower Manager", "Procurement Manager", "Finance Manager", "Viewer", "Admin"]) users[role] = await prisma.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@requisition.invalid`, name: role, passwordHash: "not-a-password", isActive: true } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use("/projects", projectsRouter); app.use("/fleet", fleetRouter); app.use("/manpower", manpowerRouter); app.use("/procurement", procurementRouter); app.use(apiRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { vi.restoreAllMocks(); if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe("Project-originated resource requisitions", () => {
  it("submits all three request types from project APIs and exposes them in the responsible native queues", async () => {
    const p = await project();
    expect(hasPermission("Project Manager", "fleet", "create")).toBe(false);
    const manpower = await submit(p.id, "MANPOWER", p.stage.id), material = await submit(p.id, "MATERIAL", p.stage.id), equipment = await submit(p.id, "EQUIPMENT", p.stage.id);
    expect(manpower.manpower.status).toBe("PENDING_APPROVAL"); expect(material.material.status).toBe("PENDING_APPROVAL"); expect(equipment.status).toBe("SUBMITTED");
    const mp: any = await (await request("Manpower Manager", "/manpower/requirements")).json(); expect(mp.items.some((r: any) => r.id === manpower.manpowerId)).toBe(true);
    const smrs: any = await (await request("Procurement Manager", "/procurement/requisitions")).json(); expect(smrs.some((r: any) => r.id === material.materialId)).toBe(true);
    const fleet: any = await (await request("Fleet Manager", "/fleet/requisitions")).json(); expect(fleet.some((r: any) => r.id === equipment.id)).toBe(true);
    expect(await prisma.notification.count({ where: { role: { in: ["Manpower Manager", "Procurement Manager", "Fleet Manager"] } } })).toBe(3);
    expect((await request("Manpower Manager", `/manpower/requirements/${manpower.manpowerId}/approve`, {}, "POST")).status).toBe(200);
    const quote = { note: "Supplier quotation checked", items: [{ id: material.material.items[0].id, estimatedCost: 200 }] };
    expect((await request("Project Manager", `/procurement/requisitions/${material.materialId}/estimates`, quote, "PATCH")).status).toBe(403);
    const priced = await request("Procurement Manager", `/procurement/requisitions/${material.materialId}/estimates`, quote, "PATCH"); expect(priced.status).toBe(200); expect((await priced.json() as any).items[0].estimatedCost).toBe(200);
    expect((await request("Procurement Manager", `/procurement/requisitions/${material.materialId}/approve`, {}, "PATCH")).status).toBe(200);
    expect((await request("Procurement Manager", `/procurement/requisitions/${material.materialId}/create-po`, { supplierName: "Rebar supplier" }, "POST")).status).toBe(201);
    expect((await request("Procurement Manager", `/procurement/requisitions/${material.materialId}/estimates`, quote, "PATCH")).status).toBe(409);
    const commitment = await prisma.projectCost.findFirstOrThrow({ where: { sourceKey: material.material.code } });
    expect(commitment.estimatedCost).toBe(200); expect(commitment.actualCost).toBe(0);
    const po = await prisma.purchaseOrder.findFirstOrThrow({ where: { requisitionId: material.materialId }, include: { items: true } });
    expect((await request("Finance Manager", `/procurement/pos/${po.id}`, { status: "APPROVED" }, "PUT")).status).toBe(200);
    const receipt = await request("Procurement Manager", `/procurement/pos/${po.id}/grn`, { receivedBy: "Project receiver", items: [{ itemId: po.items[0].id, receivedQuantity: 1 }] }, "POST");
    expect(receipt.status, await receipt.clone().text()).toBe(201);
    const bill = await request("Finance Manager", "/procurement/vendor-bills", { poId: po.id, vendorBillNo: `BILL-${p.code}`, supplierName: "Rebar supplier", billItems: [{ poItemId: po.items[0].id, quantityBilled: 1, unitPrice: 200 }] }, "POST");
    expect(bill.status, await bill.clone().text()).toBe(201);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).actualCost).toBe(200);
    const tracked: any[] = await (await request("Project Manager", `/projects/${p.id}/requisitions`)).json();
    expect(tracked.find(r => r.id === manpower.id).status).toBe("APPROVED"); expect(tracked.find(r => r.id === material.id).status).toBe("PO_CREATED"); expect(tracked.find(r => r.id === material.id).material.purchaseOrders).toHaveLength(1);
    expect(tracked.find(r => r.id === material.id).workflow).toMatchObject({ phase: "AWAITING_SITE_ACCEPTANCE", fulfilmentPhase: "FULFILLED", owner: "Project site receiver", overdue: true });
    expect(tracked.find(r => r.id === material.id).workflow.lines[0]).toMatchObject({ requested: 1, fulfilled: 1, remaining: 0 });
    expect(tracked.find(r => r.id === equipment.id).workflow.owner).toBe("Fleet");
  });
  it("does not grant project requesters department approval/dispatch permissions or trust client project/status overrides", async () => {
    const p = await project(), other = await project();
    const blockedStage = await request("Project Manager", `/projects/${p.id}/requisitions`, payload("EQUIPMENT", other.stage.id), "POST", crypto.randomUUID()); expect(blockedStage.status).toBe(400);
    expect((await request("Viewer", `/projects/${p.id}/requisitions`, payload("EQUIPMENT"), "POST", crypto.randomUUID())).status).toBe(403);
    const r = await submit(p.id, "EQUIPMENT");
    expect((await request("Project Manager", `/fleet/requisitions/${r.id}/review`, { decision: "ACCEPTED", note: "Bypass" }, "POST")).status).toBe(403);
    expect((await request("Project Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: "none", itemIndex: 0, dailyRate: 1 }, "POST")).status).toBe(403);
    const native = await request("Project Manager", `/projects/${p.id}/requisitions`, { ...payload("MANPOWER"), client_id: other.client.id, contract_id: other.contract.id, status: "APPROVED" }, "POST", crypto.randomUUID());
    expect(native.status).toBe(201); const body: any = await native.json(); expect(body.manpower.client_id).toBe(p.client.id); expect(body.manpower.contract_id).toBe(p.contract.id); expect(body.manpower.status).toBe("PENDING_APPROVAL");
  });
  it("deduplicates retries and rejects altered payload reuse without duplicating native requests or notifications", async () => {
    const p = await project(), key = crypto.randomUUID(); const data = payload("MANPOWER");
    const first = await request("Project Manager", `/projects/${p.id}/requisitions`, data, "POST", key); expect(first.status).toBe(201); const one: any = await first.json();
    const replay = await request("Project Manager", `/projects/${p.id}/requisitions`, data, "POST", key); expect(replay.status).toBe(200); expect((await replay.json() as any).id).toBe(one.id);
    expect((await request("Project Manager", `/projects/${p.id}/requisitions`, { ...data, title: "Altered" }, "POST", key)).status).toBe(409);
    expect(await prisma.manpowerRequirement.count({ where: { project_id: p.id } })).toBe(1);
  });
  it("accepts and dispatches at a project rate; only approved usage becomes an actual expense, exactly once", async () => {
    const p = await project(), r = await submit(p.id, "EQUIPMENT", p.stage.id);
    const asset = await prisma.equipment.create({ data: { istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), code: "REQ-CRANE", name: "50 tonne crane", type: "Mobile Crane", dailyRate: 100 } });
    const dispatch = { itemIndex: 0, equipmentId: asset.id, dailyRate: 120 };
    expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, dispatch, "POST")).status).toBe(409);
    await accept(r.id);
    const sent = await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, dispatch, "POST"); expect(sent.status).toBe(200); const result: any = await sent.json(); expect(result.status).toBe("DISPATCHED"); expect(result.dispatches[0].estimatedCommitment).toBe(360); expect(result.dispatches[0].approvedActualCost).toBe(0);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).actualCost).toBe(0);
    expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, dispatch, "POST")).status).toBe(200); expect(await prisma.equipmentAssignment.count({ where: { equipmentId: asset.id } })).toBe(1);
    expect((await request("Fleet Manager", "/fleet/usage", { equipmentId: asset.id, projectId: "wrong-project", date: "2026-12-02", hoursUsed: 8 }, "POST")).status).toBe(400);
    const logged = await request("Fleet Manager", "/fleet/usage", { equipmentId: asset.id, date: "2026-12-02", hoursUsed: 8 }, "POST"); expect(logged.status).toBe(201); const usage: any = await logged.json(); expect(usage.cost).toBe(120); expect(usage.assignmentId).toBe(result.dispatches[0].assignmentId);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).actualCost).toBe(0);
    expect((await request("Project Manager", `/fleet/usage/${usage.id}`, { status: "APPROVED" }, "PUT")).status).toBe(403);
    const approved = await request("Finance Manager", `/fleet/usage/${usage.id}`, { status: "APPROVED" }, "PUT"); expect(approved.status, await approved.clone().text()).toBe(200);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: p.id } })).actualCost).toBe(120); expect((await prisma.stage.findUniqueOrThrow({ where: { id: p.stage.id } })).actEquipment).toBe(120);
    expect((await prisma.milestone.findUniqueOrThrow({ where: { id: p.stage.milestoneId } })).actualCost).toBe(120);
    expect((await request("Finance Manager", `/fleet/usage/${usage.id}`, { status: "APPROVED" }, "PUT")).status).toBe(200);
    expect(await prisma.projectCost.count({ where: { sourceKey: `FLEET-USAGE-${usage.id}` } })).toBe(1);
    expect((await request("Finance Manager", `/fleet/usage/${usage.id}`, { hoursUsed: 16, status: "APPROVED" }, "PUT")).status).toBe(409);
    const tracked: any[] = await (await request("Project Manager", `/projects/${p.id}/requisitions`)).json(); expect(tracked[0].dispatches[0].projectDailyRate).toBe(120); expect(tracked[0].dispatches[0].approvedActualCost).toBe(120);
  });
  it("handles rejection, partial dispatch and competing allocations without exceeding request quantity", async () => {
    const p = await project(); const r = await submit(p.id, "EQUIPMENT");
    expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/review`, { decision: "REJECTED", note: "No suitable asset available" }, "POST")).status).toBe(200);
    const asset = await prisma.equipment.create({ data: { istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), code: "REQ-COMPETE", name: "Available crane", type: "Crane", dailyRate: 80 } });
    expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: asset.id, itemIndex: 0, dailyRate: 80 }, "POST")).status).toBe(409);
    const one = await submit(p.id, "EQUIPMENT"), two = await submit(p.id, "EQUIPMENT"); await accept(one.id); await accept(two.id);
    const results = await Promise.all([one, two].map(record => request("Fleet Manager", `/fleet/requisitions/${record.id}/dispatch`, { equipmentId: asset.id, itemIndex: 0, dailyRate: 80 }, "POST")));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]); expect(await prisma.equipmentAssignment.count({ where: { equipmentId: asset.id, status: "ACTIVE" } })).toBe(1);
  });
  it("tracks partial equipment fulfilment and prevents over-dispatch", async () => {
    const p = await project(); const data = payload("EQUIPMENT"); data.items[0].quantity = 2;
    const response = await request("Project Manager", `/projects/${p.id}/requisitions`, data, "POST", crypto.randomUUID()); const r: any = await response.json(); await accept(r.id);
    const assets = [];
    for (let i = 0; i < 3; i++) assets.push(await prisma.equipment.create({ data: { istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), code: `REQ-PARTIAL-${i}`, name: "Crane", type: "Crane", dailyRate: 100 } }));
    const one = await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: assets[0].id, itemIndex: 0, dailyRate: 100 }, "POST"); expect((await one.json() as any).status).toBe("PARTIALLY_DISPATCHED");
    const two = await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: assets[1].id, itemIndex: 0, dailyRate: 100 }, "POST"); expect((await two.json() as any).status).toBe("DISPATCHED");
    expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: assets[2].id, itemIndex: 0, dailyRate: 100 }, "POST")).status).toBe(409);
    expect((await prisma.equipment.findUniqueOrThrow({ where: { id: assets[2].id } })).status).toBe("AVAILABLE");
  });
  it("rolls back usage approval if its project cost cannot be posted", async () => {
    const p = await project(), r = await submit(p.id, "EQUIPMENT"); await accept(r.id);
    const asset = await prisma.equipment.create({ data: { istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), code: "REQ-ROLLBACK", name: "Rollback asset", type: "Crane", dailyRate: 80 } });
    expect((await request("Fleet Manager", `/fleet/requisitions/${r.id}/dispatch`, { equipmentId: asset.id, itemIndex: 0, dailyRate: 80 }, "POST")).status).toBe(200);
    const logged = await request("Fleet Manager", "/fleet/usage", { equipmentId: asset.id, date: "2026-12-02", hoursUsed: 8 }, "POST"); const usage: any = await logged.json();
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_test_fleet_cost BEFORE INSERT ON ProjectCost WHEN NEW.sourceModule = 'FLEET' BEGIN SELECT abs(-9223372036854775808) /* test project cost failure */; END`);
    try { expect((await request("Finance Manager", `/fleet/usage/${usage.id}`, { status: "APPROVED" }, "PUT")).status).toBe(500); } finally { await prisma.$executeRawUnsafe('DROP TRIGGER fail_test_fleet_cost'); }
    expect((await prisma.equipmentUsage.findUniqueOrThrow({ where: { id: usage.id } })).status).toBe("SUBMITTED"); expect(await prisma.projectCost.count({ where: { sourceKey: `FLEET-USAGE-${usage.id}` } })).toBe(0);
  });
});
