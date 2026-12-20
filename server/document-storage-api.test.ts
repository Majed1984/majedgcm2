// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'document-storage-api-test-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('document-storage-api');
});
import express from 'express';
import type { Server } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import documentsRouter from './routes/documents';
import { documentStorage } from './services/document-storage';
import { documentJson } from './lib/document-json';
let server: Server, url: string, root: string, project: any;
const users: Record<string, any> = {};
async function request(role: string, route: string, method = 'GET', body?: any) {
  const user = users[role];
  return fetch(url + route, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: user.id, email: user.email, name: user.name, role }, JWT_SECRET)}` }, body: body ? JSON.stringify(body) : undefined });
}
const payload = () => ({ name: 'Site specification.txt', entityType: 'Project', entityId: project.id, content: 'approved site specification', fileType: 'text/plain' });
async function upload(extra: any = {}) { const response = await request('Project Manager', '/upload', 'POST', { ...payload(), ...extra }); expect(response.status, await response.clone().text()).toBe(201); return response.json() as Promise<any>; }
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'document-storage-api-files-')); vi.stubEnv('DOCUMENT_LOCAL_ROOT', root); vi.stubEnv('DOCUMENT_STORAGE_PROVIDER', 'filesystem');
  for (const role of ['Admin', 'Project Manager', 'Viewer']) users[role] = await prisma.user.create({ data: { email: `${role.replace(/\W/g, '')}@documents.invalid`, role, name: role, passwordHash: 'fixture', isActive: true } });
  project = await prisma.project.create({ data: { code: 'DOC-PROJECT', title: 'Document project' } });

  for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:project.id,userId:u.id,assignedBy:"TEST-EXPLICIT-ASSIGNMENT"}});
  const app = express(); app.use(authenticateToken); app.use(documentJson); app.use(documentsRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); if (root) await fs.rm(root, { recursive: true, force: true }); });
describe('document storage HTTP lifecycle', () => {
  it('stores documents atomically, returns authenticated URLs without private pointers and honors explicit expiry', async () => {
    const doc = await upload({ entityId: project.code }); expect(doc.entityId).toBe(project.id); expect(doc.expiry).toBeNull(); expect(JSON.parse(doc.uploadMetadata).storagePath).toBeUndefined();
    const mirror = await prisma.projectDocument.findFirst({ where: { projectId: project.id, fileUrl: (await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).url } }); expect(mirror).not.toBeNull();
    const link: any = await (await request('Project Manager', `/${doc.id}/download`)).json(); expect(link.signedUrl).toBe(`/api/documents/${doc.id}/download?raw=true`); expect(JSON.stringify(link)).not.toContain('gcm-cloud-storage.internal');
    const raw = await request('Project Manager', `/${doc.id}/download?raw=true`); expect(raw.status).toBe(200); expect(await raw.text()).toBe(payload().content); expect(raw.headers.get('cache-control')).toBe('private, no-store'); expect(raw.headers.get('x-checksum-sha256')).toBe(doc.sha256Checksum);
    const expired = await upload({ expiry: '2020-01-01' }); expect((await request('Project Manager', `/${expired.id}/download?raw=true`)).status).toBe(410);
    const renamed = await request('Admin', `/${expired.id}`, 'PUT', { name: 'Renamed.txt' }); expect(renamed.status).toBe(200); expect((await renamed.json() as any).expiry).toBe(expired.expiry);
    expect((await request('Admin', `/${doc.id}`, 'PUT', { expiry: 'not-a-date' })).status).toBe(400);
    expect((await request('Viewer', '/upload', 'POST', payload())).status).toBe(403);
  });
  it('rejects invalid Base64, excessive files, invalid ownership and dates; accepts files above the old 100KB parser limit', async () => {
    for (const bad of [{ fileBase64: '%%%=' }, { entityId: {} }, { entityType: [] }, { name: {} }, { fileBase64: 'Zh==' }, { entityId: 'unknown-project' }, { expiry: '2026-02-31' }]) expect((await request('Project Manager', '/upload', 'POST', { ...payload(), ...bad })).status).toBe(400);
    expect((await request('Project Manager', '/upload', 'POST', { ...payload(), content: 'x'.repeat(10 * 1024 * 1024 + 1) })).status).toBe(413);
    const doc = await upload({ content: 'x'.repeat(150000) }); expect(doc.byteLength).toBe(150000);
    const encoded = await upload({ content: undefined, fileBase64: Buffer.alloc(1024 * 1024 + 3, 65).toString('base64') }); expect(encoded.byteLength).toBe(1024 * 1024 + 3);
  });
  it('compensates bytes and rolls back the document/mirror when audit posting fails', async () => {
    const filesBefore = (await fs.readdir(root)).sort(); const docsBefore = await prisma.document.count(); const mirrorsBefore = await prisma.projectDocument.count();
    await prisma.$executeRawUnsafe(`CREATE TRIGGER document_audit_failure BEFORE INSERT ON AuditLog WHEN NEW.action = 'document uploaded' BEGIN SELECT abs(-9223372036854775808) /* forced document audit failure */; END`);
    try { expect((await request('Project Manager', '/upload', 'POST', payload())).status).toBe(500); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER document_audit_failure'); }
    expect(await prisma.document.count()).toBe(docsBefore); expect(await prisma.projectDocument.count()).toBe(mirrorsBefore); expect((await fs.readdir(root)).sort()).toEqual(filesBefore);
  });
  it('marks failed object cleanup durably, blocks all ordinary access and permits an authorized retry', async () => {
    const doc = await upload(); const remove = vi.spyOn(documentStorage, 'remove').mockRejectedValueOnce(new Error('storage unavailable'));
    const result = await request('Admin', `/${doc.id}`, 'DELETE'); expect(result.status).toBe(202); expect((await result.json() as any).deletionPending).toBe(true);
    expect(await prisma.projectDocument.count({ where: { projectId: project.id, fileUrl: `/api/documents/${doc.code}/download?raw=true` } })).toBe(0);
    expect((await request('Admin', `/${doc.id}/download?raw=true`)).status).toBe(404); expect((await request('Admin', `/${doc.id}`)).status).toBe(404);
    expect((await (await request('Admin', '/')).json() as any[]).some(row => row.id === doc.id)).toBe(false);
    expect((await (await request('Admin', `/Project/${project.id}`)).json() as any[]).some(row => row.id === doc.id)).toBe(false);
    expect((await request('Viewer', '/?deletionState=PENDING')).status).toBe(403);
    expect((await (await request('Admin', '/?deletionState=PENDING')).json() as any[]).map(row => row.id)).toContain(doc.id);
    remove.mockRestore(); expect((await request('Admin', `/${doc.id}`, 'DELETE')).status).toBe(200); expect(await prisma.document.findUnique({ where: { id: doc.id } })).toBeNull();
  });
  it('retains original bytes when deletion audit cannot be committed', async () => {
    const doc = await upload();
    await prisma.$executeRawUnsafe(`CREATE TRIGGER document_delete_audit_failure BEFORE INSERT ON AuditLog WHEN NEW.action = 'DELETE_REQUESTED' BEGIN SELECT abs(-9223372036854775808) /* forced deletion audit failure */; END`);
    try { expect((await request('Admin', `/${doc.id}`, 'DELETE')).status).toBe(500); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER document_delete_audit_failure'); }
    expect((await request('Project Manager', `/${doc.id}/download?raw=true`)).status).toBe(200);
  });
  it('reports missing/corrupt bytes as an error rather than returning a successful placeholder link', async () => {
    const doc = await upload(); const stored = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } }); const metadata = JSON.parse(stored.uploadMetadata!);
    await fs.writeFile(metadata.storagePath, 'tampered'); const unavailable = await request('Admin', `/${doc.id}/download?raw=true`);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({ error: "Document storage is unavailable. Try again later.", requestId: expect.any(String) });
    await fs.unlink(metadata.storagePath); expect((await request('Admin', `/${doc.id}/download?raw=true`)).status).toBe(404);
  });
});

it('records authorized edits, mirrors project names and respects a configured retention window',async()=>{
  const doc=await upload();
  const edited=await request('Admin','/'+doc.id,'PUT',{name:'Drawing revision.txt'});
  expect(edited.status).toBe(200);
  const mirror=await prisma.projectDocument.findFirst({where:{projectId:project.id,title:'Drawing revision.txt'}});
  expect(mirror).not.toBeNull();
  const detail:any=await (await request('Admin','/'+doc.id)).json();
  expect(detail.revisions.map((r:any)=>r.action)).toContain('edit');
  expect(detail.revisions.every((r:any)=>!('details' in r))).toBe(true);
  vi.stubEnv('DOCUMENT_RETENTION_DAYS','30');
  try {
    const deletion=await request('Admin','/'+doc.id,'DELETE');
    expect(deletion.status).toBe(409);
    expect(await deletion.json()).toMatchObject({code:'DOCUMENT_RETAINED'});
    expect((await request('Admin','/'+doc.id+'/download?raw=true')).status).toBe(200);
  } finally {vi.unstubAllEnvs()}
});
