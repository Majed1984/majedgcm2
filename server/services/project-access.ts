import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
const scope = new AsyncLocalStorage<{ userId: string; transaction?: any }>();
export function withProjectAccess<T>(user: { id: string; role: string }, next: () => T): T {
  return scope.run(['Project Manager', 'Supervisor'].includes(user.role) ? { userId: user.id } : undefined as any, next);
}
/** Trusted invariant query: returns only conflict type, never another project's data.
 * Ordinary scoped raw SQL stays forbidden. The supplied transaction remains active.
 */
export async function manpowerWorkConflict(db:any,workerIds:string[],start:Date,end:Date,ignoredTimesheetId=''):Promise<'TIMESHEET'|'PROJECT_TIME'|null>{
  const ids=[...new Set(workerIds)];
  if(!ids.length)return null;
  if(ids.some(id=>typeof id!=='string'||!id)||!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||start>end)throw new Error('Invalid work-claim bounds.');
  const postgres=/^postgres(?:ql)?:/.test(process.env.DATABASE_URL||'');
  const from=postgres?start:start.getTime(),to=postgres?end:end.getTime();
  return scope.run(undefined as any,async()=>{
    const other=await db.$queryRaw(Prisma.sql`SELECT 1 AS present FROM "GroupTimesheetWorker" w JOIN "GroupTimesheet" t ON t."id"=w."group_timesheet_id" WHERE w."worker_id" IN (${Prisma.join(ids)}) AND t."id"<>${ignoredTimesheetId} AND t."status"<>'REJECTED' AND t."period_start"<=${to} AND t."period_end">=${from} LIMIT 1`);
    if(other.length)return 'TIMESHEET';
    const project=await db.$queryRaw(Prisma.sql`SELECT 1 AS present FROM "ProjectTimeEntry" p LEFT JOIN "GroupTimesheet" n ON n."id"=p."nativeTimesheetId" WHERE p."workerId" IN (${Prisma.join(ids)}) AND p."workDate">=${from} AND p."workDate"<=${to} AND p."status"<>'REJECTED' AND (p."nativeTimesheetId" IS NULL OR p."nativeTimesheetId"<>${ignoredTimesheetId}) AND (p."nativeTimesheetId" IS NULL OR n."status"<>'REJECTED') LIMIT 1`);
    return project.length?'PROJECT_TIME':null;
  });
}
const denied = () => Object.assign(new Error('Assigned project access required.'), { httpStatus: 403 });
const paths: Record<string, string[]> = {
  Project: [], ProjectControlRecord: ['project'], Milestone: ['project'], Stage: ['milestone','project'], StageCostLineItem: ['stage','milestone','project'],
  InvoiceRequest: ['project'], ProjectScope: ['project'], ProjectCost: ['project'], ProjectAmendment: ['project'], ProjectDocument: ['project'], ProjectAudit: ['project'],
  ProjectRequisition: ['project'], ProjectTimeEntry: ['project'], ProjectEquipmentDispatch: ['requisition','project'],
  ManpowerRequirement: ['project'], ManpowerRequirementLine: ['manpower_requirement','project'], WorkerAssignment: ['Project'], DeploymentGroup: ['manpower_requirement','project'], DeploymentGroupWorker: ['manpower_requirement','project'], MobilizationRecord: ['manpower_requirement','project'], Attendance: ['manpower_requirement','project'], GroupTimesheet: ['manpower_requirement','project'], GroupTimesheetWorker: ['group_timesheet','manpower_requirement','project'],
  EquipmentAssignment: ['project'], EquipmentUsage: ['assignment','project'], EquipmentTimesheet: ['project'],
  BoqItem: ['project'], BoqMeasurement: ['project'],
  Subcontract: ['project'], SubcontractIpc: ['project'], SubcontractBackcharge: ['project'], ProjectWipRun: ['project'],
  DailySiteReport: ['project'], ProjectRfi: ['project'], ProjectSnagItem: ['project'], ProjectDlpRecord: ['project'],
  ProjectLocation: ['project'], ProjectSector: ['project'], ProjectCalendar: ['project'], ScheduleBaseline: ['project'],
  ScheduleImportBatch: ['project'], ProjectActivity: ['project'], ActivityDependency: ['project'],
  ActivityBoqLink: ['project'], BoqLocationAllocation: ['project'], ProjectReadinessGate: ['project'],
  ProgressMeasurementEntry: ['project'], ProjectDelayEvent: ['project'], ClaimQuantityReservation: ['project'],
  ProjectCloseoutChecklist: ['project'],
  PayrollReadyRecord: ['manpower_requirement','project'], InvoiceReadyRecord: ['Project'], PurchaseOrder: ['requisition','project'], PoItem: ['po','requisition','project'], Grn: ['po','requisition','project'], VendorBill: ['po','requisition','project'], VendorBillItem: ['bill','po','requisition','project'], EquipmentFuelLog: ['project'], MaterialMovement: ['project'],
  SiteMaterialRequisition: ['project'], SiteMaterialRequisitionItem: ['requisition','project'],
};
const bound = new WeakSet<object>();
export function installProjectAccess(db: any) {
  if (bound.has(db)) return; bound.add(db);
  const transaction = db.$transaction.bind(db);
  db.$transaction = (input: any, options?: any) => {
    const current=scope.getStore();
    if (!current) return transaction(input,options);
    if (typeof input !== 'function') throw denied();
    return transaction((tx:any)=>scope.run({...current,transaction:tx},()=>input(tx)),options);
  };
  const models: any = Object.fromEntries(Prisma.dmmf.datamodel.models.map(m => [m.name, m]));
  // Resolve field names from the schema; do not rely on relation casing.
  for (const [model, path] of Object.entries(paths)) {
    let current = models[model];
    const resolved: string[] = [];
    for (const hint of path) {
      const field = current?.fields.find((f: any) => f.kind === 'object' && f.name.toLowerCase() === hint.toLowerCase());
      if (!field) throw new Error(`Project scope relation missing: ${model}.${hint}`);
      resolved.push(field.name); current = models[field.type];
    }
    if (paths[model]) paths[model] = resolved;
  }
  function predicate(model: string, userId: string): any {
    if (model === 'ContractScopeRoute') return {contract:{projects:{some:{memberships:{some:{userId}}}}}};
    if (model === 'Contract') return { OR: [{projects:{none:{}}},{projects:{some:{memberships:{some:{userId}}}}}] };
    if (model === 'FinanceInvoice') return { OR: [{request:{project:{memberships:{some:{userId}}}}},{groupTimesheet:{manpower_requirement:{project:{memberships:{some:{userId}}}}}},{readyRecords:{some:{Project:{memberships:{some:{userId}}}}}}] };
    if (model === 'InvoiceReadyRecord') return {OR:[{Project:{memberships:{some:{userId}}}},{manpower_requirement:{project:{memberships:{some:{userId}}}}},{group_timesheet:{manpower_requirement:{project:{memberships:{some:{userId}}}}}}]};
    if (model === 'ProjectMembership') return { project: { memberships: { some: { userId } } } };
    if (model === 'Notification') return { OR: [{ userId }, { project: { memberships: { some: { userId } } } }, { projectId: null, userId: null }] };
    if (model === 'AuditLog') return { NOT: { entity: { in: Object.keys(paths).concat(['Document','Contract','FinanceInvoice']) } } };
    if (model === 'Document') return { OR: [{ project: { memberships: { some: { userId } } } }, { projectId: null, NOT: { entityType: { in: ['Project','project','PROJECT','Milestone','Stage'] } } }] };
    if (!(model in paths)) return null;
    return paths[model].reduceRight<any>((value, field) => ({ [field]: value }), { memberships: { some: { userId } } });
  }
  function includes(model: string, args: any, userId: string) {
    for (const key of ['include','select']) if (args[key]) {
      const count=args[key]._count;
      if(count){
        const selected=count===true?Object.fromEntries((models[model]?.fields||[]).filter((f:any)=>f.kind==='object'&&f.isList).map((f:any)=>[f.name,true])):{...(count.select||{})};
        for(const [name,value] of Object.entries(selected)){const field=models[model]?.fields.find((f:any)=>f.name===name);const filter=field&&predicate(field.type,userId);if(value&&filter)selected[name]={where:{AND:[typeof value==='object'?(value as any).where||{}:{},filter]}};}
        args[key]={...args[key],_count:{select:selected}};
      }

      args[key] = { ...args[key] };
      for (const [name, value] of Object.entries(args[key])) {
        const field = models[model]?.fields.find((f: any) => f.name === name && f.kind === 'object');
        if (!field || !value) continue;
        const nested = value === true ? {} : { ...(value as any) }, filter = predicate(field.type, userId);
        if (field.isList && filter) nested.where = { AND: [nested.where || {}, filter] };
        includes(field.type, nested, userId); args[key][name] = Object.keys(nested).length ? nested : true;
      }
    }
  }
  async function validateWrites(model: string, data: any) {
    if (!data || typeof data !== 'object') return;
    if (model === 'ProjectMembership') throw denied();
    if (model === 'WorkerAssignment' && data.project_id !== undefined) { if (data.projectId !== undefined && data.projectId !== data.project_id) throw denied(); data.projectId = data.project_id; }
    for (const relation of models[model]?.fields.filter((f: any) => f.kind === 'object') || []) {
      const target = relation.type;
      const delegate = target[0].toLowerCase() + target.slice(1);
      if (predicate(target,scope.getStore()!.userId)) {
        for (let i = 0; i < (relation.relationFromFields || []).length; i++) {
          const key = relation.relationFromFields[i];
          if (key in data) { const value=data[key] && typeof data[key]==='object' && 'set' in data[key] ? data[key].set : data[key]; if (value != null && !await (scope.getStore()?.transaction || db)[delegate].findFirst({ where: { [relation.relationToFields[i]]: value }, select: { id: true } })) throw denied(); }
        }
      }
      const value = data[relation.name];
      if (!value) continue;
      if (target === 'ProjectMembership') throw denied();
      if (predicate(target,scope.getStore()!.userId)) for (const action of ['connect','set','disconnect','delete','update','upsert','deleteMany','updateMany']) {
        for (const entry of [value[action] || []].flat()) {
          if (entry === true || !await (scope.getStore()?.transaction || db)[delegate].findFirst({ where: entry.where || entry, select: { id: true } })) throw denied();
        }
      }
      for (const entry of [value.create || [], value.update || [], value.upsert?.create || [], value.upsert?.update || [], value.createMany?.data || []].flat()) await validateWrites(target, entry.data || entry);
    }
  }
  db.$use(async (params: any, next: any) => {
    const current = scope.getStore(); if (!current) return next(params);
    if (!params.model) {
      if (['queryRaw','executeRaw','queryRawUnsafe','executeRawUnsafe'].includes(params.action)) throw denied();
      return next(params);
    }
    params.args = { ...(params.args || {}) };
    const filter = predicate(params.model, current.userId);
    if (filter && !['create','createMany'].includes(params.action)) { const { AND, ...rest } = params.args.where || {}; params.args.where = { ...rest, AND: [...(Array.isArray(AND) ? AND : AND ? [AND] : []), filter] }; }
    includes(params.model, params.args, current.userId);
    if (['create','createMany','update','updateMany','upsert','delete','deleteMany'].includes(params.action)) {
      if (params.model === 'ProjectMembership') throw denied();
      if(params.action==='create' && params.model in paths && params.model!=='Project') {
        const relation=models[params.model]?.fields.find((f:any)=>f.name===paths[params.model][0]);
        const data=params.args.data||{};
        if(relation && !(relation.relationFromFields||[]).some((field:string)=>data[field]!=null) && !data[relation.name]) throw denied();
      }

      if (params.model === 'Project' && params.action === 'create') {
        await validateWrites(params.model, params.args.data);
        params.args.data = { ...params.args.data, memberships: { create: { userId: current.userId, assignedBy: current.userId } } };
      } else {
        if (params.model === 'Project' && params.action === 'createMany') throw denied();
        for (const data of [params.args.data || [], params.args.create || [], params.args.update || []].flat()) await validateWrites(params.model, data);
      }
    }
    return next(params);
  });
}
