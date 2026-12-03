import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'built-document-storage-fixture-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('built-document-storage');
});
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import jwt from 'jsonwebtoken';
import { prisma, JWT_SECRET } from './utils';
let child: ChildProcess, root: string, url: string, token: string, projectId: string, logs = '';
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'built-documents-files-'));
  const user = await prisma.user.create({ data: { email: 'built-documents@fixture.invalid', name: 'Project Manager', role: 'Project Manager', isActive: true, passwordHash: 'fixture' } });
  const project = await prisma.project.create({ data: { code: 'BUILT-DOCUMENT-PROJECT', title: 'Built document upload' } }); projectId = project.id;
  for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:project.id,userId:u.id,assignedBy:"TEST-EXPLICIT-ASSIGNMENT"}});

  token = `Bearer ${jwt.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, JWT_SECRET)}`;
  try { await fs.access('dist/server.cjs'); } catch { execFileSync('npm', ['run', 'build'], { stdio: 'pipe', env: process.env }); }
  const port = await new Promise<number>(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const port = (socket.address() as net.AddressInfo).port; socket.close(() => resolve(port)); }); });
  url = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['dist/server.cjs', '--host', '127.0.0.1', '--port', String(port)], { env: { ...process.env, NODE_ENV: 'test', AUTO_SEED: 'false', DOCUMENT_STORAGE_PROVIDER: 'filesystem', DOCUMENT_LOCAL_ROOT: root, GCM_ALLOW_EPHEMERAL_PREVIEW: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout!.on('data', data => { logs += data.toString(); }); child.stderr!.on('data', data => { logs += data.toString(); });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try { if ((await fetch(url + '/ready')).ok) return; } catch {}
    if (child.exitCode !== null) throw new Error('Built server exited: ' + logs);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Built server startup timeout: ' + logs);
}, 60000);
afterAll(async () => {
  if (child && child.exitCode === null) { const closed = new Promise<void>(resolve => child.once('exit', () => resolve())); child.kill('SIGTERM'); await Promise.race([closed, new Promise<void>(resolve => setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000))]); }
  await prisma.$disconnect(); fixture.cleanup(); if (root) await fs.rm(root, { recursive: true, force: true });
});
describe('built application document workflow', () => {
  it('authenticates before parsing and round-trips a file above the legacy JSON limit through actual server middleware', async () => {
    const unauthorized = await fetch(url + '/api/documents/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }); expect(unauthorized.status).toBe(401);
    const invalid = await fetch(url + '/api/documents/upload', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: token }, body: '{' }); expect(invalid.status).toBe(400);
    const content = 'Built document bytes. '.repeat(8000);
    const upload = await fetch(url + '/api/documents/upload', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: token }, body: JSON.stringify({ name: 'Site note.txt', entityType: 'Project', entityId: projectId, fileType: 'text/plain', content }) });
    expect(upload.status, await upload.clone().text()).toBe(201); const doc: any = await upload.json();
    const download = await fetch(url + doc.rawDownloadUrl, { headers: { Authorization: token } }); expect(download.status).toBe(200); expect(await download.text()).toBe(content); expect(download.headers.get('x-checksum-sha256')).toBe(doc.sha256Checksum);
  });
});
