import { sendRouteError } from "../lib/http-runtime";
import { pagedList, listSearch } from "../lib/paged-list";
import express from 'express';
import { prisma, withSerializableTransaction, logAudit } from '../utils';
export const projectMembershipsRouter = express.Router();
projectMembershipsRouter.use('/:projectId/access', (req, res, next) => {
  if (!['Admin','System Admin','MD / Executive Director'].includes((req as any).user?.role)) return res.status(403).json({ error: 'Project access administration required.' });
  next();
});
projectMembershipsRouter.get('/:projectId/access', async (req, res) => {
  if (!await prisma.project.findUnique({ where: { id: req.params.projectId }, select: { id: true } })) return res.status(404).json({ error: 'Project not found.' });
  const [members, candidates] = await Promise.all([
    pagedList(req,res,prisma.projectMembership,{ where: { projectId: req.params.projectId }, include: { user: { select: { id: true, name: true, role: true, isActive: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.user.findMany({ where: { isActive: true, role: { in: ['Project Manager','Supervisor'] }, ...(listSearch(req)?{OR:[{name:{contains:listSearch(req)}},{email:{contains:listSearch(req)}}]}:{}) }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' }, take: 100 }),
  ]);
  res.json({ members, candidates, candidatesMayHaveMore: candidates.length===100 });
});
const memberFail = (res: express.Response, e: any) => sendRouteError(res, res.req, e, e?.httpStatus, 'Unable to process project access.', () => ({ error: e?.httpStatus ? e.message : 'Unable to process project access.' }));
const memberFault = (message: string, httpStatus: number) => Object.assign(new Error(message), { httpStatus });
projectMembershipsRouter.put('/:projectId/access/:userId', async (req, res) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!note) return res.status(400).json({ error: 'An assignment reason is required.' });
    if (!await prisma.project.findUnique({ where: { id: req.params.projectId }, select: { id: true } })) return res.status(404).json({ error: 'Project not found.' });
    const user = await prisma.user.findFirst({ where: { id: req.params.userId, isActive: true, role: { in: ['Project Manager','Supervisor'] } } });
    if (!user) return res.status(400).json({ error: 'Choose an active project manager or supervisor.' });
    const member = await withSerializableTransaction(async tx => {
      const result = await tx.projectMembership.upsert({ where: { userId_projectId: { userId: user.id, projectId: req.params.projectId } }, create: { userId: user.id, projectId: req.params.projectId, assignedBy: (req as any).user.id }, update: {} });
      await logAudit('GRANT_PROJECT_ACCESS', 'Project', req.params.projectId, `Granted assigned-project access to user ${user.id}: ${note}`, (req as any).user, tx);
      return result;
    }); res.json(member);
  } catch (e) { memberFail(res, e); }
});
projectMembershipsRouter.delete('/:projectId/access/:userId', async (req, res) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!note) return res.status(400).json({ error: 'A revocation reason is required.' });
    if (!await prisma.project.findUnique({ where: { id: req.params.projectId }, select: { id: true } })) return res.status(404).json({ error: 'Project not found.' });
    const target = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true, role: true } });
    await withSerializableTransaction(async tx => {
      const removed = await tx.projectMembership.deleteMany({ where: { userId: req.params.userId, projectId: req.params.projectId } });
      if (!removed.count) throw memberFault('Project access assignment not found.', 404);
      await logAudit('REVOKE_PROJECT_ACCESS', 'Project', req.params.projectId, `Revoked assigned-project access from user ${target?.id || req.params.userId}${target?.role ? ` (role ${target.role})` : ''}: ${note}`, (req as any).user, tx);
    }); res.json({ revoked: true });
  } catch (e) { memberFail(res, e); }
});
