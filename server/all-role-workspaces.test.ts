import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'all-role-workspace-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('all-role-workspaces');
});
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import { ROLES } from '../src/lib/erp-engines';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import projects from './routes/projects';
import hr from './routes/hr-portal';
let server: Server, base: string, projectId: string, employeeId: string;
const users: Record<string, any> = {};
const executive = ['MD / Executive Director', 'Admin', 'System Admin'];
const projectReaders = [...executive, 'Project Manager', 'Team Lead', 'Supervisor', 'Manpower Manager', 'Fleet Manager', 'Procurement Manager', 'Finance Manager', 'Reports User', 'Viewer'];
const projectEditors = [...executive, 'Project Manager', 'Team Lead'];
const projectApprovers = [...executive, 'Project Manager'];
const hrManagers = [...executive, 'HR / Payroll'];
async function request(role: string, path: string, method = 'GET') {
  const u = users[role];
  return fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: u.id, name: u.name, email: u.email, role }, JWT_SECRET)}` }, ...(method === 'POST' ? { body: '{}' } : {}) });
}
beforeAll(async () => {
  for (const role of ROLES) users[role] = await prisma.user.create({ data: { role, name: `Role reviewer ${role}`, email: `role.${ROLES.indexOf(role)}@workspace.invalid`, passwordHash: 'fixture', isActive: true } });
  const project = await prisma.project.create({ data: { code: 'ROLE-WORKSPACE', title: 'Role acceptance project', status: 'ACTIVE' } }); projectId = project.id;
  for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:project.id,userId:u.id,assignedBy:"TEST-EXPLICIT-ASSIGNMENT"}});

  const employee = await prisma.worker.create({ data: { code: 'ROLE-EMPLOYEE', first_name: 'Role', last_name: 'Employee', full_name: 'Role Employee', personnelDomain: 'COMPANY_EMPLOYEE', status: 'ACTIVE', userId: users.Viewer.id, base_salary: 12345, iban: 'PRIVATE-ROLE-IBAN' } }); employeeId = employee.id;
  await prisma.workerAssignment.create({ data: { code: 'ROLE-ASSIGNMENT', worker_id: employee.id, projectId, project_id: projectId, status: 'ACTIVE', start_date: new Date('2026-01-01') } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use('/projects', projects); app.use('/hr', hr);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('All 17 roles: project and HR workspace acceptance boundaries', () => {
  it.each(ROLES)('%s sees only authorized workspaces and cannot bypass approval through project APIs', async role => {
    for (const path of ['/personnel', '/timesheets', '/requisitions']) {
      const response = await request(role, `/projects/${projectId}${path}`);
      expect(response.status, role + path).toBe(projectReaders.includes(role) ? 200 : 403);
      if (path === '/personnel' && response.status === 200) {
        const text = await response.text(); expect(text).not.toContain('12345'); expect(text).not.toContain('PRIVATE-ROLE-IBAN'); expect(text).not.toContain('base_salary');
      }
    }
    expect((await request(role, `/projects/${projectId}/personnel/candidates`)).status).toBe(projectEditors.includes(role) ? 200 : 403);
    expect((await request(role, `/projects/${projectId}/timesheets`, 'POST')).status).toBe([...projectEditors, 'Supervisor'].includes(role) ? 400 : 403);
    expect((await request(role, `/projects/${projectId}/requisitions/missing/review`, 'POST')).status).toBe(projectApprovers.includes(role) ? 400 : 403);
    expect((await request(role, '/hr/contracts')).status).toBe(hrManagers.includes(role) ? 200 : 403);
    const self = await request(role, '/hr/portal/me'); expect(self.status).toBe(200);
    const payload: any = await self.json();
    if (role === 'Viewer') expect(payload.worker.id).toBe(employeeId); else expect(payload.linked).toBe(false);
  });
});
