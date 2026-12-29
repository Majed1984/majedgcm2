import { grossWorkTotal } from './project-claim-totals';
import {hasRetentionSettlement} from './project-financial-close';
import { getAvailableRetention, resolveClaimRetentionPolicy } from './contract-retention';
import crypto from 'node:crypto';
import { withSerializableTransaction, generateCode, logAudit, hasPermission } from '../utils';
import { finiteNumber, lockProject, projectFault, roundMoney, terminalProject } from './project-controls';
const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const ipcFields = ['cumulativeWorkVal', 'previousWorkVal', 'currentWorkVal', 'retentionRate', 'retentionDeducted', 'advanceDeducted', 'netPayable'];
async function requireRetentionCloseout(db:any,projectId:string) {
  const record=await db.projectCloseoutChecklist.findUnique({where:{projectId}});
  if (!record?.contractVerified || record.finalAcceptanceStatus!=="APPROVED" || !record.punchListClosed || !record.asBuiltDocsApproved)
    throw projectFault("Verify contract, final acceptance, punch list and as-built documents before releasing retention.",409);
  if (await db.projectSnagItem.count({where:{projectId,status:{not:"VERIFIED_CLOSED"}}}))
    throw projectFault("Close all outstanding defects before releasing retention.",409);
}
async function claimScope(db: any, projectId: string, body: any) {
  if (body.milestoneId && !await db.milestone.findFirst({ where: { id: body.milestoneId, projectId } })) throw projectFault('Milestone does not belong to this project.');
  if (body.stageId) { const stage = await db.stage.findFirst({ where: { id: body.stageId, milestone: { projectId } } }); if (!stage || (body.milestoneId && stage.milestoneId !== body.milestoneId)) throw projectFault('Stage does not belong to the selected project and milestone.'); }
}
export async function createProjectClaim(projectId: string, body: any, actor: any, ipc: boolean, key?: string) {
  return withSerializableTransaction(db=>createProjectClaimInTransaction(db,projectId,body,actor,ipc,key));
}

export async function createProjectClaimInTransaction(db:any,projectId:string,body:any,actor:any,ipc:boolean,key?:string) {
  if (!ipc && (ipcFields.some(k => k in body) || body.requestType === 'PROGRESS_BILLING')) throw projectFault('Cumulative claims must use the IPC calculation endpoint; derived financial fields cannot be supplied.');
    const project = await lockProject(db, projectId, false);

    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex');
    let replayCode: string | undefined;
    if (key) {
      if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw projectFault('Invalid submission key.');
      replayCode = 'CLM-' + crypto.createHash('sha256').update(JSON.stringify([projectId, actor.id, key])).digest('hex').slice(0, 32);
      const prior = await db.invoiceRequest.findUnique({ where: { code: replayCode } });
      if (prior) { if (prior.requestFingerprint !== fingerprint) throw projectFault('Submission key already belongs to another claim.', 409); return prior; }
    }
    if (terminalProject(project.status) && !(!ipc && body.requestType === 'RETENTION_RELEASE' && (project.status === 'COMPLETED' || project.status === 'ARCHIVED' && await hasRetentionSettlement(db,projectId)))) throw projectFault('Closed projects cannot create new claims. Use the authorized closeout/correction process.', 409);
    await claimScope(db, projectId, body);
    const records = await db.invoiceRequest.findMany({ where: { projectId, status: { not: 'REJECTED' } }, orderBy: { createdAt: 'asc' } });
    const type = ipc ? 'PROGRESS_BILLING' : String(body.requestType || 'PROGRESS');
    if (!['PROGRESS_BILLING', 'PROGRESS', 'MILESTONE_COMPLETION', 'ADVANCE_PAYMENT', 'RETENTION_RELEASE', 'MANUAL'].includes(type)) throw projectFault('Unknown claim kind.');
    const description = String(body.description || 'Project billing request').trim().slice(0, 4000);
    let data: any = { projectId, requestedById: actor.id, requestFingerprint: fingerprint, description, requestType: type, milestoneId: body.milestoneId || null, stageId: body.stageId || null, status: 'PENDING' };
    let retentionOverrideLog: { defaultRate: number; rate: number; reason: string | null } | null = null;
    if (ipc) {
      const cumulative = roundMoney(finiteNumber(body.cumulativeWorkVal, 'cumulativeWorkVal'));
      if (records.some((r: any) => r.requestType === 'PROGRESS_BILLING' && r.status === 'PENDING')) throw projectFault('Review the pending cumulative claim before submitting its successor.', 409);
      const earlier = records.filter((r: any) => Number(r.cumulativeWorkVal) > 0);
      const previous = earlier.length ? Math.max(...earlier.map((r: any) => Number(r.cumulativeWorkVal))) : 0;
      if (cumulative <= previous) throw projectFault('Cumulative value must exceed previously certified work.', 400, 'IPC_CUMULATIVE_BELOW_PREVIOUS');
      if (project.contractValue <= 0 || cumulative > project.contractValue + 0.001) throw projectFault('Cumulative work exceeds the authorized project value. Approve a variation first.', 400, 'IPC_EXCEEDS_CONTRACT_VALUE');
      const mixed = records.filter((r: any) => ['PROGRESS', 'MANUAL', 'MILESTONE_COMPLETION', 'QUANTITY'].includes(r.requestType));
      if (mixed.length) throw projectFault('Reconcile existing non-cumulative work claims before using cumulative billing.', 409);
      const retentionPolicy = await resolveClaimRetentionPolicy(db, projectId, body, actor);
      const rate = retentionPolicy.retentionRate;
      const advance = roundMoney(finiteNumber(body.advanceDeducted ?? 0, 'advanceDeducted'));
      const availableAdvance = roundMoney(records.filter((r: any) => r.requestType === 'ADVANCE_PAYMENT' && ['APPROVED', 'INVOICED'].includes(r.status)).reduce((s: number, r: any) => s + r.amount, 0) - records.reduce((s: number, r: any) => s + Number(r.advanceDeducted || 0), 0));
      if (advance > Math.max(0, availableAdvance) + 0.001) throw projectFault('Advance recovery exceeds the remaining approved advance.');
      const current = roundMoney(cumulative - previous), retention = roundMoney(current * rate / 100), net = roundMoney(current - retention - advance);
      if (net <= 0) throw projectFault('Net payable must be positive after deductions.');
      const progress = body.progressPercent === undefined || body.progressPercent === '' ? roundMoney(cumulative / project.contractValue * 100) : finiteNumber(body.progressPercent, 'progressPercent', 100);
      data = {
        ...data,
        amount: net,
        cumulativeWorkVal: cumulative,
        previousWorkVal: previous,
        currentWorkVal: current,
        retentionRate: rate,
        retentionDefaultRate: retentionPolicy.defaultRetentionRate,
        retentionOverrideReason: retentionPolicy.overrideReason,
        retentionOverriddenById: retentionPolicy.overriddenById,
        retentionDeducted: retention,
        advanceDeducted: advance,
        netPayable: net,
        progressPercent: progress,
      };
      if (retentionPolicy.isOverride) {
        retentionOverrideLog = {
          defaultRate: retentionPolicy.defaultRetentionRate,
          rate,
          reason: retentionPolicy.overrideReason,
        };
      }
    } else {
      const amount = roundMoney(finiteNumber(body.amount, 'amount'));
      if (amount <= 0) throw projectFault('Claim amount must be positive.');
      const used = records.filter((r: any) => r.requestType === type).reduce((s: number, r: any) => s + r.amount, 0);
      if (type === 'RETENTION_RELEASE') {
        if (project.contractId) {
          await db.contract.updateMany({ where: { id: project.contractId }, data: { updatedAt: new Date() } });
        }
        await requireRetentionCloseout(db, projectId);
        const retentionSummary = await getAvailableRetention(db, { projectId, contractId: project.contractId });
        if (amount > retentionSummary.available + 0.001) {
          throw projectFault('Release exceeds certified retention remaining.', 400, 'RETENTION_RELEASE_EXCEEDS_HELD');
        }
      } else if (type === 'ADVANCE_PAYMENT') {
        if (project.contractValue <= 0 || amount + used > project.contractValue + 0.001) throw projectFault('Advance exceeds authorized project value.');
      } else {
        if (records.some((r: any) => Number(r.cumulativeWorkVal) > 0)) throw projectFault('Use cumulative billing consistently; reconcile the existing IPC sequence first.', 409);
        const work = grossWorkTotal(records);
        if (project.contractValue > 0 && work + amount > project.contractValue + 0.001) throw projectFault('Claims exceed authorized project value.');
        if (type === 'MILESTONE_COMPLETION') {
          if (!body.milestoneId) throw projectFault('Milestone completion requires a milestone.');
          const milestone = await db.milestone.findUnique({ where: { id: body.milestoneId } });
          if (milestone.approvedProgress < 100) throw projectFault('Certify milestone completion before requesting completion billing.', 409);
          if (records.some((r: any) => r.requestType === type && r.milestoneId === body.milestoneId)) throw projectFault('This milestone already has a completion claim.', 409);
          if (milestone.estimatedValue > 0 && amount > milestone.estimatedValue + 0.001) throw projectFault('Claim exceeds milestone value.');
        }
      }
      data = { ...data, amount, progressPercent: finiteNumber(body.progressPercent ?? 0, 'progressPercent', 100) };
    }
    // A stable request key is optional for legacy callers, mandatory in the new UI.
    data.code = replayCode || await generateCode(ipc ? 'IPC' : 'BREQ', 'BillingRequest', undefined, db);
    const record = await db.invoiceRequest.create({ data });
    await logAudit('create', 'InvoiceRequest', record.id, `Created ${record.code}: ${description}`, actor, db);
    await logAudit('CREATE', 'Project', projectId, `Created billing request ${record.code}.`, actor, db);
    await logAudit('CLAIM_FINGERPRINT', 'InvoiceRequest', record.id, fingerprint, actor, db);
    if (retentionOverrideLog) {
      await logAudit(
        'RETENTION_OVERRIDE',
        'InvoiceRequest',
        record.id,
        `Overrode retention rate on ${record.code} from default ${retentionOverrideLog.defaultRate}% to ${retentionOverrideLog.rate}%${retentionOverrideLog.reason ? ` (Reason: ${retentionOverrideLog.reason})` : ''}`,
        actor,
        db
      );
    }
    return record;
}

// All rejection routes must restore the same units and cancel the same unissued billing record.
export async function releaseRejectedClaim(db:any, claim:any, actor:any) {
  await db.invoiceReadyRecord.updateMany({
    where:{source_key:{in:[claim.id,claim.code]},status:{in:["PENDING","READY"]}},
    data:{status:"CANCELLED"}
  });
  await db.boqMeasurement.updateMany({
    where:{projectId:claim.projectId,invoiceRequestId:claim.id,status:"INVOICED"},
    data:{invoiceRequestId:null,status:"CERTIFIED"}
  });
  await db.claimQuantityReservation.updateMany({
    where:{invoiceRequestId:claim.id,status:{in:["DRAFT_RESERVED","SUBMITTED","CERTIFIED"]}},
    data:{status:"RELEASED",releasedAt:new Date(),releasedBy:actor?.name || actor?.email || actor?.role || "Reviewer"}
  });
}

export async function assertProjectClaimApproval(db: any, id: string, actor: any) {
  const r = await db.invoiceRequest.findUnique({ where: { id } }); if (!r || !r.projectId) return;
  const p = await lockProject(db, r.projectId, false);
  if(p.status === 'ARCHIVED' && !(r.requestType==='RETENTION_RELEASE' && await hasRetentionSettlement(db,p.id))) throw projectFault('Archived project records are read-only.',409);
  if (r.requestedById && r.requestedById === actor.id) throw projectFault('Separation of duties: Requester cannot approve their own billing request.', 403);
  if (r.retentionOverriddenById && r.retentionOverriddenById === actor.id) throw projectFault('Separation of duties: The user who overrode the retention rate cannot approve this claim.', 403);
  if (r.status !== 'PENDING') return;
  const numeric = ['amount', 'cumulativeWorkVal', 'previousWorkVal', 'currentWorkVal', 'retentionRate', 'retentionDeducted', 'advanceDeducted', 'netPayable'];
  for (const k of numeric) if (r[k] !== null && r[k] !== undefined) finiteNumber(r[k], k, k === 'retentionRate' ? 100 : undefined);
  const related=await db.invoiceRequest.findMany({where:{projectId:p.id,id:{not:r.id},status:{not:'REJECTED'}}});
  const advanceRemaining=related.filter((x:any)=>x.requestType==='ADVANCE_PAYMENT'&&['APPROVED','INVOICED'].includes(x.status)).reduce((n:number,x:any)=>n+x.amount,0)-related.reduce((n:number,x:any)=>n+Number(x.advanceDeducted||0),0);
  if(Number(r.advanceDeducted||0)>Math.max(0,advanceRemaining)+0.001)throw projectFault('Advance recovery no longer matches the remaining approved advance.',409);
  if(r.requestType==='ADVANCE_PAYMENT'&&(p.contractValue<=0||r.amount+related.filter((x:any)=>x.requestType==='ADVANCE_PAYMENT').reduce((n:number,x:any)=>n+x.amount,0)>p.contractValue+0.001))throw projectFault('Advance exceeds current project value.',409);
  if(r.requestType==='RETENTION_RELEASE'){
    if (p.contractId) {
      await db.contract.updateMany({ where: { id: p.contractId }, data: { updatedAt: new Date() } });
    }
    await requireRetentionCloseout(db,p.id);
    const retentionSummary = await getAvailableRetention(db, { projectId: p.id, contractId: p.contractId, excludeClaimId: r.id });
    if (r.amount > retentionSummary.available + 0.001) {
      throw projectFault('Release no longer matches certified retention remaining.', 409, 'RETENTION_RELEASE_EXCEEDS_HELD');
    }
  }
  if (Number(r.cumulativeWorkVal) > 0) {
    if (r.requestType !== 'PROGRESS_BILLING') throw projectFault('Reconcile this legacy claim before approval.', 409);
    const earlier = await db.invoiceRequest.findMany({ where: { projectId: p.id, id: { not: r.id }, status: { in: ['APPROVED', 'INVOICED'] }, cumulativeWorkVal: { gt: 0 } } });
    const previous = earlier.length ? Math.max(...earlier.map((e: any) => Number(e.cumulativeWorkVal))) : 0;
    const current = roundMoney(r.cumulativeWorkVal - previous), retention = roundMoney(current * r.retentionRate / 100), net = roundMoney(current - retention - r.advanceDeducted);
    if (r.cumulativeWorkVal > p.contractValue + 0.001 || current <= 0 || Math.abs(r.previousWorkVal - previous) > 0.001 || Math.abs(r.currentWorkVal - current) > 0.001 || Math.abs(r.retentionDeducted - retention) > 0.001 || Math.abs(r.netPayable - net) > 0.001 || Math.abs(r.amount - net) > 0.001) throw projectFault('Claim sequence or calculations no longer match the approved project value. Reconcile before approval.', 409);
  } else if (!['ADVANCE_PAYMENT', 'RETENTION_RELEASE'].includes(r.requestType)) {
    const approved = related.filter((x:any)=>['APPROVED','INVOICED'].includes(x.status));
    if (p.contractValue > 0 && grossWorkTotal([...approved,r]) > p.contractValue + 0.001) throw projectFault('Approved claims would exceed project value.', 409);
  }
}
