import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'proposal-source-integrity-fixture-secret';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('proposal-source-integrity');
});
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import { prisma, authenticateToken, JWT_SECRET } from './utils';
import proposals from './routes/proposals';
let server: Server, url: string, sequence = 0;
const tokens: Record<string, string> = {};
async function update(id: string, body: any, role = 'Salesperson') {
  const response = await fetch(`${url}/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${tokens[role]}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as any };
}
async function setup(status = 'DRAFT') {
  const n = ++sequence;
  const a = await prisma.client.create({ data: { code: `SOURCE-A-${n}`, name: 'Client A', status: 'ACTIVE' } });
  const b = await prisma.client.create({ data: { code: `SOURCE-B-${n}`, name: 'Client B', status: 'ACTIVE' } });
  const old = await prisma.rfq.create({ data: { code: `SOURCE-OLD-${n}`, title: 'Original scope', clientId: a.id, status: 'Accepted' } });
  const sameClient = await prisma.rfq.create({ data: { code: `SOURCE-SAME-${n}`, title: 'Different scope', clientId: a.id, status: 'Accepted' } });
  const foreignClient = await prisma.rfq.create({ data: { code: `SOURCE-FOREIGN-${n}`, title: 'Other client scope', clientId: b.id, status: 'Accepted' } });
  const proposal = await prisma.proposal.create({ data: { code: `SOURCE-PROP-${n}`, title: 'Source protected proposal', value: 1000, clientId: a.id, rfqId: old.id, status } });
  return { proposal, a, b, old, sameClient, foreignClient };
}
beforeAll(async () => {
  for (const role of ['Salesperson', 'Sales Manager', 'Project Manager', 'Team Lead', 'Supervisor']) {
    const user = await prisma.user.create({ data: { name: role, role, email: `${role.replace(/\W/g, '')}@proposal-source.invalid`, passwordHash: 'fixture', isActive: true } });
    tokens[role] = jwt.sign({ id: user.id, name: user.name, role, email: user.email }, JWT_SECRET);
  }
  const app = express(); app.use(express.json()); app.use(authenticateToken); app.use(proposals);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); url = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('commercial proposal source integrity by role', () => {
  it('lets sales correct an untouched draft only when enquiry and client remain consistent', async () => {
    const { proposal, a, b, foreignClient, sameClient } = await setup();
    expect((await update(proposal.id, { rfqId: foreignClient.id })).status).toBe(400);
    expect((await update(proposal.id, { clientId: b.id })).status).toBe(400);
    expect((await update(proposal.id, { rfqId: sameClient.id })).status).toBe(200);
    const moved = await update(proposal.id, { rfqId: foreignClient.id, clientId: b.id }, 'Sales Manager'); expect(moved.status).toBe(200); expect(moved.body.clientId).toBe(b.id);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).clientId).not.toBe(a.id);
  });
  it('rejects unknown, malformed, declined and archived source selections without changing the proposal', async () => {
    const { proposal, b, foreignClient } = await setup();
    expect((await update(proposal.id, { rfqId: 'missing' })).status).toBe(404);
    expect((await update(proposal.id, { rfqId: null })).status).toBe(400);
    expect((await update(proposal.id, { rfqId: {} })).status).toBe(400);
    await prisma.client.update({ where: { id: b.id }, data: { status: 'ARCHIVED' } });
    expect((await update(proposal.id, { rfqId: foreignClient.id, clientId: b.id })).status).toBe(400);
    await prisma.client.update({ where: { id: b.id }, data: { status: 'ACTIVE' } });
    await prisma.rfq.update({ where: { id: foreignClient.id }, data: { status: 'Declined' } });
    expect((await update(proposal.id, { rfqId: foreignClient.id, clientId: b.id })).status).toBe(400);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).rfqId).toBe(proposal.rfqId);
  });
  it('locks source changes after approval activity and preserves approval evidence', async () => {
    const { proposal, sameClient } = await setup();
    const evidence = await prisma.proposalApproval.create({ data: { proposalId: proposal.id, approvalRole: 'Admin', approvalStatus: 'Approved', approvedBy: 'Existing approver' } });
    expect((await update(proposal.id, { rfqId: sameClient.id })).status).toBe(409);
    expect(await prisma.proposalApproval.findUnique({ where: { id: evidence.id } })).not.toBeNull();
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).rfqId).toBe(proposal.rfqId);
  });
  it('locks source changes after quotation or document-version activity', async () => {
    const first = await setup();
    await prisma.transactionHeader.create({ data: { code: 'SOURCE-QUOTE-LOCK', proposalId: first.proposal.id, rfqId: first.old.id, clientId: first.a.id, transactionType: 'PROPOSAL', subject: 'Costed quote', createdBy: 'Fixture' } });
    expect((await update(first.proposal.id, { rfqId: first.sameClient.id })).status).toBe(409);
    const second = await setup();
    await prisma.proposalVersion.create({ data: { proposalId: second.proposal.id, versionNumber: '1', revisionNumber: 0, fileDocumentId: 'fixture-version-file', uploadedBy: 'Fixture' } });
    expect((await update(second.proposal.id, { rfqId: second.sameClient.id })).status).toBe(409);
  });
  it('does not let a source-only edit bypass submitted or awarded commercial locks', async () => {
    for (const status of ['READY_FOR_SUBMISSION', 'SUBMITTED', 'WON', 'LOST']) {
      const { proposal, sameClient } = await setup(status);
      expect([400, 409]).toContain((await update(proposal.id, { rfqId: sameClient.id })).status);
      expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).rfqId).toBe(proposal.rfqId);
    }
  });
  it('keeps project managers, team leads and supervisors from editing commercial proposal sources', async () => {
    const { proposal, sameClient } = await setup();
    for (const role of ['Project Manager', 'Team Lead', 'Supervisor']) expect((await update(proposal.id, { rfqId: sameClient.id }, role)).status).toBe(403);
  });

  it('persists complete commercial details and requires fresh approval after scope changes', async () => {
    const { a, sameClient: old } = await setup();
    const payload = { title: 'Complete commercial offer', clientId: a.id, rfqId: old.id, value: 5000, targetMargin: 0, deliverables: 'Engineering and installation', notes: 'Delivery in two phases' };
    const response = await fetch(url + '/', { method: 'POST', headers: { Authorization: `Bearer ${tokens['Sales Manager']}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect(response.status).toBe(201); const proposal: any = await response.json();
    expect(await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).toMatchObject({ targetMargin: 0, deliverables: payload.deliverables, notes: payload.notes });
    expect((await update(proposal.id, { notes: 'Reviewed delivery notes', expectedUpdatedAt: proposal.updatedAt }, 'Sales Manager')).status).toBe(200);
    expect((await update(proposal.id, { deliverables: 'Stale overwrite', expectedUpdatedAt: proposal.updatedAt }, 'Sales Manager')).status).toBe(409);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).deliverables).toBe(payload.deliverables);
    expect((await update(proposal.id, { targetMargin: 101 }, 'Sales Manager')).status).toBe(400);
    expect((await update(proposal.id, { targetMargin: '20%' }, 'Sales Manager')).status).toBe(400);
    await prisma.proposal.update({ where: { id: proposal.id }, data: { status: 'APPROVED' } });
    await prisma.proposalApproval.create({ data: { proposalId: proposal.id, approvalRole: 'Admin', approvalStatus: 'Approved' } });
    expect((await update(proposal.id, { deliverables: 'Amended engineering scope', notes: 'New delivery sequence', targetMargin: 25 }, 'Sales Manager')).status).toBe(200);
    expect((await prisma.proposal.findUniqueOrThrow({ where: { id: proposal.id } })).status).toBe('INTERNAL_APPROVAL_PENDING');
    expect((await prisma.proposalApproval.findMany({ where: { proposalId: proposal.id } })).every(a => a.approvalStatus === 'Pending')).toBe(true);
    await prisma.proposal.update({ where: { id: proposal.id }, data: { status: 'SUBMITTED' } });
    expect((await update(proposal.id, { notes: 'Unapproved terms' }, 'Sales Manager')).status).toBe(400);
  });

});
