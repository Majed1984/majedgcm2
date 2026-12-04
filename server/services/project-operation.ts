import { withSerializableTransaction } from '../utils';
import { lockProject, projectFault } from './project-controls';

/** Protect legacy departmental entry points as well as project-originated operations. */
export async function projectOperation(db: any, model: string, operation: 'create' | 'update' | 'updateMany' | 'delete' | 'deleteMany', args: any): Promise<any> {
  const run = async (tx: any) => {
    const oldRows = operation === 'create' ? [] : typeof args.where?.id === 'string' && Object.keys(args.where).length === 1 ? [await tx[model].findUnique({ where: args.where })].filter(Boolean) : await tx[model].findMany({ where: args.where, take: 1001 });
    if(oldRows.length > 1000) throw projectFault('Process project operations in batches of at most 1000 records.');
    const inputs = [...(operation === 'create' ? [] : oldRows), ...(Array.isArray(args.data) ? args.data : [args.data || {}])];
    const projectIds = new Set<string>();
    const scalar = (value: any) => value && typeof value === 'object' && 'set' in value ? value.set : value;
    const add = (input: any) => { const id = scalar(input); if(typeof id === 'string' && id) projectIds.add(id); };
    for(const data of inputs) {
      add(data.projectId); add(data.project_id); add(data.project?.connect?.id); add(data.Project?.connect?.id);
      const requirementId = scalar(data.manpower_requirement_id) || data.manpower_requirement?.connect?.id;
      if(requirementId) { const r = await tx.manpowerRequirement.findUnique({ where: { id: requirementId }, select: { project_id: true } }); add(r?.project_id); }
      const requisitionId = scalar(data.requisitionId) || data.requisition?.connect?.id;
      if(requisitionId) { const r = await tx.siteMaterialRequisition.findUnique({ where: { id: requisitionId }, select: { projectId: true } }); add(r?.projectId); }
      const assignmentId = scalar(data.assignmentId) || scalar(data.worker_assignment_id) || data.assignment?.connect?.id || data.worker_assignment?.connect?.id;
      if(assignmentId && model === 'equipmentUsage') { const a = await tx.equipmentAssignment.findUnique({ where: { id: assignmentId }, select: { projectId: true } }); add(a?.projectId); }
      if(assignmentId && model !== 'equipmentUsage') { const a = await tx.workerAssignment.findUnique({ where: { id: assignmentId }, select: { projectId: true, project_id: true, manpower_requirement: { select: { project_id: true } } } }); add(a?.projectId); add(a?.project_id); add(a?.manpower_requirement?.project_id); }
    }
    const fields = Object.keys(args.data || {});
    const neutral = ['update', 'updateMany'].includes(operation) && fields.every(k => ['id', 'updatedAt'].includes(k)) && (!args.data.id || oldRows.every((r: any) => r.id === args.data.id));
    const closeout = ['update', 'updateMany'].includes(operation) && ['CLOSED', 'CANCELLED', 'REJECTED', 'RETURNED', 'ENDED', 'DEMOBILIZED', 'COMPLETED', 'PAYROLL_READY', 'INVOICE_READY', 'INVOICED', 'FULLY_RECEIVED', 'GRN_PENDING', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(args.data?.status) && fields.every(k => ['status', 'updatedAt', 'endDate', 'end_date', 'returnedAt', 'notes', 'approved_by', 'approved_at'].includes(k));
    const costRows=oldRows.length?oldRows.map((r:any)=>({...r,...(args.data||{})})):Array.isArray(args.data)?args.data:[args.data||{}];
    const sourceCost=model==='projectCost'&&costRows.every((r:any)=>typeof r.sourceModule==='string'&&r.sourceModule.trim()&&r.sourceModule.toUpperCase()!=='MANUAL');
    // Inbound stock and source-owned settlement remain possible after site completion.
    const inbound = model === 'materialMovement' && operation === 'create' && args.data?.type === 'RECEIVE';
    for(const id of [...projectIds].sort()) { const p = await lockProject(tx, id, !(neutral || closeout || inbound || sourceCost)); if(p.status === 'ARCHIVED' && !neutral) throw projectFault('Archived project records are read-only.', 409); }
    return tx[model][operation](args);
  };
  return typeof db.$transaction === 'function' ? withSerializableTransaction(run, { dbClient: db }) : run(db);
}
