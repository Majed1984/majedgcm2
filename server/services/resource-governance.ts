import {projectOperation} from './project-operation';
import {purchaseOrderNeedsReconciliation} from './project-financial-close';
import crypto from 'node:crypto';
import { hasPermission, formatAuditUser, logAudit, roundHalala, isSameActor } from '../utils';
import { projectRequestProgress } from './project-request-progress';
const error=(message:string,status=409)=>Object.assign(new Error(message),{httpStatus:status});
export const governanceInclude:any={project:true,manpower:{include:{lines:true,assignments:true,group_timesheets:true,payroll_records:{include:{payroll_batch:true}}}},material:{include:{items:true,purchaseOrders:{include:{items:true,vendorBills:{include:{billItems:true}}}}}},dispatches:{include:{assignment:{include:{usages:true}},commitment:true}}};
export function canReviewResourceChange(role:string,record:any){return record.fulfilmentMode==='PROJECT' ? role==='Project Manager'||hasPermission(role,'projects','approve') : hasPermission(role,record.kind==='EQUIPMENT'?'fleet':record.kind==='MANPOWER'?'manpower':'procurement','approve');}
export function receiptLines(record:any){return projectRequestProgress(record).lines.map((line:any,index:number)=>({...line,key:record.kind==='MATERIAL'&&record.material?record.material.items[index].id:String(index)}));}
async function locked(tx:any,projectId:string,id:string){
 const claim=await tx.projectRequisition.updateMany({where:{id,projectId},data:{updatedAt:new Date()}});if(!claim.count)throw error('Project request is unavailable.',404);
 return tx.projectRequisition.findUniqueOrThrow({where:{id},include:governanceInclude});
}
const terminal=(r:any)=>['CLOSED','CANCELLED','REJECTED'].includes(r.status)||['CLOSED','CANCELLED','REJECTED'].includes(r.manpower?.status||r.material?.status);
const text=(v:any,max=2000)=>typeof v==='string'?v.trim().slice(0,max):'';
function history(details:any,key:string,entry:any){if((details[key]||[]).length>=500)throw error('The request history limit was reached. Open a replacement request.');details[key]=[...(details[key]||[]),entry];}
function idle(record:any){
 const d=JSON.parse(record.details);
 if(record.dispatches.length||record.manpower?.assignments.length||record.manpower?.group_timesheets.length||record.material?.purchaseOrders.length||(d.fulfilments||[]).length||(d.receipts||[]).flatMap((e:any)=>e.lines).some((e:any)=>e.acceptedQuantity>0)||(d.siteIssues||[]).length)throw error('Operational work has started. Resolve deliveries, returns and financial records in the responsible module before changing this request.');
}
export async function recordReceipt(tx:any,actor:any,projectId:string,id:string,body:any,key:string){
 if(!['Supervisor','Project Manager'].includes(actor.role)&&!hasPermission(actor.role,'projects','approve'))throw error('Assigned site receipt authority required.',403);
 const r=await locked(tx,projectId,id),d=JSON.parse(r.details),reference=text(body.reference,200),note=text(body.note),decision=body.decision;
 if(!/^[A-Za-z0-9_-]{8,100}$/.test(key)||!reference||!note||!['ACCEPTED','SHORT','REJECTED'].includes(decision)||!Array.isArray(body.lines))throw error('Receipt reference, decision, quantities and note are required.',400);
 const hash=crypto.createHash('sha256').update(JSON.stringify({reference,note,decision,lines:body.lines})).digest('hex'),prior=(d.receipts||[]).find((e:any)=>e.key===key);
 if(prior){if(prior.hash!==hash)throw error('Receipt key belongs to a different submission.');return r;}
 const referenced=(d.receipts||[]).find((e:any)=>e.reference===reference);if(referenced){if(referenced.hash!==hash)throw error('Receipt reference already belongs to a different recorded delivery.');return r;}
 if(terminal(r))throw error('Closed or rejected requests cannot accept new receipts.');
 const lines=receiptLines(r);if(body.lines.length>lines.length||new Set(body.lines.map((l:any)=>l.key)).size!==body.lines.length)throw error('Invalid receipt lines.',400);
 const accepted=body.lines.map((line:any)=>{const source=lines.find((l:any)=>l.key===line.key),quantity=line.acceptedQuantity;
  if(!source||typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<0||(r.kind!=='MATERIAL'&&!Number.isInteger(quantity)))throw error('Valid accepted quantities are required.',400);
  const previous=(d.receipts||[]).flatMap((e:any)=>e.lines).filter((e:any)=>e.key===line.key).reduce((sum:number,e:any)=>sum+e.acceptedQuantity,0);
  if(previous+quantity>source.fulfilled+0.000001)throw error('Accepted quantity exceeds the dispatched, mobilized or received source quantity.');
  return {key:line.key,description:source.description,acceptedQuantity:Math.round(quantity*1e6)/1e6};});
 if(decision==='REJECTED'&&accepted.some((l:any)=>l.acceptedQuantity>0))throw error('A rejected receipt cannot accept quantities.',400);
 if(decision==='ACCEPTED'&&!accepted.some((l:any)=>l.acceptedQuantity>0))throw error('Record a positive accepted quantity.',400);
 history(d,'receipts',{key,hash,reference,note,decision,lines:accepted,receivedBy:formatAuditUser(actor),at:new Date().toISOString()});
 if(decision!=='ACCEPTED')history(d,'siteIssues',{key,decision,reference,note,raisedBy:formatAuditUser(actor),at:new Date().toISOString()});
 if(decision!=='ACCEPTED')await tx.notification.create({data:{code:'NOT-SITE-'+crypto.randomUUID(),projectId:r.projectId,role:r.fulfilmentMode==='PROJECT'?'Project Manager':r.kind==='EQUIPMENT'?'Fleet Manager':r.kind==='MANPOWER'?'Manpower Manager':'Procurement Manager',title:'Project site delivery issue',message:`${r.code}: ${decision} receipt ${reference}. Record corrective action in the resource review queue.`}});
 await tx.projectRequisition.update({where:{id:r.id},data:{details:JSON.stringify(d)}});
 await logAudit('SITE_RECEIPT','ProjectRequisition',r.id,`Recorded ${decision} site receipt ${reference}; operational quantities only, no automatic financial posting.`,actor,tx);
 return tx.projectRequisition.findUniqueOrThrow({where:{id:r.id},include:governanceInclude});
}
export async function proposeResourceChange(tx:any,actor:any,projectId:string,id:string,body:any,key:string){
 if(!hasPermission(actor.role,'projects','edit'))throw error('Project request management required.',403);
 const r=await locked(tx,projectId,id),d=JSON.parse(r.details),note=text(body.note);
 if(terminal(r)||!['CANCEL','AMEND_TIMING'].includes(body.action)||!note||!/^[A-Za-z0-9_-]{8,100}$/.test(key))throw error('An open request, change action, submission key and reason are required.',400);
 idle(r);
 const change:any={id:key,action:body.action,note,requestedBy:formatAuditUser(actor),at:new Date().toISOString()};
 if(body.action==='AMEND_TIMING'){
  const title=text(body.title,200),startDate=text(body.startDate,10),endDate=text(body.endDate,10);
  const valid=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v).getTime())&&new Date(v).toISOString().slice(0,10)===v;
  if(!title||!valid(startDate)||(endDate&&!valid(endDate))||(r.kind==='EQUIPMENT'&&!endDate)||(endDate&&endDate<startDate))throw error('Provide a title and valid planned dates.',400);
  change.title=title;change.startDate=startDate;change.endDate=endDate||null;
 }
 const hash=crypto.createHash('sha256').update(JSON.stringify({...change,at:undefined,requestedBy:undefined})).digest('hex');
 const previous=(d.changeHistory||[]).find((e:any)=>e.id===key);if(previous){if(previous.hash!==hash)throw error('Change key belongs to a different reviewed request.');return r;}
 if(d.pendingChange){if(d.pendingChange.id===key&&d.pendingChange.hash===hash)return r;throw error('The responsible owner must resolve the pending change first.');}
 d.pendingChange={...change,hash};await tx.projectRequisition.update({where:{id:r.id},data:{details:JSON.stringify(d)}});
 await logAudit('REQUEST_CHANGE_PROPOSED','ProjectRequisition',r.id,`Proposed ${change.action}: ${note}`,actor,tx);
 const role=r.fulfilmentMode==='PROJECT'?'Project Manager':r.kind==='EQUIPMENT'?'Fleet Manager':r.kind==='MANPOWER'?'Manpower Manager':'Procurement Manager';
 await tx.notification.create({data:{code:'NOT-CHANGE-'+crypto.randomUUID(),role,projectId:r.projectId,title:'Project request change needs review',message:`${r.code}: ${change.action}. Review the resource request change queue.`}});return r;
}
export async function reviewResourceChange(tx:any,actor:any,projectId:string,id:string,body:any){
 const r=await locked(tx,projectId,id),d=JSON.parse(r.details),change=d.pendingChange,note=text(body.note);
 if(!canReviewResourceChange(actor.role,r))throw error('Responsible owner approval required.',403);
 if(!change||change.id!==body.changeId||!note||!['APPROVED','REJECTED'].includes(body.decision))throw error('The current change reference, decision and review note are required.',400);
 if(change.requestedBy && isSameActor(change.requestedBy, actor, String(actor?.role || '')))throw error('Separation of Duties violation: Change requester cannot review their own resource change.',403);
 if(terminal(r))throw error('This request is already closed.');
 const data:any={};
 if(body.decision==='APPROVED'){
  idle(r);
  if(change.action==='CANCEL'){
   data.status='CANCELLED';
   if(r.manpowerId)await tx.manpowerRequirement.update({where:{id:r.manpowerId},data:{status:'CANCELLED'}});
   if(r.materialId){
    const costs=await tx.projectCost.findMany({where:{projectId:r.projectId,sourceModule:'SMR',description:`Budget Commitment for SMR ${r.material.code}`}});
    if(costs.some((c:any)=>c.actualCost!==0))throw error('Actual costs must be reversed through their source before cancellation.');
    change.releasedCommitments=costs.map((c:any)=>({id:c.id,estimatedCost:c.estimatedCost}));
    await projectOperation(tx,'projectCost','updateMany',{where:{id:{in:costs.map((c:any)=>c.id)}},data:{estimatedCost:0}});
    await tx.siteMaterialRequisition.update({where:{id:r.materialId},data:{status:'CANCELLED'}});
   }
  }else{
   Object.assign(data,{title:change.title,startDate:new Date(change.startDate),endDate:change.endDate?new Date(change.endDate):null});
   if(r.manpowerId)await tx.manpowerRequirement.update({where:{id:r.manpowerId},data:{request_title:change.title,required_start_date:data.startDate,expected_end_date:data.endDate}});
   if(r.materialId)await tx.siteMaterialRequisition.update({where:{id:r.materialId},data:{requiredDate:data.startDate,notes:`${change.title}\n${d.notes||''}`}});
  }
 }
 history(d,'changeHistory',{...change,decision:body.decision,reviewedBy:formatAuditUser(actor),reviewNote:note,reviewedAt:new Date().toISOString()});delete d.pendingChange;
 await tx.projectRequisition.update({where:{id:r.id},data:{...data,details:JSON.stringify(d)}});await logAudit('REQUEST_CHANGE_REVIEWED','ProjectRequisition',r.id,`${body.decision} ${change.action}: ${note}`,actor,tx);
}
export async function resolveSiteIssue(tx:any,actor:any,projectId:string,id:string,body:any){
 const r=await locked(tx,projectId,id),d=JSON.parse(r.details),issue=(d.siteIssues||[]).find((e:any)=>e.key===body.issueKey),reference=text(body.reference,200),note=text(body.note);
 if(!canReviewResourceChange(actor.role,r))throw error('Responsible owner approval required.',403);
 if(terminal(r)||!issue||!reference||!note||!['CORRECTED','RETURNED'].includes(body.resolution))throw error('Current issue, resolution, supporting reference and note are required.',400);
 history(d,'siteIssueHistory',{...issue,resolution:body.resolution,resolutionReference:reference,resolutionNote:note,resolvedBy:formatAuditUser(actor),resolvedAt:new Date().toISOString()});
 d.siteIssues=d.siteIssues.filter((e:any)=>e.key!==issue.key);if(!d.siteIssues.length)delete d.siteIssues;
 await tx.projectRequisition.update({where:{id:r.id},data:{details:JSON.stringify(d)}});await logAudit('SITE_ISSUE_RESOLVED','ProjectRequisition',r.id,`${body.resolution} site issue ${issue.reference}, supporting reference ${reference}: ${note}`,actor,tx);
}
export async function closeResourceRequest(tx:any,actor:any,projectId:string,id:string,body:any){
 if(!['Finance Manager','Admin','System Admin','MD / Executive Director'].includes(actor.role))throw error('Finance reconciliation authority required.',403);
 const r=await locked(tx,projectId,id),d=JSON.parse(r.details),note=text(body.note),reference=text(body.reference,200);
 if(r.status==='CLOSED')return;if(terminal(r)||d.pendingChange||(d.siteIssues||[]).length||!note||!reference||!['NO_COST','COSTS_RECONCILED','RETURNED_NO_COST'].includes(body.financialOutcome))throw error('Resolve changes and provide a reconciliation outcome, reference and note.');
 const lines=receiptLines(r);
 const returnedNoCost=body.financialOutcome==='RETURNED_NO_COST'&&r.kind==='EQUIPMENT'&&(d.siteIssueHistory||[]).some((e:any)=>e.resolution==='RETURNED')&&r.dispatches.length>0;
 if(body.financialOutcome==='RETURNED_NO_COST'&&!returnedNoCost)throw error('A returned no-cost closure requires a Fleet-resolved equipment return.');
 if(!lines.length||lines.some((line:any)=>{
  const accepted=(d.receipts||[]).flatMap((e:any)=>e.lines).filter((e:any)=>e.key===line.key).reduce((sum:number,e:any)=>sum+e.acceptedQuantity,0);
  return line.remaining>0||(!returnedNoCost&&accepted+0.000001<line.requested);
 }))throw error('Complete fulfilment and named site acceptance before closure.');
 if(r.dispatches.some((e:any)=>e.assignment.status!=='RETURNED'||e.assignment.usages.some((u:any)=>!['APPROVED','INVOICE_READY','INVOICED'].includes(u.status))))throw error('Return equipment and approve every usage record through Fleet first.');
 if(r.material){for(const po of r.material.purchaseOrders.filter((p:any)=>!['CANCELLED','REJECTED'].includes(p.status))){
  if(purchaseOrderNeedsReconciliation(po))throw error('Complete receipts and matched supplier-bill settlement through Procurement/Finance first.');
 }}
 if(r.manpower&&(r.manpower.assignments.some((a:any)=>!['COMPLETED','ENDED','DEMOBILIZED','RETURNED','CANCELLED'].includes(a.status))||r.manpower.group_timesheets.some((t:any)=>!['APPROVED','PAYROLL_READY','INVOICE_READY','INVOICED','REJECTED'].includes(t.status))||r.manpower.payroll_records.some((p:any)=>Number(p.payroll_amount||p.total_cost||0)>0&&p.payroll_batch?.status!=='PAID')))throw error('End worker assignments and settle reviewed time/payroll through Manpower/Finance first.');
 const costIds=Array.isArray(body.costIds)?[...new Set(body.costIds as string[])]:[];
 if(costIds.length>100||costIds.some(id=>typeof id!=='string'))throw error('Choose valid project costs.',400);
 const costs=costIds.length?await tx.projectCost.findMany({where:{projectId:r.projectId,id:{in:costIds}}}):[];
 if(costs.length!==costIds.length||(r.fulfilmentMode==='PROJECT'&&body.financialOutcome==='COSTS_RECONCILED'&&!costs.length))throw error('Independent requests require reconciled costs from this same project.');
 const knownCosts=costs.some((c:any)=>c.actualCost>0)||r.dispatches.some((e:any)=>e.assignment.usages.some((u:any)=>u.cost>0))||(r.material?.purchaseOrders||[]).some((p:any)=>p.vendorBills.some((b:any)=>b.subtotal>0))||(r.manpower?.payroll_records||[]).some((p:any)=>Number(p.payroll_amount||p.total_cost||0)>0);
 if(body.financialOutcome!=='COSTS_RECONCILED'&&knownCosts)throw error('Positive source costs cannot be closed as a no-cost outcome.');
 const commitments=r.dispatches.map((e:any)=>e.commitment);
 if(r.material)commitments.push(...await tx.projectCost.findMany({where:{projectId:r.projectId,sourceModule:'SMR',description:`Budget Commitment for SMR ${r.material.code}`}}));
 d.closure={reference,note,financialOutcome:body.financialOutcome,costs:costs.map((c:any)=>({id:c.id,actualCost:c.actualCost})),releasedCommitments:commitments.map((c:any)=>({id:c.id,estimatedCost:c.estimatedCost})),closedBy:formatAuditUser(actor),closedAt:new Date().toISOString()};
 for(const commitment of commitments)await projectOperation(tx,'projectCost','update',{where:{id:commitment.id},data:{estimatedCost:0}});
 if(r.manpowerId)await tx.manpowerRequirement.update({where:{id:r.manpowerId},data:{status:'CLOSED'}});
 if(r.materialId)await tx.siteMaterialRequisition.update({where:{id:r.materialId},data:{status:'CLOSED'}});
 await tx.projectRequisition.update({where:{id:r.id},data:{status:'CLOSED',details:JSON.stringify(d)}});
 await logAudit('RESOURCE_FINANCIAL_CLOSE','ProjectRequisition',r.id,`Closed after site acceptance and Finance reconciliation ${reference}; commitments released, original evidence retained.`,actor,tx);
}
