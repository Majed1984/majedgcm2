import { createHash } from 'node:crypto';

/** Includes legacy direct departmental obligations, not only project requisition envelopes. */
export function purchaseOrderNeedsReconciliation(po:any){
 return po.items.some((i:any)=>i.receivedQuantity+0.000001<i.quantity)||!po.vendorBills.length||po.vendorBills.some((b:any)=>b.status!=='PAID'||b.matchingStatus!=='MATCHED')||po.items.some((i:any)=>po.vendorBills.flatMap((b:any)=>b.billItems||[]).filter((b:any)=>b.poItemId===i.id).reduce((sum:number,b:any)=>sum+b.quantityBilled,0)+0.000001<i.receivedQuantity);
}
export async function projectFinancialBlockers(db: any, projectId: string) {
  const [orders, bills, payroll, claims, unissued] = await Promise.all([
    db.purchaseOrder.findMany({ where: { OR: [{ projectId }, { requisition: { projectId } }], status: { notIn: ['CANCELLED', 'REJECTED'] } }, select: { id: true, items: { select: { id:true,quantity: true, receivedQuantity: true } }, vendorBills: { select: { status: true, matchingStatus: true,billItems:{select:{poItemId:true,quantityBilled:true}} } } } }),
    db.vendorBill.count({ where: { OR: [{ projectId }, { po: { projectId } }, { po: { requisition: { projectId } } }], status: { notIn: ['PAID', 'CANCELLED'] } } }),
    db.payrollReadyRecord.count({ where: { AND: [{ OR: [{ manpower_requirement: { project_id: projectId } }, { group_timesheet: { project_id: projectId } }, { WorkerAssignment: { OR: [{ projectId }, { project_id: projectId }] } }] }, { OR: [{ payroll_amount: { gt: 0 } }, { total_cost: { gt: 0 } }, { gross_pay_amount: { gt: 0 } }] }, { OR: [{ payroll_batch_id: null }, { payroll_batch: { status: { not: 'PAID' } } }] }] } }),
    db.invoiceRequest.findMany({where:{projectId,status:{in:['APPROVED','INVOICED']}},select:{requestType:true,amount:true,retentionDeducted:true,advanceDeducted:true}}),
    db.invoiceReadyRecord.count({where:{AND:[{OR:[{projectId},{project_id:projectId},{manpower_requirement:{project_id:projectId}},{group_timesheet:{project_id:projectId}}]},{status:{notIn:['INVOICED','BYPASSED','CANCELLED','REJECTED']}},{financeInvoiceId:null},{OR:[{amount:{gt:0}},{billing_amount:{gt:0}},{total_billable_amount:{gt:0}},{total_billing:{gt:0}}]}]}}),
  ]);
  const retained=claims.reduce((n:number,r:any)=>n+r.retentionDeducted-(r.requestType==='RETENTION_RELEASE'?r.amount:0),0);
  const advance=claims.reduce((n:number,r:any)=>n+(r.requestType==='ADVANCE_PAYMENT'?r.amount:0)-r.advanceDeducted,0);
  return [
    {key:'retention',label:'Retained balances awaiting release and settlement',count:retained>0.005?1:0},
    {key:'advance',label:'Advance balances awaiting reconciliation',count:advance>0.005?1:0},
    {key:'unissuedSources',label:'Billable source records awaiting invoicing',count:unissued},
    {key:'purchaseOrders',label:'Purchase orders awaiting receipt or bill reconciliation',count:orders.filter(purchaseOrderNeedsReconciliation).length},
    { key: 'supplierBills', label: 'Supplier bills awaiting settlement', count: bills },
    { key: 'payroll', label: 'Project payroll sources awaiting payment', count: payroll },
  ];
}
export async function projectFinancialSignature(db: any, projectId: string) {
  const [project, costs, lines, claims, settlement] = await Promise.all([
    db.project.findUnique({ where: { id: projectId }, select: { contractValue: true, estimatedCost: true, actualCost: true } }),
    db.projectCost.findMany({ where: { projectId }, orderBy: { id: 'asc' }, select: { id: true, stageId: true, category: true, actualCost: true, estimatedCost: true, quantity: true, unitCost: true, sourceModule: true, sourceKey: true } }),
    db.stageCostLineItem.findMany({ where: { stage: { milestone: { projectId } }, isActual: true }, orderBy: { id: 'asc' }, select: { id: true, stageId: true, quantity: true, unitPrice: true, category: true } }),
    db.invoiceRequest.findMany({where:{projectId},orderBy:{id:'asc'},select:{id:true,amount:true,status:true,requestType:true,retentionDeducted:true,advanceDeducted:true,cumulativeWorkVal:true}}),
    projectSettlementSnapshot(db,projectId),
  ]);
  return createHash('sha256').update(JSON.stringify({ project, costs, lines, claims, settlement })).digest('hex');
}

export const transferableProjectBalances = ['invoices', 'retention', 'advance'];
export function blocksProjectFinancialClose(items: any[], payload: any) {
  return items.some(i => i.count > 0 && !(payload.closeoutPolicy === 'TRANSFER_TO_SETTLEMENT' && transferableProjectBalances.includes(i.key)));
}
export async function projectSettlementSnapshot(db: any, projectId: string) {
  const claims = await db.invoiceRequest.findMany({where:{projectId,status:{in:['APPROVED','INVOICED']}},orderBy:{id:'asc'},select:{id:true,code:true,requestType:true,amount:true,retentionDeducted:true,advanceDeducted:true}});
  const invoices = await db.financeInvoice.findMany({where:{status:{notIn:['PAID','CANCELLED']},OR:[{request:{projectId}},{groupTimesheet:{project_id:projectId}},{readyRecords:{some:{OR:[{projectId},{project_id:projectId}]}}}]},select:{id:true,code:true,amount:true,vatAmount:true,grossAmount:true,status:true,payments:{select:{id:true,amount:true},orderBy:{id:'asc'}}},orderBy:{id:'asc'}});
  const receivables=invoices.map((i:any)=>({...i,remainingAmount:Math.max(0,Math.round(((i.grossAmount??i.amount+(i.vatAmount??0))-i.payments.reduce((n:number,p:any)=>n+p.amount,0))*100)/100)}));
  return { claims, invoices:receivables, retainedBalance:Math.max(0,claims.reduce((n:number,r:any)=>n+r.retentionDeducted-(r.requestType==='RETENTION_RELEASE'?r.amount:0),0)),advanceBalance:Math.max(0,claims.reduce((n:number,r:any)=>n+(r.requestType==='ADVANCE_PAYMENT'?r.amount:0)-r.advanceDeducted,0)) };
}
export async function hasRetentionSettlement(db: any, projectId: string) {
  const rows=await db.projectControlRecord.findMany({where:{projectId,kind:'SETTLEMENT',status:'OPEN'}});
  return rows.some((r:any)=>{try{return JSON.parse(r.payload).transferKeys?.includes('retention');}catch{return false;}});
}
