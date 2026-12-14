import { projectFinancialBlockers, projectFinancialSignature, projectSettlementSnapshot, transferableProjectBalances, blocksProjectFinancialClose } from '../services/project-financial-close';
import { projectRequestProgress } from '../services/project-request-progress';
import { computeProjectLifecycleSummary } from '../services/project-lifecycle';
import express from 'express';
import crypto from 'node:crypto';
import { prisma, withSerializableTransaction, hasPermission, logAudit, maskEntity, shouldMask } from '../utils';
import { assertProjectDependencies, projectPlanSignature, rollupProgress, finiteNumber, validDate, lockProject, projectFault, projectError, terminalProject } from '../services/project-controls';
export const projectControlsRouter = express.Router();
const approvalKinds = ['BASELINE', 'PROGRESS_REPORT', 'HANDOVER', 'FINANCIAL_CLOSE'];
const kinds = [...approvalKinds, 'CHARTER', 'STAKEHOLDER', 'FORECAST', 'RISK', 'QUALITY_ISSUE', 'DEPENDENCY', 'SETTLEMENT', 'LESSONS_LEARNED'];
function controlForRole(record: any, role: string) {
  const financial = ['BASELINE', 'FORECAST', 'FINANCIAL_CLOSE', 'SETTLEMENT'].includes(record.kind);
  if(financial && shouldMask(role, 'projects')) return { ...record, title: 'Restricted project financial control', description: 'Financial review is available to authorized roles.', reference: null, amount: null, payload: '{}' };
  let payload: any = {}; try { payload = JSON.parse(record.payload); } catch { }
  const safe = maskEntity({ ...record, payload: undefined }, role);
  return { ...safe, payload: JSON.stringify(maskEntity(payload, role)), ...(['BASELINE', 'FORECAST'].includes(record.kind) ? { estimatedCost: record.amount } : {}) };
}

async function blockers(db: any, p: any) {
  const [resources, time, nativeTime, usage, claims, changes, equipment, assignments, issues, handovers, baselines, unbilled, invoices] = await Promise.all([
    db.projectRequisition.findMany({ where: { projectId: p.id, status: { notIn: ['CLOSED', 'CANCELLED', 'REJECTED'] } }, include: { manpower: { include: { lines: true } }, material: { include: { items: true, purchaseOrders: { include: { items: true } } } }, dispatches: { include: { assignment: true } } } }),
    db.projectTimeEntry.count({ where: { projectId: p.id, status: 'SUBMITTED', nativeTimesheetId: null } }),
    db.groupTimesheet.count({ where: { project_id: p.id, status: { in: ['DRAFT', 'SUBMITTED', 'PENDING_APPROVAL'] } } }),
    db.equipmentUsage.count({ where: { assignment: { projectId: p.id }, status: { notIn: ['APPROVED', 'INVOICE_READY', 'INVOICED', 'REJECTED'] } } }),
    db.invoiceRequest.count({ where: { projectId: p.id, status: 'PENDING' } }),
    db.projectAmendment.count({ where: { projectId: p.id, status: 'PENDING' } }),
    db.equipmentAssignment.count({ where: { projectId: p.id, status: { notIn: ['RETURNED', 'CANCELLED', 'COMPLETED'] } } }),
    db.workerAssignment.count({ where: { OR: [{ projectId: p.id }, { project_id: p.id }], status: { in: ['ACTIVE', 'MOBILIZED', 'DEPLOYED', 'RESERVED', 'PENDING'] } } }),
    db.projectControlRecord.count({ where: { projectId: p.id, kind: { in: ['RISK', 'QUALITY_ISSUE'] }, status: { in: ['OPEN', 'SUBMITTED'] } } }),
    db.projectControlRecord.count({ where: { projectId: p.id, kind: 'HANDOVER', status: 'APPROVED' } }),
    db.projectControlRecord.count({ where: { projectId: p.id, kind: 'BASELINE', status: 'APPROVED' } }),
    db.invoiceRequest.count({ where: { projectId: p.id, status: 'APPROVED' } }),
    db.financeInvoice.count({ where: { status: { notIn: ['PAID', 'CANCELLED'] }, OR: [{ request: { projectId: p.id } }, { groupTimesheet: { project_id: p.id } }, { readyRecords: { some: { OR: [{ projectId: p.id }, { project_id: p.id }] } } }] } }),
  ]);
  let requests = 0, financialRequests = 0;
  for(const resource of resources) { try { const phase = projectRequestProgress(resource).phase; if(!['CLOSED', 'CANCELLED', 'REJECTED'].includes(phase)) financialRequests++; if(!['CLOSED', 'CANCELLED', 'REJECTED', 'AWAITING_FINANCE_CLOSURE'].includes(phase)) requests++; } catch { requests++; financialRequests++; } }
  return { requests, time: time + nativeTime + usage, claims, changes, equipment, assignments, issues, handovers, baselines, financialRequests, unbilled, invoices };
}
export async function projectReadiness(db: any, projectId: string) {
  const p = await db.project.findUnique({ where: { id: projectId } }); if(!p) throw projectFault('Project not found.', 404);
  const counts = await blockers(db, p);
  const baseline = await db.projectControlRecord.findFirst({ where: { projectId, kind: 'BASELINE', status: 'APPROVED' } });
  const planMatches = !!baseline && JSON.parse(baseline.payload).approvedPlanSignature === projectPlanSignature(await db.milestone.findMany({ where: { projectId }, include: { stages: true } }), await db.projectScope.findMany({ where: { projectId } }));
  const certifiedProgress = rollupProgress(await db.milestone.findMany({ where: { projectId }, select: { weight: true, approvedProgress: true } }), "approvedProgress");
  const items = [['requests', 'Open resource requests'], ['time', 'Unreviewed operational time'], ['claims', 'Pending billing claims'], ['changes', 'Pending variations'], ['equipment', 'Equipment awaiting return'], ['assignments', 'Personnel awaiting demobilization'], ['issues', 'Open risks or quality issues']].map(([key, label]) => ({ key, label, count: (counts as any)[key] }));
  const financialItems = [...await projectFinancialBlockers(db, projectId), { key: 'financialRequests', label: 'Resources awaiting financial closure', count: counts.financialRequests }, { key: 'unbilled', label: 'Approved claims awaiting invoicing', count: counts.unbilled }, { key: 'invoices', label: 'Customer invoices awaiting collection', count: counts.invoices }];
  const canComplete = items.every(i => i.count === 0) && counts.handovers > 0 && p.progress >= 100 && certifiedProgress >= 100;
  const lifecycle = await computeProjectLifecycleSummary(db, p, counts, financialItems, {
    hasBaseline: planMatches,
    physicalProgress: p.progress,
    certifiedProgress,
    canComplete,
  });
  return { projectId, status: p.status, physicalProgress: p.progress, certifiedProgress, items, financialItems, hasBaseline: planMatches, hasHandover: counts.handovers > 0, canComplete, lifecycle };
}
projectControlsRouter.get('/actions', async (req, res) => {
  const actor = (req as any).user; if(!hasPermission(actor?.role, 'projects', 'view')) return res.status(403).json({ error: 'Access denied' });
  try {
    const reviewKinds = [...(hasPermission(actor.role, 'projects', 'approve') ? ['BASELINE', 'PROGRESS_REPORT', 'HANDOVER'] : []), ...(hasPermission(actor.role, 'finance', 'approve') ? ['FINANCIAL_CLOSE'] : [])];
    const items = await prisma.projectControlRecord.findMany({ where: { status: { in: ['OPEN', 'SUBMITTED'] }, OR: [{ ownerId: actor.id }, { createdById: actor.id }, ...(reviewKinds.length ? [{ kind: { in: reviewKinds }, status: 'SUBMITTED', createdById: { not: actor.id } }] : [])] }, include: { project: { select: { id: true, code: true, title: true } } }, orderBy: [{ targetDate: 'asc' }, { createdAt: 'asc' }], take: 10 });
    res.json({ items: items.map(r => ({ id: r.id, project: r.project, title: shouldMask(actor.role, 'projects') && ['BASELINE', 'FORECAST', 'FINANCIAL_CLOSE', 'SETTLEMENT'].includes(r.kind) ? 'Restricted financial action' : r.title, kind: r.kind, status: r.status, targetDate: r.targetDate, owner: approvalKinds.includes(r.kind) && r.status === 'SUBMITTED' ? (r.kind === 'FINANCIAL_CLOSE' ? 'Finance approver' : 'Project approver') : 'Project owner', nextAction: approvalKinds.includes(r.kind) ? 'Review supporting evidence and record an authorized decision.' : 'Resolve the recorded risk, issue or planning action with evidence.' })) });
  } catch(error) { projectError(res, error); }
});
projectControlsRouter.get('/:projectId/settlement-owners',async(req,res)=>{
 const actor=(req as any).user;if(!hasPermission(actor?.role,'finance','approve'))return res.status(403).json({error:'Finance authority required.'});
 try{const users=await prisma.user.findMany({where:{isActive:true},select:{id:true,name:true,role:true},orderBy:{name:'asc'}});res.json(users.filter(u=>hasPermission(u.role,'finance','approve')).map(({id,name})=>({id,name})));}catch(error){projectError(res,error);}
});
projectControlsRouter.get('/:projectId/workflow', async (req, res) => {
  const actor = (req as any).user; if(!hasPermission(actor?.role, 'projects', 'view')) return res.status(403).json({ error: 'Access denied' });
  try { res.json(await projectReadiness(prisma, req.params.projectId)); } catch(error) { projectError(res, error); }
});
projectControlsRouter.get('/:projectId/lifecycle', async (req, res) => {
  const actor = (req as any).user; if(!hasPermission(actor?.role, 'projects', 'view')) return res.status(403).json({ error: 'Access denied' });
  try { res.json(await projectReadiness(prisma, req.params.projectId)); } catch(error) { projectError(res, error); }
});
projectControlsRouter.get('/:projectId/controls', async (req, res) => {
  const actor = (req as any).user; if(!hasPermission(actor?.role, 'projects', 'view')) return res.status(403).json({ error: 'Access denied' });
  try {
    if(!await prisma.project.findUnique({ where: { id: req.params.projectId } })) throw projectFault('Project not found.', 404);
    const page = Number(req.query.page || 1), pageSize = 25; if(!Number.isInteger(page) || page < 1) throw projectFault('Invalid page.');
    const kind = String(req.query.kind || ''); if(kind && !kinds.includes(kind)) throw projectFault('Unknown control register.');
    const where = { projectId: req.params.projectId, ...(kind ? { kind } : {}) };
    const [items, total] = await Promise.all([prisma.projectControlRecord.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }), prisma.projectControlRecord.count({ where })]);
    const ownerIds = [...new Set(items.flatMap(r => [r.ownerId, r.createdById, r.reviewedById]).filter(Boolean))] as string[];
    const owners = await prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }); const labels = new Map(owners.map(u => [u.id, u.name]));
    res.json({ items: items.map(r => { const safe = controlForRole(r, actor.role); return { ...safe, ownerName: labels.get(r.ownerId || r.createdById) || 'Project owner', reviewerName: labels.get(r.reviewedById || '') || null, canReview: ['OPEN', 'SUBMITTED'].includes(r.status) && (approvalKinds.includes(r.kind) ? r.createdById !== actor.id && hasPermission(actor.role, ['FINANCIAL_CLOSE','SETTLEMENT'].includes(r.kind) ? 'finance' : 'projects', 'approve') : hasPermission(actor.role, r.kind==='SETTLEMENT'?'finance':'projects', r.kind==='SETTLEMENT'?'approve':'edit')) }; }), total, page, pageSize });
  } catch(error) { projectError(res, error); }
});
projectControlsRouter.post('/:projectId/controls', async (req, res) => {
  const actor = (req as any).user, kind = String(req.body.kind || '');
  if(!hasPermission(actor?.role, 'projects', 'edit') && !(kind === 'FINANCIAL_CLOSE' && hasPermission(actor?.role, 'finance', 'approve'))) return res.status(403).json({ error: 'Project edit permission required.' });
  try {
    if(kind==='SETTLEMENT')throw projectFault('Settlement registers are created by an approved financial-close transfer.');
    if(!kinds.includes(kind)) throw projectFault('Unknown control kind.');
    if(['BASELINE', 'FORECAST', 'FINANCIAL_CLOSE', 'SETTLEMENT'].includes(kind) && shouldMask(actor.role, 'projects')) throw projectFault('Financial controls are restricted.', 403);
    const title = String(req.body.title || '').trim().slice(0, 200), description = String(req.body.description || '').trim().slice(0, 8000), reference = String(req.body.reference || '').trim().slice(0, 500);
    if(!title || !description) throw projectFault('A title and supporting description are required.');
    if(['HANDOVER', 'FINANCIAL_CLOSE'].includes(kind) && !reference) throw projectFault('An acceptance or reconciliation reference is required.');
    const amount = ['BASELINE', 'FORECAST'].includes(kind) ? finiteNumber(req.body.amount, 'amount') : null;
    const targetDate = req.body.targetDate ? validDate(req.body.targetDate, 'targetDate') : null;
    const key = String(req.get('Idempotency-Key') || ''); if(!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw projectFault('A stable submission key is required.');
    const idempotencyKey = crypto.createHash('sha256').update(JSON.stringify([req.params.projectId, actor.id, key])).digest('hex');
    const payloadInput = { kind, title, description, reference, amount, targetDate, ownerId: req.body.ownerId || null, stageId: req.body.stageId || null, predecessorId: req.body.predecessorId || null, progress: req.body.progress ?? null, allocations: req.body.allocations || [], scopePlan: req.body.scopePlan ?? null, closeoutPolicy: req.body.closeoutPolicy || 'KEEP_OPEN' };
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(payloadInput)).digest('hex');
    const row = await withSerializableTransaction(async db => {
      const project = await lockProject(db, req.params.projectId, false);
      const prior = await db.projectControlRecord.findUnique({ where: { idempotencyKey } });
      if(prior) { if(JSON.parse(prior.payload).fingerprint !== fingerprint) throw projectFault('Submission key belongs to another record.', 409); return prior; }
      if(project.status === 'ARCHIVED' || (terminalProject(project.status) && !['FINANCIAL_CLOSE', 'LESSONS_LEARNED'].includes(kind))) throw projectFault('Closed projects only accept financial closeout records.', 409);
      if(payloadInput.ownerId && !await db.user.findFirst({ where: { id: payloadInput.ownerId, isActive: true } })) throw projectFault('Choose an active responsible user.');
      const stage = payloadInput.stageId ? await db.stage.findFirst({ where: { id: payloadInput.stageId, milestone: { projectId: project.id } } }) : null;
      if(payloadInput.stageId && !stage) throw projectFault('Stage does not belong to this project.');
      let snapshot: any = {};
      if(kind === 'BASELINE') {
        const milestones = await db.milestone.findMany({ where: { projectId: project.id }, include: { stages: true } });
        if(!milestones.length || Math.abs(milestones.reduce((s: number, m: any) => s + m.weight, 0) - 100) > 0.001) throw projectFault('Allocate milestone weights to exactly 100% before baseline approval.');
        if(milestones.some((m: any) => m.stages.length && Math.abs(m.stages.reduce((s: number, r: any) => s + r.weight, 0) - 100) > 0.001)) throw projectFault('Allocate each milestone stage plan to 100%.');
        const scopes = await db.projectScope.findMany({ where: { projectId: project.id } });
        const allocations = payloadInput.allocations;
        if(!Array.isArray(allocations) || allocations.length > 1000) throw projectFault('Invalid baseline allocations.');
        const seen = new Set(); for(const a of allocations) { if(Object.keys(a || {}).some(k => !['stageId', 'estMaterials', 'estManpower', 'estEquipment', 'estSubcontractor', 'estTransportation', 'estOverhead', 'estOtherCosts'].includes(k))) throw projectFault('Unsupported baseline allocation field.'); if(!a || seen.has(a.stageId) || !milestones.some((m: any) => m.stages.some((s: any) => s.id === a.stageId))) throw projectFault('Each allocation must identify a different project stage.'); seen.add(a.stageId); for(const f of ['estMaterials', 'estManpower', 'estEquipment', 'estSubcontractor', 'estTransportation', 'estOverhead', 'estOtherCosts']) if(f in a) a[f] = finiteNumber(a[f], f); }
        const scopePlan = payloadInput.scopePlan;
        if(scopePlan !== null) {
          if(!Array.isArray(scopePlan) || scopePlan.length > 1000) throw projectFault('Invalid proposed scope plan.');
          const scopeIds = new Set();
          for(const line of scopePlan) {
            if(!line || Object.keys(line).some(k => !['id', 'title', 'description', 'quantity', 'unit', 'contractValue', 'notes'].includes(k)) || !String(line.title || '').trim()) throw projectFault('Invalid scope proposal line.');
            if(line.id) { if(scopeIds.has(line.id) || !scopes.some((s: any) => s.id === line.id)) throw projectFault('Scope reference does not belong to this project.'); scopeIds.add(line.id); }
            line.quantity = finiteNumber(line.quantity, 'quantity'); line.contractValue = finiteNumber(line.contractValue, 'contractValue');
            if(line.quantity <= 0) throw projectFault('Scope quantity must be positive.');
            for(const key of ['title', 'description', 'unit', 'notes']) if(line[key] !== undefined && line[key] !== null && typeof line[key] !== 'string') throw projectFault('Scope text must be valid.');
          }
          if(project.contractValue > 0 && scopePlan.reduce((n: number, l: any) => n + l.contractValue, 0) > project.contractValue + 0.001) throw projectFault('Proposed scope allocations exceed project value.');
        }
        const budgetFields = ['estMaterials', 'estManpower', 'estEquipment', 'estSubcontractor', 'estTransportation', 'estOverhead', 'estOtherCosts'];
        const allocated = milestones.flatMap((m: any) => m.stages).reduce((sum: number, stage: any) => { const proposed = allocations.find((a: any) => a.stageId === stage.id) || {}; return sum + budgetFields.reduce((s: number, f: string) => s + Number(proposed[f] ?? stage[f]), 0); }, 0);
        if(allocated > Number(amount) + 0.001) throw projectFault('Stage allocations exceed the proposed project budget.');
        const priorBaseline = await db.projectControlRecord.findFirst({ where: { projectId: project.id, kind: 'BASELINE', status: 'APPROVED' } });
        snapshot = { priorBaselineId: priorBaseline?.id || null, scopePlan, project: { contractValue: project.contractValue, estimatedCost: amount, startDate: project.startDate, targetEndDate: project.targetEndDate }, milestones, scopes, allocations };
      }
      if(kind==='FINANCIAL_CLOSE'&&!['KEEP_OPEN','TRANSFER_TO_SETTLEMENT'].includes(payloadInput.closeoutPolicy))throw projectFault('Choose a valid financial closeout policy.');
      if(kind==='FINANCIAL_CLOSE'&&payloadInput.closeoutPolicy==='TRANSFER_TO_SETTLEMENT'){if(!hasPermission(actor.role,'finance','approve'))throw projectFault('Finance authority is required for settlement transfer.',403);if(!payloadInput.ownerId||!targetDate||targetDate<new Date().toISOString().slice(0,10))throw projectFault('Choose a responsible owner and a future settlement due date.');const owner=await db.user.findUnique({where:{id:payloadInput.ownerId}});if(!owner?.isActive||!hasPermission(owner.role,'finance','approve'))throw projectFault('Settlement owner must be an active Finance approver.');}
      if(kind === 'FINANCIAL_CLOSE') snapshot = { closeoutPolicy:payloadInput.closeoutPolicy, settlement:await projectSettlementSnapshot(db,project.id), financialSignature: await projectFinancialSignature(db, project.id), financialSummary: { actualCost: project.actualCost, estimatedCost: project.estimatedCost, contractValue: project.contractValue } };
      if(kind === 'PROGRESS_REPORT') {
        if(!stage) throw projectFault('A progress report requires a project stage.');
        snapshot = { reportedProgress: finiteNumber(req.body.progress, 'progress', 100), stageId: stage.id, previousProgress: stage.progress };
      }
      if(kind === 'DEPENDENCY') {
        const predecessor = String(req.body.predecessorId || '');
        if(!stage || predecessor === stage.id || !await db.stage.findFirst({ where: { id: predecessor, milestone: { projectId: project.id } } })) throw projectFault('Choose two different stages in this project.');
        const existing = await db.projectControlRecord.findMany({ where: { projectId: project.id, kind: 'DEPENDENCY', status: 'OPEN' } });
        const edges = existing.map((e: any) => JSON.parse(e.payload).dependency).filter(Boolean);
        const visit = (node: string, seen = new Set<string>()): boolean => node === predecessor || (!seen.has(node) && (seen.add(node), edges.filter((e: any) => e.from === node).some((e: any) => visit(e.to, seen))));
        if(visit(stage.id)) throw projectFault('This dependency would create a schedule cycle.');
        if(edges.some((e: any) => e.from === predecessor && e.to === stage.id)) throw projectFault('Dependency already exists.', 409);
        snapshot = { dependency: { from: predecessor, to: stage.id } };
      }
      const record = await db.projectControlRecord.create({ data: { projectId: project.id, kind, title, description, reference, amount, targetDate, ownerId: payloadInput.ownerId || actor.id, stageId: payloadInput.stageId, createdById: actor.id, status: approvalKinds.includes(kind) ? 'SUBMITTED' : 'OPEN', idempotencyKey, payload: JSON.stringify({ fingerprint, ...snapshot }) } });
      await logAudit('CREATE', 'ProjectControlRecord', record.id, `Created ${kind}: ${title}.`, actor, db); return record;
    }); res.status(201).json(controlForRole(row, actor.role));
  } catch(error) { projectError(res, error); }
});
projectControlsRouter.post('/:projectId/controls/:id/review', async (req, res) => {
  const actor = (req as any).user;
  try {
    const decision = String(req.body.decision || ''), note = String(req.body.note || '').trim().slice(0, 4000), version = req.body.version;
    if(!['APPROVED', 'REJECTED', 'RESOLVED'].includes(decision) || !note || !Number.isInteger(version)) throw projectFault('Decision, review note and current version are required.');
    const result = await withSerializableTransaction(async db => {
      const p = await lockProject(db, req.params.projectId, false);
      const row = await db.projectControlRecord.findFirst({ where: { id: req.params.id, projectId: p.id } }); if(!row) throw projectFault('Control record not found.', 404);
      const finance = ['FINANCIAL_CLOSE','SETTLEMENT'].includes(row.kind);
      const allowed = decision === 'RESOLVED' ? hasPermission(actor?.role, row.kind==='SETTLEMENT'?'finance':'projects', row.kind==='SETTLEMENT'?'approve':'edit') : hasPermission(actor?.role, finance ? 'finance' : 'projects', 'approve');
      if(!allowed) throw projectFault('Review authority required.', 403);
      if(p.status === 'ARCHIVED' && row.kind!=='SETTLEMENT' || (terminalProject(p.status) && !finance && row.kind !== 'LESSONS_LEARNED')) throw projectFault('Project is closed for operational decisions.', 409);
      if(approvalKinds.includes(row.kind) && row.createdById === actor.id) throw projectFault('A different authorized reviewer must approve this record.', 403);
      if(row.version !== version || !['OPEN', 'SUBMITTED'].includes(row.status)) throw projectFault('Record changed or was already reviewed. Refresh before retrying.', 409);
      if((approvalKinds.includes(row.kind) && decision === 'RESOLVED') || (!approvalKinds.includes(row.kind) && decision !== 'RESOLVED')) throw projectFault('Decision does not apply to this record.');
      const payload = JSON.parse(row.payload);
      if(row.kind==='SETTLEMENT'&&decision==='RESOLVED'){const remaining=await projectReadiness(db,p.id);if([...remaining.items,...remaining.financialItems].some((i:any)=>i.count))throw projectFault('Settle the transferred source balances before resolving this register. Evidence does not mark balances paid.',409);}
      if(decision === 'APPROVED') {
        if(row.kind === 'BASELINE') {
          // Proposals remain immutable; apply only the captured version, not a later edited plan.
          const live = await db.milestone.findMany({ where: { projectId: p.id }, include: { stages: true } });
          const liveScopes = await db.projectScope.findMany({ where: { projectId: p.id } });
          const currentBaseline = await db.projectControlRecord.findFirst({ where: { projectId: p.id, kind: 'BASELINE', status: 'APPROVED' } });
          if((currentBaseline?.id || null) !== (payload.priorBaselineId || null)) throw projectFault('Another baseline version was approved. Submit a new revision.', 409);
          if(projectPlanSignature(live, liveScopes) !== projectPlanSignature(payload.milestones, payload.scopes)) throw projectFault('Plan changed after submission. Reject and submit a new baseline.', 409);
          await db.projectControlRecord.updateMany({ where: { projectId: p.id, kind: 'BASELINE', status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
          for(const a of payload.allocations || []) { const { stageId, ...fields } = a; await db.stage.update({ where: { id: stageId }, data: fields }); }
          if(payload.scopePlan !== null) {
            const retained: string[] = [];
            for(const line of payload.scopePlan) { const { id, ...fields } = line; const scope = id ? await db.projectScope.update({ where: { id }, data: fields }) : await db.projectScope.create({ data: { projectId: p.id, ...fields } }); retained.push(scope.id); }
            await db.projectScope.deleteMany({ where: { projectId: p.id, id: { notIn: retained } } });
          }
          await db.project.update({ where: { id: p.id }, data: { estimatedCost: row.amount } });
          payload.approvedPlanSignature = projectPlanSignature(await db.milestone.findMany({ where: { projectId: p.id }, include: { stages: true } }), await db.projectScope.findMany({ where: { projectId: p.id } }));
        }
        if(row.kind === 'PROGRESS_REPORT') {
          const stage = await db.stage.findFirst({ where: { id: row.stageId, milestone: { projectId: p.id } } }); if(!stage) throw projectFault('Stage not found.', 404);
          if(stage.progress !== payload.previousProgress) throw projectFault('Stage progress changed after reporting. Submit a new report.', 409);
          await assertProjectDependencies(db, p.id, stage.id, payload.reportedProgress);
          await db.stage.update({ where: { id: stage.id }, data: { progress: payload.reportedProgress, approvedProgress: payload.reportedProgress } });
          const { recalculateProgress } = await import('../services/project-controls'); await recalculateProgress(db, p.id, stage.milestoneId);
        }
        if(row.kind === 'HANDOVER') {
          const ready = await projectReadiness(db, p.id); if(ready.physicalProgress < 100 || ready.certifiedProgress < 100 || ready.items.some((i: any) => ['issues', 'time'].includes(i.key) && i.count)) throw projectFault('Complete and review work and resolve technical issues before handover.', 409);
        }
        if(finance) {
          const ready = await projectReadiness(db, p.id); if(!['COMPLETED', 'CLOSING', 'CANCELLED'].includes(p.status) || ready.items.some((i:any)=>i.count) || blocksProjectFinancialClose(ready.financialItems,payload)) throw projectFault('Resolve project closeout blockers before financial close.', 409); const signature = await projectFinancialSignature(db, p.id);
          if(payload.financialSignature !== signature) throw projectFault('Financial facts changed since submission. Submit a fresh closeout for review.', 409);
          await db.projectControlRecord.updateMany({ where: { projectId: p.id, kind: 'FINANCIAL_CLOSE', status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
          await db.projectControlRecord.updateMany({where:{projectId:p.id,kind:'SETTLEMENT',status:'OPEN'},data:{status:'SUPERSEDED'}});
          if(payload.closeoutPolicy==='TRANSFER_TO_SETTLEMENT'){
            const owner=await db.user.findUnique({where:{id:row.ownerId!}});if(!owner?.isActive||!hasPermission(owner.role,'finance','approve')||!row.targetDate||row.targetDate<new Date().toISOString().slice(0,10))throw projectFault('Refresh the settlement owner or due date before approval.',409);
            const transferKeys=ready.financialItems.filter((i:any)=>i.count&&transferableProjectBalances.includes(i.key)).map((i:any)=>i.key);
            if(!transferKeys.length)throw projectFault('There are no eligible balances to transfer. Use the settled closeout path.',409);
            const register=await db.projectControlRecord.create({data:{projectId:p.id,kind:'SETTLEMENT',title:'Settlement register: '+row.title,description:row.description,reference:row.reference,ownerId:row.ownerId,targetDate:row.targetDate,createdById:actor.id,status:'OPEN',idempotencyKey:'settlement-'+row.id,payload:JSON.stringify({closeoutId:row.id,transferKeys,snapshot:payload.settlement,approvedById:actor.id})}});
            payload.settlementRecordId=register.id;
            await logAudit('TRANSFER_SETTLEMENT','ProjectControlRecord',register.id,'Transferred specified balances for follow-up; no source balances or journal entries changed.',actor,db);
          }

        }
      }
      const changed = await db.projectControlRecord.updateMany({ where: { id: row.id, version }, data: { status: decision, reviewedById: actor.id, version: { increment: 1 }, payload: JSON.stringify({ ...payload, review: { note, reviewedAt: new Date().toISOString(), reviewedById: actor.id } }) } });
      if(changed.count !== 1) throw projectFault('Concurrent review detected.', 409);
      await logAudit('REVIEW', 'ProjectControlRecord', row.id, `${decision} ${row.kind}: ${note}`, actor, db);
      return db.projectControlRecord.findUnique({ where: { id: row.id } });
    }); res.json(controlForRole(result, actor.role));
  } catch(error) { projectError(res, error); }
});
projectControlsRouter.post('/:projectId/reopen', async (req, res) => {
  const actor = (req as any).user;
  if(!hasPermission(actor?.role, 'projects', 'approve')) return res.status(403).json({ error: 'Project approval authority required.' });
  try {
    const note = String(req.body.note || '').trim().slice(0, 2000), reference = String(req.body.reference || '').trim().slice(0, 200);
    if(!note || !reference) throw projectFault('A correction reason and authorization reference are required.');
    const row = await withSerializableTransaction(async db => {
      const p = await lockProject(db, req.params.projectId, false);
      if(p.status !== 'COMPLETED') throw projectFault('Only physically completed projects can enter controlled correction. Archived records remain read-only.', 409);
      await db.projectControlRecord.updateMany({ where: { projectId: p.id, OR:[{kind:{in:['HANDOVER','FINANCIAL_CLOSE']},status:'APPROVED'},{kind:'SETTLEMENT',status:'OPEN'}] }, data: { status: 'SUPERSEDED', version: { increment: 1 } } });
      const changed = await db.project.update({ where: { id: p.id }, data: { status: 'CLOSING', actualEndDate: null } });
      await logAudit('REOPEN', 'Project', p.id, `Reopened for correction under ${reference}: ${note}. Prior handover/financial-close evidence retained and superseded; source-ledger corrections remain in their modules.`, actor, db); return changed;
    }); res.json(maskEntity(row, actor.role));
  } catch(error) { projectError(res, error); }
});
