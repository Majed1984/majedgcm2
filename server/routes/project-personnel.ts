import { sendRouteError } from "../lib/http-runtime";
import {assertUnclaimedManpowerWork} from '../services/manpower-timesheets';
import {lockProject, projectFault} from '../services/project-controls';
import { effectiveProjectTimeWhere } from "../services/project-time-state";
import { PROJECT_ACTIVE_ASSIGNMENT_STATUSES } from "../../src/lib/projectPersonnel";
import express from 'express';
import { prisma, hasPermission, withSerializableTransaction, generateCode, logAudit, formatAuditUser } from '../utils';
export const projectPersonnelRouter = express.Router();
const fault = (message: string, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });
const fail = (res: express.Response, error: any) => sendRouteError(res, res.req, error, error?.httpStatus || (error?.code === 'P2002' ? 409 : 500), 'Unable to process project personnel.', () => ({ error: error.httpStatus ? error.message : error.code === 'P2002' ? 'Time or assignment already recorded; refresh before retrying.' : 'Unable to process project personnel.' }));
const personFields = { id: true, code: true, full_name: true, trade: true, personnelDomain: true, status: true };
const classified = { personnelDomain: { in: ['COMPANY_EMPLOYEE', 'MANPOWER_WORKER'] }, status: { in: ['ACTIVE', 'Active'] } };
const projectScope = (id: string) => ({ AND: [
  { OR: [{ projectId: id }, { project_id: id }, { manpower_requirement: { project_id: id } }] },
  { OR: [{ projectId: null }, { projectId: id }] },
  { OR: [{ project_id: null }, { project_id: id }] },
  { OR: [{ manpower_requirement_id: null }, { manpower_requirement: { project_id: null } }, { manpower_requirement: { project_id: id } }] },
] });
const manager = (role: string) => role === 'Project Manager' || hasPermission(role, 'projects', 'approve');
function day(value: any) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw fault('Use a valid date in YYYY-MM-DD format.');
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw fault('Invalid calendar date.');
  return date;
}
async function project(db: any, id: string, write = false) {
  const record = await db.project.findUnique({ where: { id } });
  if (!record) throw fault('Project not found.', 404);
  if (write && ['CLOSED', 'COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(record.status)) throw fault('Closed projects cannot change assignments or submit time.', 409);
  return record;
}
projectPersonnelRouter.use('/:projectId/personnel', (req, res, next) => {
  const user = (req as any).user;
  if (!user?.id || !hasPermission(user.role, 'projects', req.method === 'GET' ? 'view' : 'edit')) return res.status(403).json({ error: 'Project personnel access required.' });
  next();
});
projectPersonnelRouter.get('/:projectId/personnel/candidates', async (req, res) => {
  const user = (req as any).user;
  if (!hasPermission(user.role, 'projects', 'edit')) return res.status(403).json({ error: 'Project assignment permission required.' });
  try {
    await project(prisma, req.params.projectId);
    const search = String(req.query.search || '').trim().slice(0, 100);
    res.json(await prisma.worker.findMany({ where: { ...classified, ...(search ? { OR: [{ full_name: { contains: search } }, { code: { contains: search } }] } : {}) }, select: personFields, orderBy: [{ full_name: 'asc' }, { id: 'asc' }], take: 50 }));
  } catch (error) { fail(res, error); }
});
projectPersonnelRouter.get('/:projectId/personnel', async (req, res) => {
  try {
    await project(prisma, req.params.projectId);
    res.json(await prisma.workerAssignment.findMany({ where: projectScope(req.params.projectId), select: { id: true, code: true, status: true, start_date: true, end_date: true, manpower_requirement_id: true, worker: { select: personFields } }, orderBy: { start_date: 'desc' } }));
  } catch (error) { fail(res, error); }
});
projectPersonnelRouter.post('/:projectId/personnel', async (req, res) => {
  const actor = (req as any).user;
  try {
    const start = day(req.body.startDate), end = req.body.endDate ? day(req.body.endDate) : null;
    if (end && end < start) throw fault('Assignment end must be on or after its start.');
    const result = await withSerializableTransaction(async tx => {
      await project(tx, req.params.projectId, true);
      const worker = await tx.worker.findFirst({ where: { id: String(req.body.workerId || ''), ...classified }, select: personFields });
      if (!worker) throw fault('Choose an active worker or company employee whose classification has been reviewed.', 404);
      await tx.worker.update({ where: { id: worker.id }, data: { updatedAt: new Date() } });
      const existing = await tx.workerAssignment.findFirst({ where: { ...projectScope(req.params.projectId), worker_id: worker.id, status: { in: [...PROJECT_ACTIVE_ASSIGNMENT_STATUSES, 'PENDING', 'RESERVED'] }, start_date: { lte: end || new Date('9999-12-31') }, OR: [{ end_date: null }, { end_date: { gte: start } }] } });
      if (existing) throw fault('This person already has an overlapping assignment to the project.', 409);
      const assignment = await tx.workerAssignment.create({ data: { code: await generateCode('ProjectPersonnelAssignment', 'projects', undefined, tx), worker_id: worker.id, projectId: req.params.projectId, project_id: req.params.projectId, status: 'ACTIVE', start_date: start, end_date: end, notes: String(req.body.notes || '').slice(0, 2000) }, select: { id: true, code: true, worker: { select: personFields }, start_date: true, end_date: true, status: true } });
      await logAudit('CREATE', 'WorkerAssignment', assignment.id, `Assigned ${worker.code} (${worker.personnelDomain}) to project ${req.params.projectId}. Project time does not change salary eligibility.`, actor, tx);
      return assignment;
    });
    res.status(201).json(result);
  } catch (error) { fail(res, error); }
});
// Timesheet URLs deliberately stay inside the project workspace.
projectPersonnelRouter.use('/:projectId/timesheets', (req, res, next) => {
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, 'projects', req.method === 'GET' ? 'view' : 'submit_time')) return res.status(403).json({ error: 'Project timesheet access required.' });
  next();
});
const entryInclude = { worker: { select: personFields }, assignment: { select: { id: true, code: true } }, nativeTimesheet: { select: { id: true, code: true, status: true, total_approved_regular_hours: true, total_approved_overtime_hours: true } } };
projectPersonnelRouter.get('/:projectId/timesheets', async (req, res) => {
  try {
    await project(prisma, req.params.projectId);
    const date = req.query.workDate ? day(req.query.workDate) : undefined;
    const cursor=String(req.query.cursor||'');
    if(cursor&&!await prisma.projectTimeEntry.findFirst({where:{id:cursor,projectId:req.params.projectId,...(date?{workDate:date}:{})}}))throw fault('Invalid time history cursor.');
    const records=await prisma.projectTimeEntry.findMany({where:{projectId:req.params.projectId,...(date?{workDate:date}:{})},include:entryInclude,orderBy:[{workDate:'desc'},{id:'asc'}],take:101,...(cursor?{cursor:{id:cursor},skip:1}:{})});
    if(records.length>100)res.setHeader('X-Next-Cursor',records[99].id);
    res.json(records.slice(0,100));
  } catch (error) { fail(res, error); }
});
projectPersonnelRouter.post('/:projectId/timesheets', async (req, res) => {
  const actor = (req as any).user;
  try {
    const workDate = day(req.body.workDate);
    const today = new Date(Date.now() + 3 * 3600000); today.setUTCHours(0, 0, 0, 0); // Saudi calendar date (UTC+3)
    if (workDate > today) throw fault("Future work cannot be submitted as completed project time.");
    if (!Array.isArray(req.body.entries) || !req.body.entries.length || req.body.entries.length > 100) throw fault('Provide 1–100 assigned personnel time entries.');
    const entries = req.body.entries.map((item: any) => {
      const regularHours = item.regularHours, overtimeHours = item.overtimeHours ?? 0;
      if (typeof item.assignmentId !== 'string' || typeof regularHours !== 'number' || typeof overtimeHours !== 'number' || !Number.isFinite(regularHours) || !Number.isFinite(overtimeHours) || regularHours < 0 || regularHours > 24 || overtimeHours < 0 || regularHours + overtimeHours <= 0 || regularHours + overtimeHours > 24) throw fault('Hours must be finite numbers greater than zero and total at most 24 per day.');
      return { assignmentId: item.assignmentId, regularHours, overtimeHours, notes: String(item.notes || '').trim().slice(0, 2000) };
    });
    if (new Set(entries.map((item: any) => item.assignmentId)).size !== entries.length) throw fault('Duplicate assignment in submission.');
    const result = await withSerializableTransaction(async tx => {
      const currentProject = await project(tx, req.params.projectId, true);
      const assignments = await tx.workerAssignment.findMany({ where: { ...projectScope(req.params.projectId), id: { in: entries.map((item: any) => item.assignmentId) } }, include: { worker: true, manpower_requirement: true } });
      if (assignments.length !== entries.length || new Set(assignments.map((a: any) => a.worker_id)).size !== entries.length) throw fault('Every time entry must identify a different person assigned to this project.');
      const result: any[] = [];
      for (const assignment of [...assignments].sort((a: any, b: any) => a.worker_id.localeCompare(b.worker_id))) {
        const input = entries.find((item: any) => item.assignmentId === assignment.id)!;
        const worker = assignment.worker;
        const lastDay = new Date(workDate.getTime() + 86400000 - 1);
        if (!PROJECT_ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status) || assignment.start_date > lastDay || (assignment.end_date && assignment.end_date < workDate) || !['ACTIVE', 'Active'].includes(worker.status) || !['COMPANY_EMPLOYEE', 'MANPOWER_WORKER'].includes(worker.personnelDomain)) throw fault('Person must have an active, reviewed assignment covering the work date.', 409);
        await tx.worker.update({ where: { id: worker.id }, data: { updatedAt: new Date() } });
        const prior = await tx.projectTimeEntry.findUnique({ where: { projectId_workerId_workDate: { projectId: req.params.projectId, workerId: worker.id, workDate } }, include: { nativeTimesheet: { select: { status: true } } } });
        if (prior) {
          if (prior.nativeTimesheet?.status === "REJECTED") throw fault("Department time was rejected. Revise and resubmit the original Manpower timesheet; this retry cannot confirm rejected time.", 409);
          if (prior.status === 'REJECTED' && !prior.nativeTimesheetId) {
            const others = await tx.projectTimeEntry.aggregate({ where: { id: { not: prior.id }, workerId: worker.id, workDate, ...effectiveProjectTimeWhere }, _sum: { regularHours: true, overtimeHours: true } });
            if (Number(others._sum.regularHours || 0) + Number(others._sum.overtimeHours || 0) + input.regularHours + input.overtimeHours > 24) throw fault('Total project hours exceed 24 on the work date.', 409);
            const revised = await tx.projectTimeEntry.update({ where: { id: prior.id }, data: { assignmentId: assignment.id, regularHours: input.regularHours, overtimeHours: input.overtimeHours, notes: input.notes, status: 'SUBMITTED', submittedById: actor.id, submittedBy: formatAuditUser(actor), reviewedBy: null, reviewedAt: null, reviewNote: null }, include: entryInclude });
            await logAudit('UPDATE', 'ProjectTimeEntry', prior.id, `Resubmitted rejected operational time with ${input.regularHours}+${input.overtimeHours} hours. Prior decision retained in audit history.`, actor, tx);
            result.push(revised); continue;
          }
          if (prior.assignmentId !== assignment.id || prior.regularHours !== input.regularHours || prior.overtimeHours !== input.overtimeHours || (prior.notes || '') !== input.notes) throw fault('Time already exists for this person/date. A retry may not replace recorded hours.', 409);
          result.push(await tx.projectTimeEntry.findUniqueOrThrow({ where: { id: prior.id }, include: entryInclude })); continue;
        }
        const otherTime = await tx.projectTimeEntry.aggregate({ where: { workerId: worker.id, workDate, ...effectiveProjectTimeWhere }, _sum: { regularHours: true, overtimeHours: true } });
        if (Number(otherTime._sum.regularHours || 0) + Number(otherTime._sum.overtimeHours || 0) + input.regularHours + input.overtimeHours > 24) throw fault('Total project hours for this person exceed 24 on the work date.', 409);
        let nativeTimesheetId: string | null = null;
        if (worker.personnelDomain === 'MANPOWER_WORKER') await assertUnclaimedManpowerWork(tx,{id:'',workers:[{worker_id:worker.id}],period_start:workDate,period_end:lastDay});
        if (worker.personnelDomain === 'MANPOWER_WORKER' && assignment.manpower_requirement_id) {
          const requirement = assignment.manpower_requirement;
          if (!requirement || requirement.status !== 'ACTIVE') throw fault('The manpower requirement must be active before submitting time.', 409);
          if ((currentProject.contractId && currentProject.contractId !== requirement.contract_id) || (currentProject.clientId && currentProject.clientId !== requirement.client_id)) throw fault('The manpower requirement contract/client does not match this project.', 409);
          const member = await tx.deploymentGroupWorker.findFirst({ where: { worker_assignment_id: assignment.id, worker_id: worker.id, status: 'ACTIVE' } });
          if (!member) throw fault('Complete department mobilization before submitting this assigned worker time.', 409);
          const deployment = member ? await tx.deploymentGroup.findUnique({ where: { id: member.deployment_group_id } }) : null;
          if (!deployment || deployment.manpower_requirement_id !== requirement.id || (deployment.project_id && deployment.project_id !== req.params.projectId) || deployment.status !== 'ACTIVE' || member.manpower_requirement_id !== requirement.id || member.start_date > lastDay || (member.end_date && member.end_date < workDate)) throw fault('The active deployment must belong to this project and cover the work date.', 409);
          const native = await tx.groupTimesheet.create({ data: {
            code: await generateCode('ProjectGroupTimesheet', 'manpower', undefined, tx), manpower_requirement_id: requirement.id,
            deployment_group_id: member.deployment_group_id, client_id: requirement.client_id, contract_id: requirement.contract_id,
            project_id: req.params.projectId, period_type: 'DAILY', period_start: workDate, period_end: lastDay,
            worker_count: 1, total_regular_hours: input.regularHours, total_overtime_hours: input.overtimeHours,
            status: 'SUBMITTED', submitted_by: formatAuditUser(actor), submitted_at: new Date(),
            workers: { create: { worker_id: worker.id, deployment_group_worker_id: member.id, regular_hours: input.regularHours, overtime_hours: input.overtimeHours, notes: input.notes } },
          } }); nativeTimesheetId = native.id;
        }
        const entry = await tx.projectTimeEntry.create({ data: { code: await generateCode('ProjectTimeEntry', 'projects', undefined, tx), projectId: req.params.projectId, assignmentId: assignment.id, workerId: worker.id, workDate, regularHours: input.regularHours, overtimeHours: input.overtimeHours, notes: input.notes, submittedById: actor.id, submittedBy: formatAuditUser(actor), nativeTimesheetId }, include: entryInclude });
        await logAudit('CREATE', 'ProjectTimeEntry', entry.id, `Submitted ${input.regularHours}+${input.overtimeHours} hours for ${worker.code} from project. ${nativeTimesheetId ? 'Routed to Manpower approval.' : 'Operational project time only; no payroll or ledger posting.'}`, actor, tx);
        result.push(entry);
      }
      return result;
    });
    res.status(201).json(result);
  } catch (error) { fail(res, error); }
});
projectPersonnelRouter.post('/:projectId/timesheets/:id/review', async (req, res) => {
  const actor = (req as any).user;
  if (!manager(actor.role)) return res.status(403).json({ error: 'Project manager approval required.' });
  try {
    const status = req.body.status, note = String(req.body.note || '').trim().slice(0, 2000);
    if (!['APPROVED', 'REJECTED'].includes(status) || !note) throw fault('Approval decision and note are required.');
    const result = await withSerializableTransaction(async tx => {
      await project(tx, req.params.projectId, true);
      const entry = await tx.projectTimeEntry.findFirst({ where: { id: req.params.id, projectId: req.params.projectId } });
      if (!entry) throw fault('Project time entry not found.', 404);
      if (entry.nativeTimesheetId) throw fault('Department-linked worker time is approved through the existing Manpower workflow.', 409);
      if (entry.submittedById === actor.id) throw fault('A different project manager or authorized approver must review submitted time.', 403);
      if (entry.status === status) return entry;
      if (entry.status !== 'SUBMITTED') throw fault('Time has already been reviewed.', 409);
      const claim = await tx.projectTimeEntry.updateMany({ where: { id: entry.id, status: 'SUBMITTED' }, data: { status, reviewedAt: new Date(), reviewedBy: formatAuditUser(actor), reviewNote: note } });
      if (claim.count !== 1) throw fault('Time was reviewed concurrently.', 409);
      await logAudit('UPDATE', 'ProjectTimeEntry', entry.id, `${status} operational project time: ${note}. No automatic salary, payroll or ledger posting.`, actor, tx);
      return tx.projectTimeEntry.findUniqueOrThrow({ where: { id: entry.id }, include: entryInclude });
    }); res.json(result);
  } catch (error) { fail(res, error); }
});

projectPersonnelRouter.post('/:projectId/personnel/:assignmentId/end',async(req,res)=>{
 const actor=(req as any).user;
 try{
  const end=day(req.body.endDate),note=String(req.body.note||'').trim().slice(0,2000);
  if(!note||end>new Date())throw fault('An effective end date no later than today and a reason are required.');
  const result=await withSerializableTransaction(async db=>{
   await lockProject(db,req.params.projectId);
   const assignment=await db.workerAssignment.findFirst({where:{id:req.params.assignmentId,...projectScope(req.params.projectId)}});
   if(!assignment)throw fault('Assignment not found.',404);
   if(assignment.manpower_requirement_id)throw fault('End department mobilization through the Manpower workflow.',409);
   if(end<new Date(assignment.start_date.toISOString().slice(0,10)))throw fault('End date precedes assignment start.');
   if(await db.projectTimeEntry.findFirst({where:{assignmentId:assignment.id,workDate:{gt:end}}}))throw fault('Recorded time exists after this end date. Reconcile it first.',409);
   if(assignment.status==='ENDED'&&assignment.end_date?.getTime()===end.getTime())return assignment;
   if(!PROJECT_ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status))throw fault('Assignment is no longer active.',409);
   const row=await db.workerAssignment.update({where:{id:assignment.id},data:{status:'ENDED',end_date:end}});
   await logAudit('END_ASSIGNMENT','WorkerAssignment',row.id,`Ended direct project assignment: ${note}. Historical time and HR eligibility preserved.`,actor,db);return row;
  });res.json(result);
 }catch(error){fail(res,error);}
});
