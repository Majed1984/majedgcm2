import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "manpower-personnel-domain-secret-for-tests-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("personnel-manpower");
});
import express from "express";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import manpowerRouter from "./routes/manpower";
let server: Server, url: string, user: any;
const people: Record<string, any> = {};
async function request(path: string, method = "GET", body?: any) {
  return fetch(url + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET)}` }, body: body ? JSON.stringify(body) : undefined });
}
beforeAll(async () => {
  user = await prisma.user.create({ data: { role: "Manpower Manager", email: "specialist@personnel.invalid", name: "Specialist", passwordHash: "not-a-password", isActive: true } });
  for (const [key, domain] of [["company", "COMPANY_EMPLOYEE"], ["freelance", "MANPOWER_WORKER"], ["review", null]] as const) people[key] = await prisma.worker.create({ data: { code: key, first_name: key, last_name: "Person", full_name: key + " Person", personnelDomain: domain } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(manpowerRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(r => server.close(() => r())); await prisma.$disconnect(); fixture.cleanup(); });
describe("Manpower personnel boundary", () => {
  it("excludes company employees and unreviewed workers from list, direct profiles and certifications", async () => {
    const body: any = await (await request("/workers")).json();
    const rows = Array.isArray(body) ? body : body.items || body.workers || body.data;
    expect(rows.map((w: any) => w.id)).toEqual([people.freelance.id]);
    for (const key of ["company", "review"]) {
      expect((await request(`/workers/${people[key].id}`)).status).toBe(404);
      expect((await request(`/workers/${people[key].id}/certifications`)).status).toBe(404);
      expect((await request(`/workers/${people[key].id}`, "PUT", { phone: "999" })).status).toBe(404);
      expect((await prisma.worker.findUniqueOrThrow({ where: { id: people[key].id } })).phone).toBeNull();
    }
    expect((await request(`/workers/${people.freelance.id}`)).status).toBe(200);
  });
  it("rejects cross-domain assignment and bulk reservation before changes are made", async () => {
    for (const key of ["company", "review"]) {
      expect((await request("/assignments", "POST", { worker_id: people[key].id })).status).toBe(409);
      expect((await request("/requirements/unused/workers/reserve", "POST", { worker_ids: [people[key].id] })).status).toBe(409);
    }
    expect(await prisma.workerAssignment.count()).toBe(0);
  });
  it("retains historical assignment identity without exposing a company employee dossier", async () => {
    await prisma.worker.update({ where: { id: people.company.id }, data: { phone: "PRIVATE-PHONE", passport_number: "PRIVATE-PASSPORT", iban: "PRIVATE-IBAN" } });
    const assignment = await prisma.workerAssignment.create({ data: { code: "HISTORICAL-COMPANY", worker_id: people.company.id, status: "COMPLETED", start_date: new Date() } });
    const response = await request(`/assignments/${assignment.id}`);
    expect(response.status).toBe(200); const body: any = await response.json();
    expect(body.worker.id).toBe(people.company.id); expect(body.worker.historicalRecord).toBe(true);
    expect(body.worker.phone).toBeUndefined(); expect(body.worker.passport_number).toBeUndefined(); expect(body.worker.iban).toBeUndefined();
  });
  it("forces new manpower registrations into the manpower registry despite domain overrides", async () => {
    const response = await request("/workers", "POST", { code: "NEW-HOURLY", first_name: "New", last_name: "Hourly", personnelDomain: "COMPANY_EMPLOYEE", hourly_rate: 50 });
    expect(response.status).toBe(201); const worker: any = await response.json();
    const stored = await prisma.worker.findUniqueOrThrow({ where: { id: worker.id } });
    expect(stored.personnelDomain).toBe("MANPOWER_WORKER"); expect(stored.employmentType).toBe("FREELANCER");
  });
});

it("keeps administrative salaries and unreviewed personnel out of manpower bench analytics", async()=>{
  await prisma.worker.update({where:{id:people.company.id},data:{base_salary:99999}});
  await prisma.worker.update({where:{id:people.review.id},data:{base_salary:77777}});
  await prisma.worker.update({where:{id:people.freelance.id},data:{base_salary:100}});
  const original=user;user=await prisma.user.create({data:{role:"Admin",email:"analytics-domain@fixture.invalid",name:"Domain reviewer",passwordHash:"fixture",isActive:true}});
  try{const r=await request("/analytics/margin");expect(r.status).toBe(200);const body:any=await r.json();expect(body.summary.activeWorkforce).toBe(2);expect(body.summary.monthlyBenchCost).toBe(8900);expect(body.estimateNotice).toContain("Planning estimates");}finally{user=original;}
});
