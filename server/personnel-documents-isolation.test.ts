import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = "personnel-documents-secret-for-tests-2026";
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("personnel-documents");
});
import express from "express";
import type { Server } from "node:http";
import fs from "node:fs";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken, JWT_SECRET } from "./utils";
import documentsRouter from "./routes/documents";
let server: Server, url: string;
const people: Record<string, any> = {}, users: Record<string, any> = {}, docs: Record<string, any> = {};
const uploaded: string[] = [];
async function request(role: string, path: string, method = "GET", body?: any) {
  return fetch(url + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt.sign({ id: users[role].id, email: users[role].email, role }, JWT_SECRET)}` }, body: body ? JSON.stringify(body) : undefined });
}
beforeAll(async () => {
  for (const role of ["HR / Payroll", "Manpower Manager", "Viewer", "Admin"]) users[role] = await prisma.user.create({ data: { role, email: `${role.replace(/\W/g, "")}@docs.invalid`, name: role, passwordHash: "not-a-password", isActive: true } });
  for (const [key, domain] of [["company", "COMPANY_EMPLOYEE"], ["freelance", "MANPOWER_WORKER"], ["review", null]] as const) {
    people[key] = await prisma.worker.create({ data: { code: key, first_name: key, last_name: "Person", full_name: key + " Person", personnelDomain: domain } });
    docs[key] = await prisma.document.create({ data: { code: `DOC-${key}`, name: "employee contract.pdf", entityType: "Worker", entityId: people[key].id } });
  }
  docs.generic = await prisma.document.create({ data: { code: "DOC-generic", name: "General file", entityType: "General", entityId: "general" } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(documentsRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { for (const file of uploaded) if (fs.existsSync(file)) fs.unlinkSync(file); if (server) await new Promise<void>(r => server.close(() => r())); await prisma.$disconnect(); fixture.cleanup(); });
describe("Separated personnel files", () => {
  it("protects lists, direct IDs and download links by actual personnel domain", async () => {
    expect((await request("Manpower Manager", `/${docs.company.id}`)).status).toBe(403);
    expect((await request("Manpower Manager", `/${docs.company.id}/download`)).status).toBe(403);
    expect((await request("Viewer", `/${docs.company.id}`)).status).toBe(403);
    expect((await request("HR / Payroll", `/${docs.company.id}`)).status).toBe(200);
    expect((await request("HR / Payroll", `/${docs.freelance.id}`)).status).toBe(403);
    expect(await (await request("Manpower Manager", `/Worker/${people.company.id}`)).json()).toEqual([]);
    expect(await (await request("Viewer", `/Worker/${people.company.id}`)).json()).toEqual([]);
    expect((await (await request("HR / Payroll", `/Worker/${people.company.id}`)).json() as any[]).map(d => d.id)).toContain(docs.company.id);
    const listed: any[] = await (await request("Manpower Manager", "/")).json();
    expect(listed.map(d => d.id)).toContain(docs.freelance.id);
    expect(listed.map(d => d.id)).not.toContain(docs.company.id);
    expect(listed.map(d => d.id)).not.toContain(docs.review.id);
    const hr: any[] = await (await request("HR / Payroll", "/")).json();
    expect(new Set(hr.map(d => d.id))).toEqual(new Set([docs.company.id, docs.review.id]));
  });
  it("allows HR employee file upload but rejects cross-domain and unreviewed uploads", async () => {
    const payload = { name: "Employment contract.pdf", content: "test document bytes", entityType: "HREmployee", entityId: people.company.id };
    expect((await request("Manpower Manager", "/upload", "POST", payload)).status).toBe(403);
    expect((await request("HR / Payroll", "/upload", "POST", { ...payload, entityId: people.review.id })).status).toBe(403);
    expect((await request("HR / Payroll", "/upload", "POST", { ...payload, entityType: "General", entityId: "general" })).status).toBe(403);
    const result = await request("HR / Payroll", "/upload", "POST", payload);
    expect(result.status).toBe(201); const body: any = await result.json();
    expect(JSON.parse(body.uploadMetadata).storagePath).toBeUndefined();
    uploaded.push(JSON.parse((await prisma.document.findUniqueOrThrow({ where: { id: body.id } })).uploadMetadata!).storagePath);
    expect((await request("HR / Payroll", `/${body.id}/download?raw=true`)).status).toBe(200);
    expect((await request("Manpower Manager", `/${body.id}/download?raw=true`)).status).toBe(403);
  });
  it("prevents even authorized editors from reassigning file ownership", async () => {
    const response = await request("Admin", `/${docs.company.id}`, "PUT", { entityType: "Worker", entityId: people.freelance.id });
    expect(response.status).toBe(409);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: docs.company.id } })).entityId).toBe(people.company.id);
  });
});
