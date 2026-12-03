import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import crypto from 'node:crypto';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'project-personnel-workspace-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('project-personnel-workspace');
});
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import projectsRouter from './routes/projects';
import manpowerRouter from './routes/manpower';
import fleetRouter from './routes/fleet';
let server: Server, base: string, n = 0;
const users: Record<string, any> = {};
async function call(role: string, path: string, body?: any, method = 'GET', key?: string) {
  const u = users[role]; const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role }, JWT_SECRET)}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, data: await r.json() as any };
}
async function setup(domain = 'COMPANY_EMPLOYEE') {
  const seq = ++n;
  const client = await prisma.client.create({ data: { code: `PW-C-${seq}`, name: 'Project client' } });
  const contract = await prisma.contract.create({ data: { code: `PW-CON-${seq}`, title: 'Project scope', clientId: client.id, value: 100000, status: 'ACTIVE' } });
  const project = await prisma.project.create({ data: { code: `PW-P-${seq}`, title: 'Project workspace', clientId: client.id, contractId: contract.id, status: 'ACTIVE' } });
  for (const role of ['Project Manager','Supervisor']) if (users[role]) await prisma.projectMembership.create({data:{userId:users[role].id,projectId:project.id,assignedBy:'EXPLICIT_TEST_FIXTURE'}});
  const worker = await prisma.worker.create({ data: { code: `PW-W-${seq}`, first_name: 'Person', last_name: String(seq), full_name: `Assigned Person ${seq}`, personnelDomain: domain, base_salary: 5000, iqama_number: `PRIVATE-${seq}`, iban: 'PRIVATE-IBAN', status: 'ACTIVE' } });
  const assigned = await call('Project Manager', `/projects/${project.id}/personnel`, { workerId: worker.id, startDate: '2026-11-01', endDate: '2026-12-31' }, 'POST');
  if (domain !== 'UNCLASSIFIED') expect(assigned.status, JSON.stringify(assigned.data)).toBe(201);
  return { project, worker, assignment: assigned.data, client, contract };
}
const time = (assignmentId: string, regularHours = 8) => ({ workDate: '2026-11-15', entries: [{ assignmentId, regularHours, overtimeHours: 1, notes: 'Site works' }] });
beforeAll(async () => {
  for (const role of ['Project Manager', 'Team Lead', 'Supervisor', 'Admin', 'Viewer', 'Fleet Manager', 'Manpower Manager', 'HR / Payroll']) users[role] = await prisma.user.create({ data: { role, name: role, email: `${role.replace(/\W/g, '')}@project-workspace.invalid`, passwordHash: 'fixture', isActive: true } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use('/projects', projectsRouter); app.use('/manpower', manpowerRouter); app.use('/fleet', fleetRouter);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('project personnel, timesheets and independent requisitions', () => {
  it('assigns company employees without exposing HR dossiers or changing monthly payroll', async () => {
    const { project, worker, assignment } = await setup();
    const roster = await call('Project Manager', `/projects/${project.id}/personnel`);
    expect(roster.status).toBe(200); expect(roster.data[0].worker.personnelDomain).toBe('COMPANY_EMPLOYEE');
    const text = JSON.stringify(roster.data); expect(text).not.toContain('PRIVATE'); expect(text).not.toContain('base_salary');
    const submitted = await call('Team Lead', `/projects/${project.id}/timesheets`, time(assignment.id), 'POST');
    expect(submitted.status, JSON.stringify(submitted.data)).toBe(201); expect(submitted.data[0].nativeTimesheetId).toBeNull();
    const approved = await call('Project Manager', `/projects/${project.id}/timesheets/${submitted.data[0].id}/review`, { status: 'APPROVED', note: 'Checked daily work' }, 'POST');
    expect(approved.status).toBe(200); expect(approved.data.status).toBe('APPROVED');
    expect(await prisma.payrollReadyRecord.count({ where: { worker_id: worker.id } })).toBe(0);
    expect(Number((await prisma.worker.findUniqueOrThrow({ where: { id: worker.id } })).base_salary)).toBe(5000);
    expect((await call('Team Lead', `/projects/${project.id}/timesheets`, time(assignment.id), 'POST')).status).toBe(201);
    expect(await prisma.projectTimeEntry.count({ where: { projectId: project.id } })).toBe(1);
    expect((await call('Team Lead', `/projects/${project.id}/timesheets`, time(assignment.id, 7), 'POST')).status).toBe(409);
  });
  it('enforces assignment scope, dates, hour limits and permissions', async () => {
    const a = await setup(), b = await setup();
    expect((await call('Viewer', `/projects/${a.project.id}/timesheets`, time(a.assignment.id), 'POST')).status).toBe(403);
    expect((await call('Viewer', `/projects/${a.project.id}/personnel/candidates`)).status).toBe(403);
    expect((await call('Project Manager', `/projects/${a.project.id}/timesheets`, time(b.assignment.id), 'POST')).status).toBe(400);
    expect((await call('Project Manager', `/projects/${a.project.id}/timesheets`, { ...time(a.assignment.id), workDate: '2026-10-01' }, 'POST')).status).toBe(409);
    expect((await call('Project Manager', `/projects/${a.project.id}/timesheets`, time(a.assignment.id, 24), 'POST')).status).toBe(400);
    expect((await call('Project Manager', `/projects/${a.project.id}/personnel`, { workerId: a.worker.id, startDate: '2026-11-10' }, 'POST')).status).toBe(409);
    const own = await call('Project Manager', `/projects/${a.project.id}/timesheets`, time(a.assignment.id), 'POST');
    expect((await call('Project Manager', `/projects/${a.project.id}/timesheets/${own.data[0].id}/review`, { status: 'APPROVED', note: 'Self approval' }, 'POST')).status).toBe(403);
    expect((await call('Admin', `/projects/${b.project.id}/timesheets/${own.data[0].id}/review`, { status: 'APPROVED', note: 'Wrong project' }, 'POST')).status).toBe(404);
    await prisma.project.update({ where: { id: b.project.id }, data: { status: 'CLOSED' } });
    expect((await call('Project Manager', `/projects/${b.project.id}/timesheets`, time(b.assignment.id), 'POST')).status).toBe(409);
  });
  it('requires reviewed personnel and enforces daily capacity across project assignments', async () => {
    const one = await setup(), two = await setup();
    const unclassified = await prisma.worker.create({ data: { code: 'PW-UNREVIEWED', first_name: 'Pending', last_name: 'Review', full_name: 'Pending Review', status: 'ACTIVE' } });
    expect((await call('Project Manager', `/projects/${one.project.id}/personnel`, { workerId: unclassified.id, startDate: '2026-11-01' }, 'POST')).status).toBe(404);
    const second = await call('Project Manager', `/projects/${two.project.id}/personnel`, { workerId: one.worker.id, startDate: '2026-11-01' }, 'POST'); expect(second.status).toBe(201);
    expect((await call('Project Manager', `/projects/${one.project.id}/timesheets`, time(one.assignment.id, 18), 'POST')).status).toBe(201);
    expect((await call('Project Manager', `/projects/${two.project.id}/timesheets`, time(second.data.id, 7), 'POST')).status).toBe(409);
    expect((await call('Project Manager', `/projects/${one.project.id}/timesheets`, { ...time(one.assignment.id), workDate: '2099-01-01' }, 'POST')).status).toBe(400);
  });
  it('resubmits rejected operational time without creating duplicate records or financial outputs', async () => {
    const { project, assignment, worker } = await setup();
    const sent = await call('Team Lead', `/projects/${project.id}/timesheets`, time(assignment.id), 'POST');
    const id = sent.data[0].id;
    expect((await call('Project Manager', `/projects/${project.id}/timesheets/${id}/review`, { status: 'REJECTED', note: 'Correct hours' }, 'POST')).status).toBe(200);
    const revised = await call('Team Lead', `/projects/${project.id}/timesheets`, time(assignment.id, 6), 'POST');
    expect(revised.status).toBe(201); expect(revised.data[0].id).toBe(id); expect(revised.data[0].status).toBe('SUBMITTED'); expect(revised.data[0].reviewedBy).toBeNull();
    expect(await prisma.projectTimeEntry.count({ where: { workerId: worker.id } })).toBe(1);
    expect(await prisma.payrollReadyRecord.count({ where: { worker_id: worker.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { entity: 'ProjectTimeEntry', entityId: id } })).toBe(3);
  });
  it('routes mobilized manpower project time into the native approval/payroll workflow and blocks a second source', async () => {
    const { project, worker, assignment, client, contract } = await setup('MANPOWER_WORKER');
    const req = await prisma.manpowerRequirement.create({ data: { code: 'PW-MP-REQ', project_id: project.id, client_id: client.id, contract_id: contract.id, request_title: 'Welders', request_date: new Date('2026-11-01'), required_start_date: new Date('2026-11-01'), requested_by: 'Fixture', status: 'ACTIVE' } });
    const line = await prisma.manpowerRequirementLine.create({ data: { code: 'PW-MP-LINE', manpower_requirement_id: req.id, trade: 'Welder', required_quantity: 1, start_date: new Date('2026-11-01') } });
    const group = await prisma.deploymentGroup.create({ data: { code: 'PW-MP-GROUP', manpower_requirement_id: req.id, client_id: client.id, contract_id: contract.id, project_id: project.id, name: 'Welders', start_date: new Date('2026-11-01'), created_by: 'Fixture', status: 'ACTIVE' } });
    await prisma.workerAssignment.update({ where: { id: assignment.id }, data: { manpower_requirement_id: req.id, manpower_requirement_line_id: line.id, deployment_group_id: group.id, status: 'MOBILIZED' } });
    await prisma.deploymentGroupWorker.create({ data: { code: 'PW-MP-MEMBER', manpower_requirement_id: req.id, manpower_requirement_line_id: line.id, deployment_group_id: group.id, worker_assignment_id: assignment.id, worker_id: worker.id, trade: 'Welder', start_date: new Date('2026-11-01'), added_by: 'Fixture', worker_regular_cost_rate: 20, worker_overtime_cost_rate: 30, client_regular_rate: 40, client_overtime_rate: 60 } });
    const submitted = await call('Project Manager', `/projects/${project.id}/timesheets`, time(assignment.id), 'POST');
    expect(submitted.status, JSON.stringify(submitted.data)).toBe(201); const nativeId = submitted.data[0].nativeTimesheetId; expect(nativeId).toBeTruthy();
    expect((await call('Admin', `/projects/${project.id}/timesheets/${submitted.data[0].id}/review`, { status: 'APPROVED', note: 'Bypass' }, 'POST')).status).toBe(409);
    const nativeLine = await prisma.groupTimesheetWorker.findFirstOrThrow({ where: { group_timesheet_id: nativeId } });
    const approved = await call('Manpower Manager', `/manpower/group-timesheets/${nativeId}/approve`, { status: 'APPROVED', workers: [{ id: nativeLine.id, approved_regular_hours: 6, approved_overtime_hours: 0 }] }, 'PUT');
    expect(approved.status, JSON.stringify(approved.data)).toBe(200);
    expect(await prisma.payrollReadyRecord.count({ where: { worker_id: worker.id } })).toBe(1);
    const projectTime = await call('Project Manager', `/projects/${project.id}/timesheets`);
    expect(projectTime.data[0].regularHours).toBe(8); expect(projectTime.data[0].nativeTimesheet.total_approved_regular_hours).toBe(6);
    const other = await prisma.groupTimesheet.create({ data: { code: 'PW-DUPLICATE', manpower_requirement_id: req.id, deployment_group_id: group.id, client_id: client.id, contract_id: contract.id, period_start: new Date('2026-11-15'), period_end: new Date('2026-11-16'), status: 'SUBMITTED', workers: { create: { worker_id: worker.id, regular_hours: 8 } } } });
    expect((await call('Manpower Manager', `/manpower/group-timesheets/${other.id}/approve`, { status: 'APPROVED' }, 'PUT')).status).toBe(409);
    expect(await prisma.payrollReadyRecord.count({ where: { worker_id: worker.id } })).toBe(1);
  });
  it('releases capacity for rejected department time without falsely confirming a retry', async () => {
    const first = await setup('MANPOWER_WORKER'), second = await setup();
    const req = await prisma.manpowerRequirement.create({ data: { code: 'PW-REJECTED-REQ', project_id: first.project.id, client_id: first.client.id, contract_id: first.contract.id, request_title: 'Rejected shift', request_date: new Date('2026-11-01'), required_start_date: new Date('2026-11-01'), requested_by: 'Fixture', status: 'ACTIVE' } });
    const native = await prisma.groupTimesheet.create({ data: { code: 'PW-REJECTED-TS', manpower_requirement_id: req.id, client_id: first.client.id, contract_id: first.contract.id, project_id: first.project.id, period_start: new Date('2026-11-15'), period_end: new Date('2026-11-15T23:59:59Z'), status: 'REJECTED' } });
    await prisma.projectTimeEntry.create({ data: { code: 'PW-REJECTED-TIME', projectId: first.project.id, assignmentId: first.assignment.id, workerId: first.worker.id, workDate: new Date('2026-11-15'), regularHours: 19, overtimeHours: 0, submittedById: users['Project Manager'].id, submittedBy: 'Fixture', nativeTimesheetId: native.id, status: 'SUBMITTED' } });
    const otherAssignment = await call('Project Manager', `/projects/${second.project.id}/personnel`, { workerId: first.worker.id, startDate: '2026-11-01' }, 'POST'); expect(otherAssignment.status).toBe(201);
    expect((await call('Project Manager', `/projects/${second.project.id}/timesheets`, time(otherAssignment.data.id), 'POST')).status).toBe(201);
    expect((await call('Project Manager', `/projects/${first.project.id}/timesheets`, time(first.assignment.id, 18), 'POST')).status).toBe(409);
    expect(await prisma.projectTimeEntry.count({ where: { workerId: first.worker.id } })).toBe(2);
  });
  it('keeps independent requests in the project, with manager approval and replay-safe partial fulfilment', async () => {
    const { project } = await setup();
    for (const kind of ['MANPOWER', 'EQUIPMENT', 'MATERIAL']) {
      const payload = { fulfilmentMode: 'PROJECT', kind, title: `Independent ${kind}`, startDate: '2026-11-15', endDate: '2026-11-20', items: [{ description: 'Project resource', quantity: 2, estimatedCost: 50 }] };
      const created = await call('Project Manager', `/projects/${project.id}/requisitions`, payload, 'POST', crypto.randomUUID());
      expect(created.status, JSON.stringify(created.data)).toBe(201); const record = created.data;
      expect(record.manpowerId).toBeNull(); expect(record.materialId).toBeNull(); expect(record.workflow.owner).toBe('Project Manager');
      if (kind === 'EQUIPMENT') expect((await call('Fleet Manager', '/fleet/requisitions')).data.some((item: any) => item.id === record.id)).toBe(false);
      const path = `/projects/${project.id}/requisitions/${record.id}`;
      expect((await call('Team Lead', path + '/review', { decision: 'APPROVED', note: 'Not manager' }, 'POST')).status).toBe(403);
      expect((await call('Project Manager', path + '/fulfil', { lines: [{ itemIndex: 0, quantity: 1 }], reference: 'DEL-1', note: 'Delivered' }, 'POST', crypto.randomUUID())).status).toBe(409);
      expect((await call('Project Manager', path + '/review', { decision: 'APPROVED', note: 'Project approved' }, 'POST')).status).toBe(200);
      const key = crypto.randomUUID(), body = { lines: [{ itemIndex: 0, quantity: 1 }], reference: 'DEL-1', note: 'Delivered' };
      const partial = await call('Project Manager', path + '/fulfil', body, 'POST', key); expect(partial.status).toBe(200); expect(partial.data.status).toBe('PARTIALLY_FULFILLED');
      const replay = await call('Project Manager', path + '/fulfil', body, 'POST', key); expect(replay.data.workflow.lines[0].fulfilled).toBe(1);
      expect((await call('Project Manager', path + '/fulfil', { ...body, reference: 'OTHER' }, 'POST', key)).status).toBe(409);
      expect((await call('Project Manager', path + '/fulfil', { ...body, lines: [{ itemIndex: 0, quantity: 2 }] }, 'POST', crypto.randomUUID())).status).toBe(409);
      const final = await call('Project Manager', path + '/fulfil', body, 'POST', crypto.randomUUID()); expect(final.data.status).toBe('FULFILLED');
    }
    expect(await prisma.projectCost.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.siteMaterialRequisition.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.manpowerRequirement.count({ where: { project_id: project.id } })).toBe(0);
  });

  it('allows supervisors to submit assigned personnel time without granting project management or approval', async () => {
    const { project, worker, assignment } = await setup();
    const sent = await call('Supervisor', `/projects/${project.id}/timesheets`, time(assignment.id), 'POST'); expect(sent.status).toBe(201);
    expect((await call('Supervisor', `/projects/${project.id}/personnel`, { workerId: worker.id, startDate: '2026-11-01' }, 'POST')).status).toBe(403);
    expect((await call('Supervisor', `/projects/${project.id}/timesheets/${sent.data[0].id}/review`, { status: 'APPROVED', note: 'Attempted approval' }, 'POST')).status).toBe(403);
  });

});
