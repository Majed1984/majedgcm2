import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'proposal-approval-full-review-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('proposal-approval-review');
});
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import proposals from './routes/proposals';
let server: Server, base: string, sequence = 0;
const users: Record<string, any> = {};
async function approval(id: string, role: string, approvalRole: string, body: any = {}) {
  const user = users[role];
  return fetch(`${base}/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ id: user.id, email: user.email, role, name: user.name }, JWT_SECRET)}` }, body: JSON.stringify({ approvalRole, status: 'Approved', ...body }) });
}
async function setup() {
  const n = ++sequence;
  const client = await prisma.client.create({ data: { code: `APR-C-${n}`, name: 'Approval review client' } });
  const rfq = await prisma.rfq.create({ data: { code: `APR-R-${n}`, clientId: client.id, title: 'Review enquiry', status: 'Accepted' } });
  return prisma.proposal.create({ data: { code: `APR-P-${n}`, clientId: client.id, rfqId: rfq.id, title: 'Original reviewed scope', value: 1000, status: 'PENDING_APPROVAL', approvals: { create: [{ approvalRole: 'Admin' }, { approvalRole: 'Team Lead' }] } }, include: { approvals: true } });
}
beforeAll(async () => {
  for (const role of ['Admin', 'Team Lead', 'Viewer', 'Salesperson']) users[role] = await prisma.user.create({ data: { email: `${role.replace(/\W/g, '')}@approval-review.invalid`, name: role, role, passwordHash: 'fixture', isActive: true } });
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(proposals);
  server = await new Promise<Server>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('Proposal approval integrity across reviewed versions and roles', () => {
  it('rejects unsupported legacy slots even when a pending record exists', async () => {
    const proposal = await setup();
    const legacy = await prisma.proposalApproval.create({ data: { proposalId: proposal.id, approvalRole: 'Legacy Reviewer', approvalStatus: 'Pending' } });
    expect((await approval(proposal.id, 'Viewer', 'Legacy Reviewer')).status).toBe(403);
    expect((await approval(proposal.id, 'Admin', 'Legacy Reviewer')).status).toBe(400);
    expect((await prisma.proposalApproval.findUniqueOrThrow({ where: { id: legacy.id } })).approvalStatus).toBe('Pending');
  });
  it('rejects approval of a version that changed after the approver loaded it', async () => {
    const proposal = await setup();
    await prisma.proposal.update({ where: { id: proposal.id }, data: { title: 'Changed commercial scope', updatedAt: new Date(proposal.updatedAt.getTime() + 1000) } });
    expect((await approval(proposal.id, 'Admin', 'Admin', { expectedUpdatedAt: proposal.updatedAt.toISOString() })).status).toBe(409);
    expect(await prisma.proposalApproval.count({ where: { proposalId: proposal.id, approvalStatus: 'Approved' } })).toBe(0);
  });
  it('supports distinct approvers and binds both approvals to the current revision', async () => {
    const proposal = await setup();
    expect((await approval(proposal.id, 'Admin', 'Admin')).status).toBe(200);
    expect((await approval(proposal.id, 'Admin', 'Team Lead')).status).toBe(403);
    expect((await approval(proposal.id, 'Team Lead', 'Team Lead')).status).toBe(200);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe('READY_FOR_SUBMISSION');
  });
});
