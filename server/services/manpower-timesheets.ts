import { coversWorkDay, datedCrewMember } from "./crew-dates";
import {manpowerWorkConflict} from './project-access';
import crypto from 'node:crypto';
import { prisma, withSerializableTransaction, formatAuditUser, logAudit, notifyApproverRoles } from '../utils';
import { APPROVAL_ROUTING_MATRIX } from '../../src/lib/approvalRouting';
import { lockProject } from './project-controls';
import { projectOperation } from './project-operation';

export const manpowerTimeFault = (message: string, code: string, httpStatus = 409) => Object.assign(new Error(message), { httpStatus, code });
const day = (date: Date) => date.toISOString().slice(0, 10);
function calendarDate(value: unknown): Date {
  const input = typeof value === 'string' ? value : '';
  // Existing clients also send midnight ISO values. Require an actual calendar day before normalizing.
  if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(input)) throw manpowerTimeFault('A valid work-period date is required.', 'INVALID_ATTENDANCE_PERIOD', 400);
  const parsed = new Date(input);
  const start = new Date(input.slice(0, 10) + 'T00:00:00.000Z');
  if (!Number.isFinite(parsed.getTime()) || !Number.isFinite(start.getTime()) || day(start) !== input.slice(0, 10)) throw manpowerTimeFault('Invalid calendar date.', 'INVALID_ATTENDANCE_PERIOD', 400);
  return start;
}
function hours(value: unknown, field: string): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') throw manpowerTimeFault(`${field} requires a finite non-negative number.`, 'INVALID_TIMESHEET_HOURS', 400);
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER / 100) throw manpowerTimeFault(`${field} requires a finite non-negative number.`, 'INVALID_TIMESHEET_HOURS', 400);
  return n;
}
const sheetInclude = {
  workers: { include: { worker: true, deployment_group_worker: true } },
  payroll_records: { include: { worker: true } },
  invoice_records: { include: { client: true, worker: true } },
  payroll_batch_source: true,
};

/** Shared with project time: lock stable worker identities before checking work coverage. */
export async function lockManpowerWork(db: any, workerIds: string[]) {
  for (const id of [...new Set(workerIds)].sort()) await db.worker.update({ where: { id }, data: { updatedAt: new Date() } });
}
export async function assertUnclaimedManpowerWork(db: any, sheet: any) {
  const ids = [...new Set<string>(sheet.workers.map((w: any) => w.worker_id))];
  if(!ids.length)return;
  const start = new Date(day(sheet.period_start) + 'T00:00:00.000Z');
  const end = new Date(day(sheet.period_end) + 'T23:59:59.999Z');
  if(start>end)throw manpowerTimeFault('Invalid work period.','INVALID_ATTENDANCE_PERIOD',400);
  await lockManpowerWork(db,ids);
  const conflict=await manpowerWorkConflict(db,ids,start,end,sheet.id||'');
  if(conflict==='TIMESHEET')throw manpowerTimeFault('Work is already covered by another timesheet. Review the original source.','OVERLAPPING_TIMESHEET_OUTPUTS');
  if(conflict==='PROJECT_TIME')throw manpowerTimeFault('Project time already covers this worker and period. Review the original project-linked source.','DUPLICATE_PROJECT_TIME');
}

export type ManpowerTimesheetCommand = {
  groupId?: string;
  requirementId?: string;
  periodStart?: unknown;
  periodEnd?: unknown;
  workerAttendance?: unknown;
  notes?: string;
  fromOutputs?: boolean;
};

/** One creation path for general, requirement and output aliases; never creates financial outputs. */
export async function createManpowerTimesheet(command: ManpowerTimesheetCommand, actor: any, database: any = prisma) {
  const requestedStart = command.periodStart === undefined ? null : calendarDate(command.periodStart);
  const requestedEnd = command.periodEnd === undefined ? null : calendarDate(command.periodEnd);
  if (!command.fromOutputs && (!requestedStart || !requestedEnd)) throw manpowerTimeFault('Start and end dates are required.', 'INVALID_ATTENDANCE_PERIOD', 400);
  if (requestedStart && requestedEnd && requestedStart > requestedEnd) throw manpowerTimeFault('End date must not precede start.', 'INVALID_ATTENDANCE_PERIOD', 400);
  if (command.workerAttendance !== undefined && !Array.isArray(command.workerAttendance)) throw manpowerTimeFault('Worker attendance must be an array.', 'INVALID_TIMESHEET_HOURS', 400);
  if (command.fromOutputs && Array.isArray(command.workerAttendance) && command.workerAttendance.length) throw manpowerTimeFault('Output generation uses recorded attendance, not supplied hour overrides.', 'INVALID_TIMESHEET_HOURS', 400);
  const supplied = (command.workerAttendance || []) as any[];
  if (new Set(supplied.map(w => w?.worker_id)).size !== supplied.length || supplied.some(w => !w || typeof w.worker_id !== 'string')) throw manpowerTimeFault('Each worker must appear once in supplied attendance.', 'INVALID_TIMESHEET_HOURS', 400);

  const result = await withSerializableTransaction(async db => {
    const requestedGroup = command.groupId ? await db.deploymentGroup.findUnique({ where: { id: command.groupId } }) : null;
    if (command.groupId && !requestedGroup) throw manpowerTimeFault('Deployment group not found.', 'DEPLOYMENT_GROUP_NOT_FOUND', 404);
    if (requestedGroup && command.requirementId && requestedGroup.manpower_requirement_id !== command.requirementId) throw manpowerTimeFault('Deployment group does not belong to this requirement.', 'INVALID_TIMESHEET_SCOPE', 400);
    const requirementId = command.requirementId || requestedGroup?.manpower_requirement_id;
    if (!requirementId) throw manpowerTimeFault('Choose a deployment group or requirement.', 'INVALID_TIMESHEET_SCOPE', 400);
    const initial = await db.manpowerRequirement.findUnique({ where: { id: requirementId } });
    if (!initial) throw manpowerTimeFault('Requirement not found.', 'REQUIREMENT_NOT_FOUND', 404);
    if (initial.project_id) await lockProject(db, initial.project_id);
    await db.manpowerRequirement.update({ where: { id: requirementId }, data: { updated_at: new Date() } });
    const requirement = await db.manpowerRequirement.findUniqueOrThrow({ where: { id: requirementId } });
    if (['CANCELLED', 'CLOSED', 'COMPLETED', 'REJECTED'].includes(requirement.status)) throw manpowerTimeFault('The requirement is closed for new work.', 'MANPOWER_REQUIREMENT_CLOSED');
    const groups = await db.deploymentGroup.findMany({ where: { manpower_requirement_id: requirementId, ...(command.groupId ? { id: command.groupId } : {}) }, include: { workers: { include: { worker: true } } }, orderBy: { created_at: 'desc' } });
    if (!command.groupId && groups.length > 1) throw manpowerTimeFault('Select the deployment group explicitly when a requirement has multiple crews.', 'AMBIGUOUS_DEPLOYMENT_GROUP', 400);
    const group = groups[0] || null;
    if (group && (group.client_id !== requirement.client_id || group.contract_id !== requirement.contract_id || group.project_id && group.project_id !== requirement.project_id)) throw manpowerTimeFault('Crew and requirement references disagree. Reconcile the commercial source first.', 'INVALID_TIMESHEET_SCOPE');
    if (group?.stageId && !await db.stage.findFirst({where:{id:group.stageId,milestone:{projectId:requirement.project_id || ''}}})) throw manpowerTimeFault('Crew stage does not belong to the requirement project.', 'INVALID_TIMESHEET_SCOPE');
    if (group) await db.deploymentGroup.update({ where: { id: group.id }, data: { updated_at: new Date() } });
    const endLimit = requestedEnd ? new Date(requestedEnd.getTime() + 86400000 - 1) : null;
    const attendance = await db.attendance.findMany({ where: {
      ...(group ? { deployment_group_id: group.id } : { manpower_requirement_id: requirementId }),
      ...((requestedStart || endLimit) ? { work_date: { ...(requestedStart ? { gte: requestedStart } : {}), ...(endLimit ? { lte: endLimit } : {}) } } : {}),
    }, include:{worker_assignment:true}, orderBy: [{ work_date: 'asc' }, { id: 'asc' }] });
    if (!attendance.length && !supplied.length) throw manpowerTimeFault('No recorded attendance or explicit worker hours exist for this period.', 'NO_ATTENDANCE_RECORDS', 400);
    const start = requestedStart || new Date(day(attendance[0].work_date) + 'T00:00:00.000Z');
    const end = endLimit || new Date(day(attendance[attendance.length - 1].work_date) + 'T23:59:59.999Z');
    for (const record of attendance) {
      const assignment = record.worker_assignment;
      if (assignment?.worker_id !== record.worker_id || assignment.manpower_requirement_id !== requirementId ||
          !coversWorkDay(assignment,record.work_date) ||
          (group && !datedCrewMember(group,assignment,record.worker_id,record.work_date)))
        throw manpowerTimeFault("Attendance falls outside its crew assignment. Review the source before compiling.","ATTENDANCE_OUTSIDE_ASSIGNMENT");
    }
    const assignments = group ? [] : await db.workerAssignment.findMany({ where: { manpower_requirement_id: requirementId, status: { in: ['ACTIVE', 'MOBILIZED', 'DEPLOYED'] } }, include: { worker: true } });
    const members = group ? group.workers : assignments.map((a: any) => ({ worker_id: a.worker_id, worker: a.worker, id: null }));
    const rows: any[] = [];
    const seen = new Set<string>();
    for (const member of members) {
      const records = attendance.filter((a: any) => a.worker_id === member.worker_id);
      const override = supplied.find((a: any) => a.worker_id === member.worker_id);
      if (override) {
        const assignment = group ? await db.workerAssignment.findUnique({where:{id:member.worker_assignment_id || ""}}) : member;
        if (![start,end].every(date=>group ? datedCrewMember(group,assignment,member.worker_id,date) : coversWorkDay(assignment,date)))
          throw manpowerTimeFault("Split explicit hours at assignment boundaries.","ATTENDANCE_OUTSIDE_ASSIGNMENT");
      }
      // Preserve zero-hour roster members, but never duplicate the same worker's hours.
      if (seen.has(member.worker_id)) throw manpowerTimeFault('The crew contains repeated worker memberships. Reconcile the roster before compiling time.', 'AMBIGUOUS_CREW_MEMBERSHIP');
      seen.add(member.worker_id);
      if (member.worker.personnelDomain !== 'MANPOWER_WORKER') throw manpowerTimeFault('Only reviewed Manpower workers can enter new operational timesheets.', 'PERSONNEL_DOMAIN_MISMATCH');
      const regular = override?.regular_hours === undefined ? records.reduce((n: number, a: any) => n + hours(a.regular_hours, 'regular_hours'), 0) : hours(override.regular_hours, 'regular_hours');
      const overtime = override?.overtime_hours === undefined ? records.reduce((n: number, a: any) => n + hours(a.overtime_hours, 'overtime_hours'), 0) : hours(override.overtime_hours, 'overtime_hours');
      rows.push({ worker_id: member.worker_id, deployment_group_worker_id: member.id, regular_hours: regular, overtime_hours: overtime,
        holiday_hours: override?.holiday_hours === undefined ? records.reduce((n: number, a: any) => n + hours(a.holiday_hours ?? 0, 'holiday_hours'), 0) : hours(override.holiday_hours, 'holiday_hours'), absence_hours: override?.absence_hours === undefined ? 0 : hours(override.absence_hours, 'absence_hours'), leave_hours: override?.leave_hours === undefined ? 0 : hours(override.leave_hours, 'leave_hours'),
        approved_regular_hours: 0, approved_overtime_hours: 0, approved_holiday_hours: 0, notes: override ? 'Explicit hours submitted for independent review' : 'Aggregated from attendance; awaiting independent review' });
    }
    if (!rows.length) throw manpowerTimeFault('No workers exist on this source roster.', 'NO_ACTIVE_WORKERS', 400);
    if (attendance.some((a: any) => !seen.has(a.worker_id)) || supplied.some((a: any) => !seen.has(a.worker_id))) throw manpowerTimeFault('Attendance contains a worker outside the selected roster.', 'INVALID_TIMESHEET_SCOPE', 400);
    await lockManpowerWork(db, rows.map(r => r.worker_id));
    const overlapping = await db.groupTimesheet.findMany({ where: {
      period_start: { lte: end }, period_end: { gte: start },
      OR: [ ...(group ? [{ deployment_group_id: group.id }] : []), { workers: { some: { worker_id: { in: rows.map(r => r.worker_id) } } } } ],
    }, include: sheetInclude, orderBy: { created_at: 'asc' } });
    const exact = overlapping.find((s: any) => s.manpower_requirement_id === requirementId && s.deployment_group_id === (group?.id || null) && day(s.period_start) === day(start) && day(s.period_end) === day(end) && s.workers.length === rows.length && rows.every(r => s.workers.some((w: any) => w.worker_id === r.worker_id)));
    if (exact) {
      if (!rows.every(r => exact.workers.some((w: any) => w.worker_id === r.worker_id && w.regular_hours === r.regular_hours && w.overtime_hours === r.overtime_hours && w.holiday_hours === r.holiday_hours && w.absence_hours === r.absence_hours && w.leave_hours === r.leave_hours))) throw manpowerTimeFault('The source hours differ from the existing timesheet. Correct the original source instead of regenerating it.', 'TIMESHEET_SOURCE_CHANGED');
      return { statusCode: 200, timesheet: exact, idempotent: true };
    }
    if (overlapping.some((s: any) => s.status !== 'REJECTED')) throw manpowerTimeFault('Attendance overlaps an existing timesheet; reuse or review that source instead of generating duplicate work.', 'OVERLAPPING_TIMESHEET_OUTPUTS');
    await assertUnclaimedManpowerWork(db,{id:'',workers:rows,period_start:start,period_end:end});
    const totalRegular = hours(rows.reduce((n, r) => n + r.regular_hours, 0),'total regular hours'), totalOvertime = hours(rows.reduce((n, r) => n + r.overtime_hours, 0),'total overtime hours');
    const code = 'TS-WORK-' + crypto.createHash('sha256').update(JSON.stringify([requirementId, group?.id || null, day(start), day(end), rows.map(r => r.worker_id).sort()])).digest('hex').slice(0, 24).toUpperCase();
    const timesheet = await projectOperation(db, 'groupTimesheet', 'create', { data: {
      code, manpower_requirement_id: requirementId, deployment_group_id: group?.id || null,
      client_id: requirement.client_id, contract_id: requirement.contract_id, project_id: requirement.project_id,
      stageId: group?.stageId || null, submittedByUserId: actor.id,
      period_start: start, period_end: end, total_holiday_hours: hours(rows.reduce((n, r) => n + r.holiday_hours, 0),'total holiday hours'), status: 'PENDING_VERIFICATION', worker_count: rows.length,
      total_regular_hours: totalRegular, total_overtime_hours: totalOvertime, total_approved_regular_hours: 0, total_approved_overtime_hours: 0,
      submitted_by: formatAuditUser(actor), submitted_at: new Date(), send_back_comment: String(command.notes || '').slice(0, 4000), workers: { create: rows },
    }, include: sheetInclude });
    await logAudit(command.fromOutputs ? 'GENERATE_OUTPUTS' : 'CREATE', 'GroupTimesheet', timesheet.id, JSON.stringify({ code, status: timesheet.status, submitted_by: formatAuditUser(actor), attendanceIds: attendance.map((a: any) => a.id), periodStart: day(start), periodEnd: day(end), explicitHours: supplied, worker_count: rows.length, total_regular_hours: totalRegular, total_overtime_hours: totalOvertime, payroll_records_created: 0, invoice_records_created: 0 }), actor, db);
    return { statusCode: 201, timesheet, idempotent: false };
  }, { dbClient: database });

  if (!result.idempotent && result.timesheet?.id && database === prisma) {
    await notifyApproverRoles(
      APPROVAL_ROUTING_MATRIX.timesheet.requiredRoles,
      "Group Timesheet Pending Verification",
      `Timesheet ${result.timesheet.code} (${result.timesheet.worker_count} workers) requires independent verification by Manpower Manager, Admin, or Executive Director.`,
      { excludeUserId: actor?.id, projectId: result.timesheet.project_id }
    ).catch(() => {});
  }
  return result;
}
