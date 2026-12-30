import { sendRouteError } from "../lib/http-runtime";
import { stageBudget } from './project-plan-signature';
export { projectPlanSignature } from './project-plan-signature';
import { prisma, withSerializableTransaction, hasPermission, logAudit } from '../utils';

import { projectFault } from './project-fault';
import { accountingToday } from '../lib/accounting-date';
export { projectFault } from './project-fault';

export function projectError(res: any, error: any) {
  return sendRouteError(res, res.req, error, error?.httpStatus, 'Unable to update project controls.', () => ({ error: error.httpStatus ? error.message : 'Unable to update project controls.', code: error.httpStatus ? (error.code || 'PROJECT_VALIDATION') : 'PROJECT_CONTROL_FAILURE' }));
}
export const terminalProject = (status: string) => ['COMPLETED', 'CANCELLED', 'ARCHIVED', 'CLOSED'].includes(status);
export async function lockProject(db: any, id: string, operational = true) {
  const p = await db.project.findUnique({ where: { id } });
  if(!p) throw projectFault('Project not found.', 404);
  await db.project.update({ where: { id }, data: { updatedAt: new Date() } });
  if(operational && terminalProject(p.status)) throw projectFault('This project is closed for operational changes.', 409);
  return p;
}
export function finiteNumber(value: any, name: string, max = Number.MAX_SAFE_INTEGER / 100) {
  if((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') throw projectFault(`${name} requires a finite non-negative number.`);
  const n = Number(value);
  if(!Number.isFinite(n) || n < 0 || n > max) throw projectFault(`${name} must be between 0 and ${max}.`);
  return n;
}
export function validDate(value: any, name: string) {
  if(value === null || value === '') return null;
  if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value + 'T00:00:00Z')) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) throw projectFault(`${name} requires a valid calendar date.`);
  return value;
}
export const roundMoney = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function rollupProgress(rows: any[], field = 'progress') {
  if(!rows.length) return 0;
  // Draft plans without allocated weights use the documented mean fallback on every alias.
  const weights = rows.reduce((s, r) => s + Number(r.weight || 0), 0);
  return roundMoney(rows.reduce((s, r) => s + Number(r[field] || 0) * (weights > 0 ? Number(r.weight || 0) / 100 : 1 / rows.length), 0));
}
export async function recalculateProgress(db: any, projectId: string, milestoneId?: string) {
  if(milestoneId) {
    const stages = await db.stage.findMany({ where: { milestoneId } });
    if(stages.length) await db.milestone.update({ where: { id: milestoneId }, data: { progress: rollupProgress(stages), approvedProgress: rollupProgress(stages, 'approvedProgress') } });
  }
  const milestones = await db.milestone.findMany({ where: { projectId } });
  await db.project.update({ where: { id: projectId }, data: { progress: rollupProgress(milestones) } });
}
export function normalizeCostCategory(category: any): string {
  const upper = String(category || "OTHER").trim().toUpperCase();
  if (["MATERIALS", "MATERIAL"].includes(upper)) return "MATERIALS";
  if (["MANPOWER", "LABOR", "LABOUR"].includes(upper)) return "MANPOWER";
  if (["EQUIPMENT", "FLEET", "FUEL", "PLANT"].includes(upper)) return "EQUIPMENT";
  if (["SUBCONTRACTOR", "SUBCONTRACT"].includes(upper)) return "SUBCONTRACTOR";
  if (["TRANSPORTATION", "TRANSPORT", "LOGISTICS"].includes(upper)) return "TRANSPORTATION";
  if (["OVERHEAD", "ADMIN"].includes(upper)) return "OVERHEAD";
  return "OTHER";
}
const categories = ['MATERIALS', 'MANPOWER', 'EQUIPMENT', 'SUBCONTRACTOR', 'TRANSPORTATION', 'OVERHEAD', 'OTHER'];
export async function recalculateCosts(db: any, projectId: string) {
  const [stages, costs, lines] = await Promise.all([
    db.stage.findMany({ where: { milestone: { projectId } } }), db.projectCost.findMany({ where: { projectId } }),
    db.stageCostLineItem.findMany({ where: { stage: { milestone: { projectId } } } }),
  ]);
  const stageActual = new Map<string, number>();
  for(const stage of stages) {
    const buckets = Object.fromEntries(categories.map(c => [c, 0]));
    for(const cost of costs.filter((c: any) => c.stageId === stage.id)) {
      buckets[normalizeCostCategory(cost.category)] += Number(cost.actualCost || 0);
    }
    for(const line of lines.filter((l: any) => l.stageId === stage.id && l.isActual)) buckets[categories.includes(line.category) ? line.category : 'OTHER'] += line.quantity * line.unitPrice;
    const actualCost = roundMoney(Object.values(buckets).reduce((s, n) => s + n, 0));
    stageActual.set(stage.id, actualCost);
    const stageData = { actualCost, ...Object.fromEntries(stageBudget.map((key, i) => [key.replace(/^est/, 'act'), roundMoney(buckets[categories[i]])])) };
    if(Object.entries(stageData).some(([key, value]) => Number(stage[key] || 0) !== value)) await db.stage.update({ where: { id: stage.id }, data: stageData });
  }
  const milestones = await db.milestone.findMany({ where: { projectId } });
  for(const m of milestones) {
    const milestoneActual = roundMoney(stages.filter((s: any) => s.milestoneId === m.id).reduce((sum: number, s: any) => sum + (stageActual.get(s.id) || 0), 0));
    if(Number(m.actualCost || 0) !== milestoneActual) await db.milestone.update({ where: { id: m.id }, data: { actualCost: milestoneActual } });
  }
  const actualCost = roundMoney(costs.reduce((s: number, c: any) => s + c.actualCost, 0) + lines.filter((l: any) => l.isActual).reduce((s: number, l: any) => s + l.quantity * l.unitPrice, 0));
  await db.project.update({ where: { id: projectId }, data: { actualCost } });
}
const statuses = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'APPROVED', 'ON_HOLD', 'REJECTED'];
function updatePayload(kind: 'stage' | 'milestone', body: any, role: string) {
  const forbidden = ['actualCost', 'actMaterials', 'actManpower', 'actEquipment', 'actSubcontractor', 'actTransportation', 'actOverhead', 'actOtherCosts', 'invoiceStatus', 'invoiceRequestStatus'];
  if(forbidden.some(key => key in body)) throw projectFault('Actual costs and invoice state are source-derived and cannot be edited directly.');
  const approval = ['approvedProgress', 'approvalStatus', 'billingEligibility'];
  if((approval.some(k => k in body) || body.status === 'APPROVED') && !hasPermission(role, 'projects', 'approve')) throw projectFault('Project approval permission required.', 403);
  const numbers = ['estimatedValue', 'weight', 'progress', 'approvedProgress', ...(kind === 'stage' ? stageBudget : ['estimatedCost'])];
  const texts = ['name', 'description', 'status', ...(kind === 'milestone' ? ['billingMethod', 'approvalStatus'] : [])];
  const dates = ['plannedStartDate', 'plannedEndDate', 'actualStartDate', 'actualEndDate'];
  const bools = kind === 'stage' ? ['approvalRequirement', 'billingEligibility'] : [];
  const allowed = [...numbers, ...texts, ...dates, ...bools];
  if(Object.keys(body).some(k => !allowed.includes(k))) throw projectFault('Unsupported project work field.');
  if(numbers.filter(k => !['weight', 'progress', 'approvedProgress'].includes(k)).some(k => k in body)) { const permitted = ['Admin', 'System Admin', 'MD / Executive Director', 'Finance Manager', 'Project Manager']; if(!permitted.includes(role)) throw projectFault('Project financial fields are restricted.', 403); }
  const data: any = {};
  for(const [key, value] of Object.entries(body)) {
    if(numbers.includes(key)) data[key] = finiteNumber(value, key, ['weight', 'progress', 'approvedProgress'].includes(key) ? 100 : undefined);
    else if(dates.includes(key)) data[key] = validDate(value, key);
    else if(bools.includes(key)) { if(typeof value !== 'boolean') throw projectFault(`${key} must be boolean.`); data[key] = value; }
    else { if(value !== null && typeof value !== 'string') throw projectFault(`${key} must be text.`); data[key] = value; }
  }
  if(data.status && !statuses.includes(data.status)) throw projectFault('Invalid work status.');
  if(data.approvalStatus && !['PENDING', 'APPROVED', 'REJECTED'].includes(data.approvalStatus)) throw projectFault('Invalid approval status.');
  return data;
}
export async function updateWork(kind: 'stage' | 'milestone', id: string, body: any, actor: any, expectedProject?: string, expectedMilestone?: string) {
  const data = updatePayload(kind, body, actor.role);
  return withSerializableTransaction(async db => {
    const current = await db[kind].findUnique({ where: { id }, ...(kind === 'stage' ? { include: { milestone: true } } : {}) });
    if(!current) throw projectFault('Project work item not found.', 404);
    const projectId = kind === 'stage' ? current.milestone.projectId : current.projectId;
    if((expectedProject && expectedProject !== projectId) || (expectedMilestone && expectedMilestone !== current.milestoneId)) throw projectFault('Work item does not belong to this project.', 400);
    await lockProject(db, projectId);
    if(Object.keys(data).some(k => k === 'estimatedCost' || stageBudget.includes(k)) && await db.projectControlRecord.findFirst({ where: { projectId, kind: 'BASELINE', status: 'APPROVED' } })) throw projectFault('Approved budget allocations require a baseline revision.', 409);
    for(const [a, b] of [['plannedStartDate', 'plannedEndDate'], ['actualStartDate', 'actualEndDate']]) {
      const start = a in data ? data[a] : current[a], end = b in data ? data[b] : current[b];
      if(start && end && start > end) throw projectFault('Work end date must not precede its start.');
    }
    if('weight' in data) {
      const siblings = await db[kind].findMany({ where: { ...(kind === 'stage' ? { milestoneId: current.milestoneId } : { projectId }), NOT: { id } } });
      if(siblings.reduce((sum: number, row: any) => sum + row.weight, 0) + data.weight > 100.000001) throw projectFault('Total sibling weights cannot exceed 100%.');
    }
    if(data.status === 'COMPLETED' && Number(data.progress ?? current.progress) < 100) throw projectFault('Complete the reported work before marking it complete.', 409);
    if(kind === 'stage' && 'progress' in data) await assertProjectDependencies(db, projectId, id, data.progress);
    const updated = await db[kind].update({ where: { id }, data });
    await recalculateProgress(db, projectId, kind === 'stage' ? current.milestoneId : undefined);
    await logAudit('UPDATE', kind === 'stage' ? 'Stage' : 'Milestone', id, `Updated ${kind} ${current.code}; validated progress and recalculated project totals.`, actor, db);
    return updated;
  });
}

export async function createWork(kind: 'stage' | 'milestone', parentId: string, body: any, actor: any, expectedProject?: string) {
  const { code: requestedCode, projectId: _project, milestoneId: _milestone, ...fields } = body;
  if(fields.actualCost === 0) delete fields.actualCost;
  const data = updatePayload(kind, fields, actor.role);
  if(requestedCode !== undefined && requestedCode !== null && requestedCode !== '' && (typeof requestedCode !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(requestedCode))) throw projectFault('Work code must be 1-40 letters, digits, dots, dashes or underscores.');
  for(const [a, b] of [['plannedStartDate', 'plannedEndDate'], ['actualStartDate', 'actualEndDate']]) if(data[a] && data[b] && data[a] > data[b]) throw projectFault('Work end must not precede start.');
  if(!String(data.name || '').trim()) throw projectFault('Work name is required.');
  if(data.status === 'COMPLETED' && Number(data.progress ?? 0) < 100) throw projectFault('Complete the reported work before marking it complete.', 409);
  const { generateCode } = await import('../utils');
  return withSerializableTransaction(async db => {
    const parent = kind === 'stage' ? await db.milestone.findUnique({ where: { id: parentId } }) : null;
    if(kind === 'stage' && !parent) throw projectFault('Milestone not found.', 404);
    const projectId = kind === 'stage' ? parent.projectId : parentId;
    if(expectedProject && projectId !== expectedProject) throw projectFault('Milestone does not belong to this project.');
    await lockProject(db, projectId);
    if(Object.keys(data).some(k => k === 'estimatedCost' || stageBudget.includes(k)) && await db.projectControlRecord.findFirst({ where: { projectId, kind: 'BASELINE', status: 'APPROVED' } })) throw projectFault('Approved budget allocations require a baseline revision.', 409);
    const siblings = await db[kind].findMany({ where: kind === 'stage' ? { milestoneId: parentId } : { projectId } });
    if(siblings.reduce((s: number, r: any) => s + r.weight, 0) + Number(data.weight || 0) > 100.000001) throw projectFault('Total sibling weights cannot exceed 100%.');
    const row = await db[kind].create({ data: { ...data, code: requestedCode || await generateCode(kind === 'stage' ? 'STG' : 'MS', kind, undefined, db), ...(kind === 'stage' ? { milestoneId: parentId } : { projectId }) } });
    await recalculateProgress(db, projectId, kind === 'stage' ? parentId : undefined);
    await logAudit('CREATE', kind === 'stage' ? 'Stage' : 'Milestone', row.id, `Created ${kind} ${row.code}.`, actor, db);
    return row;
  });
}

export async function assertWithinContractValue(db: any, contractId: string, value: number, excludeProjectId?: string) {
  const contract = await db.contract.findUnique({ where: { id: contractId }, select: { value: true } });
  const max = Number(contract?.value || 0);
  if(max <= 0) return;
  if(value > max) throw projectFault(`Project contract value (${value}) exceeds linked contract value (${max}).`);
  const siblings = await db.project.aggregate({ where: { contractId, status: { not: 'CANCELLED' }, ...(excludeProjectId ? { NOT: { id: excludeProjectId } } : {}) }, _sum: { contractValue: true } });
  const allocated = Number(siblings._sum?.contractValue || 0);
  if(allocated + value > max + 0.01) throw projectFault(`Cumulative project contract values (${allocated + value}) exceed linked contract value (${max}).`);
}

export async function updateProjectDetails(id: string, body: any, actor: any) {
  const { checkTransition, shouldMask } = await import('../utils');
  return withSerializableTransaction(async db => {
    const p = await lockProject(db, id, false), data: any = {};
    const fields = ['title', 'description', 'status', 'startDate', 'targetEndDate', 'actualEndDate', 'projectManager', 'projectManagerId', 'billingModel', 'priority', 'site', 'location', 'poReference', 'notes'];
    const dates = ['startDate', 'targetEndDate', 'actualEndDate'];
    for(const key of fields) if(key in body) { if(dates.includes(key)) data[key] = validDate(body[key], key); else { if(typeof body[key] !== 'string' && body[key] !== null) throw projectFault(`${key} must be text.`); data[key] = body[key]; } }
    if('billingModel' in data) {
      const normBilling = String(data.billingModel || 'TIME_AND_MATERIAL').trim().toUpperCase();
      if(!['LUMP_SUM_IPC', 'UNIT_RATE_BOQ', 'TIME_AND_MATERIAL', 'COST_PLUS'].includes(normBilling)) throw projectFault('Invalid billingModel. Must be LUMP_SUM_IPC, UNIT_RATE_BOQ, TIME_AND_MATERIAL, or COST_PLUS.');
      data.billingModel = normBilling;
    }
    if('title' in data && !String(data.title ?? '').trim()) throw projectFault('Title is required.');
    if('projectManagerId' in data) {
      if(data.projectManagerId) {
        if(actor.role === 'Project Manager' && data.projectManagerId !== actor.id) throw projectFault('Only project access administrators can assign another account as project manager.', 403);
        const pmUser = await db.user.findUnique({ where: { id: data.projectManagerId }, select: { id: true, name: true, role: true, isActive: true } });
        if(!pmUser || !pmUser.isActive || !['Project Manager', 'MD / Executive Director', 'Admin', 'System Admin', 'Supervisor', 'Team Lead'].includes(pmUser.role)) throw projectFault('Select an active project manager account.', 400);
        if(!data.projectManager) data.projectManager = pmUser.name;
      } else {
        data.projectManagerId = null;
      }
    }
    if(data.status) data.status = String(data.status).trim().toUpperCase().replace(/^PLANNING$/, 'PLANNED');
    if(data.startDate && data.targetEndDate && data.startDate > data.targetEndDate) throw projectFault('Project end must not precede start.');
    const start = data.startDate === undefined ? p.startDate : data.startDate, end = data.targetEndDate === undefined ? p.targetEndDate : data.targetEndDate;
    if(start && end && start > end) throw projectFault('Project end must not precede start.');
    if(p.status === 'ARCHIVED') throw projectFault('Archived projects are read-only.', 409);
    if(terminalProject(p.status) && Object.keys(data).some(k => k !== 'notes' && k !== 'status')) throw projectFault('Completed project details require a controlled correction or reopening.', 409);
    const baseline = await db.projectControlRecord.findFirst({ where: { projectId: id, kind: 'BASELINE', status: 'APPROVED' } });
    for(const key of ['estimatedCost', 'contractValue']) if(body[key] !== undefined && body[key] !== null && body[key] !== '' && body[key] !== 'Restricted') {
      if(shouldMask(actor.role, 'projects')) throw projectFault('Project financial changes are restricted.', 403);
      const value = finiteNumber(body[key], key);
      if(Math.abs(value - p[key]) > 0.001) {
        if(key === 'estimatedCost' && baseline) throw projectFault('Use a baseline revision to change the approved budget.', 409);
        if(key === 'contractValue' && ['ACTIVE', 'IN_PROGRESS', 'CLOSING', 'COMPLETED', 'ON_HOLD'].includes(p.status)) throw projectFault('Use an approved amendment to change project value.', 400);
      } data[key] = value;
    }
    if(data.contractValue !== undefined && p.contractId && Math.abs(data.contractValue - p.contractValue) > 0.001) await assertWithinContractValue(db, p.contractId, data.contractValue, id);
    if(data.status && data.status !== p.status) {
      const target = data.status;
      if(terminalProject(p.status) && target !== 'ARCHIVED') throw projectFault('Closed projects cannot be reopened through the general edit endpoint.', 409);
      if(target === 'ARCHIVED') {
        const closure=await db.projectControlRecord.findFirst({where:{projectId:id,kind:'FINANCIAL_CLOSE',status:'APPROVED'},orderBy:{createdAt:'desc'}});
        if(!['COMPLETED','CANCELLED'].includes(p.status)||!hasPermission(actor.role,'finance','approve')||!closure)throw projectFault('Approved financial closeout and Finance approval are required to archive.',409);
        const {projectReadiness}=await import('../routes/project-controls');const ready=await projectReadiness(db,id);
        const {projectFinancialSignature,blocksProjectFinancialClose}=await import('./project-financial-close');
        const closurePayload=JSON.parse(closure.payload);
        if(closurePayload.closeoutPolicy==='TRANSFER_TO_SETTLEMENT'&&!await db.projectControlRecord.findFirst({where:{id:closurePayload.settlementRecordId,projectId:id,kind:'SETTLEMENT',status:{in:['OPEN','RESOLVED']}}}))throw projectFault('Approved settlement register is required.',409);
        if(ready.items.some((i:any)=>i.count)||blocksProjectFinancialClose(ready.financialItems,closurePayload)||closurePayload.financialSignature!==await projectFinancialSignature(db,id))throw projectFault('Financial facts changed after closeout approval. Reconcile and approve a new closeout before archive.',409);
      } else if(!checkTransition('Project', p.status, target)) throw projectFault(`Invalid project transition from ${p.status} to ${target}.`);
      if(['ACTIVE', 'IN_PROGRESS'].includes(target)) { const { projectReadiness } = await import('../routes/project-controls'); if(!(await projectReadiness(db, id)).hasBaseline) throw projectFault('Approve the current project plan baseline before activation.', 409); if(p.contractId) await assertWithinContractValue(db, p.contractId, data.contractValue ?? p.contractValue, id); }
      if(['COMPLETED', 'CANCELLED'].includes(target)) {
        const { projectReadiness } = await import('../routes/project-controls'); const ready = await projectReadiness(db, id);
        if(ready.items.some((i: any) => i.count)) throw projectFault('Resolve project closeout blockers before completing or cancelling.', 409);
        if(target === 'COMPLETED' && !ready.canComplete) throw projectFault('Complete and certify the work and approve handover before completion.', 409);
        if(!hasPermission(actor.role, 'projects', 'approve')) throw projectFault('Project approval authority is required for completion/cancellation.', 403);
        if(target === 'COMPLETED') data.actualEndDate = data.actualEndDate || accountingToday();
      }
    }
    const row = await db.project.update({ where: { id }, data }); await logAudit('UPDATE', 'Project', id, `Updated project details${data.status ? `; state ${p.status} → ${data.status}` : ''}.`, actor, db); return row;
  });
}

export async function mutateProjectScope(projectId: string, id: string | undefined, body: any, actor: any, remove = false) {
  return withSerializableTransaction(async db => {
    await lockProject(db, projectId);
    if(await db.projectControlRecord.findFirst({ where: { projectId, kind: 'BASELINE', status: 'APPROVED' } })) throw projectFault('Approved scope changes require an authorized baseline revision.', 409);
    const prior = id ? await db.projectScope.findFirst({ where: { id, projectId } }) : null; if(id && !prior) throw projectFault('Scope item not found on this project.', 404);
    if(remove) { await db.projectScope.delete({ where: { id } }); await logAudit('DELETE', 'ProjectScope', id!, 'Removed draft scope line.', actor, db); return { success: true }; }
    const data: any = {};
    for(const key of ['title', 'description', 'unit', 'notes']) if(key in body) { if(typeof body[key] !== 'string' && body[key] !== null) throw projectFault(`${key} must be text.`); data[key] = body[key]; }
    if(!String(data.title ?? prior?.title ?? '').trim()) throw projectFault('Scope title required.');
    if('quantity' in body) { data.quantity = finiteNumber(body.quantity, 'quantity'); if(data.quantity <= 0) throw projectFault('Scope quantity must be positive.'); }
    if('contractValue' in body && !['Admin', 'System Admin', 'MD / Executive Director', 'Finance Manager', 'Project Manager'].includes(actor.role)) throw projectFault('Project financial fields are restricted.', 403);
    if('contractValue' in body) data.contractValue = finiteNumber(body.contractValue, 'contractValue');
    const row = id ? await db.projectScope.update({ where: { id }, data }) : await db.projectScope.create({ data: { projectId, ...data } });
    await logAudit(id ? 'UPDATE' : 'CREATE', 'ProjectScope', row.id, 'Updated draft project scope.', actor, db); return row;
  });
}

export async function assertProjectDependencies(db: any, projectId: string, stageId: string, progress: number) {
  if(progress <= 0) return;
  const dependencies = await db.projectControlRecord.findMany({ where: { projectId, kind: 'DEPENDENCY', status: 'OPEN', stageId } });
  const predecessors = dependencies.map((r: any) => safePayload(r.payload)?.dependency?.from).filter(Boolean);
  if(predecessors.length && await db.stage.count({ where: { id: { in: predecessors }, milestone: { projectId }, progress: { lt: 100 } } })) throw projectFault('Finish the predecessor work before reporting progress on this stage.', 409);
}
function safePayload(payload: any) {
  try { return JSON.parse(payload); } catch { return undefined; }
}
