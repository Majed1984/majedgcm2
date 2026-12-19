import {evaluateDispatchComplianceGate} from '../modules/fleet/fleet-compliance.service';
import {evaluateWorkerComplianceGate} from '../modules/manpower/manpower-compliance.service';
import {hasPermission,logAudit} from '../utils';

type Target = {workerId:string; equipment?:undefined} | {equipment:{id:string;[key:string]:any};workerId?:undefined};
type Entry = 'fleet'|'project'|'manpower'|'enterprise';
type Review = {actor?:{id:string;role:string};reason?:string;operator?:boolean;code?:string;loadedWorker?:any};

export async function dispatchEligibility(db:any,entry:Entry,target:Target,date:Date,review:Review={}) {
  date=new Date(Math.max(Date.now(),date.getTime()));
  if(!Number.isFinite(date.getTime())) throw Object.assign(new Error("Invalid dispatch date."),{httpStatus:400,statusCode:400});
  const gate=target.equipment
    ? evaluateDispatchComplianceGate(target.equipment as any,date,{requireExpiryDates:true})
    : await evaluateWorkerComplianceGate(db,target.workerId!,date,{requireExpiryDates:true,operator:review.operator,loadedWorker:review.loadedWorker});
  const {blockingReasons,warnings}=gate;
  if(review.operator && review.code && blockingReasons.some(r=>r.includes("TERMINATED")))
    throw Object.assign(new Error("Terminated operator cannot be assigned."),{statusCode:400,httpStatus:400,code:"OPERATOR_TERMINATED"});
  const reason=typeof review.reason==='string'?review.reason.trim():'';
  const actor=review.actor;
  let overridden=false;
  if(blockingReasons.length && actor?.id && reason.length>=5 &&
      !blockingReasons.some(r=>/not found|HR status|REVOKED/i.test(r)) &&
      hasPermission(actor.role,entry==='project'||entry==='fleet'?'fleet':'manpower','approve')) {
    await logAudit('OVERRIDE',target.equipment?'Equipment':'Worker',target.equipment?.id??target.workerId!,
      JSON.stringify({entry,approverId:actor.id,reason,blockingReasons,through:date.toISOString()}),actor,db);
    overridden=true;
  }
  const blocked=blockingReasons.length>0 && !overridden;
  if(blocked && review.code) throw Object.assign(new Error('Compliance gate blocked dispatch: '+blockingReasons.join('; ')),
    {httpStatus:409,statusCode:409,code:review.code,blockingReasons});
  return {status:blocked?'BLOCKED':'PASSED',overridden,blockingReasons,warnings,checkedAt:date.toISOString()};
}

export function requireCrewEligibility(tx:any,workerId:string,req:any,date=new Date()) {
  return dispatchEligibility(tx,'manpower',{workerId},date,{actor:req.user,code:'COMPLIANCE_GATE_BLOCKED',
    reason:req.body?.complianceOverride===true?req.body.complianceOverrideReason:undefined});
}
