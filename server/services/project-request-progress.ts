/** Read-only operational view. Native department records remain authoritative. */
function fulfilmentProgress(record: any, now = new Date()) {
  const quantity = (value: number) => Math.round(value * 1e6) / 1e6;
  const details = typeof record.details === 'string' ? JSON.parse(record.details) : record.details;
  if (record.fulfilmentMode === 'PROJECT') {
    const lines = details.items.map((item: any) => ({ description: item.description, unit: item.unit, requested: item.quantity, fulfilled: item.fulfilledQuantity || 0, remaining: Math.max(0, quantity(item.quantity - (item.fulfilledQuantity || 0))) }));
    const terminal = ['REJECTED', 'CANCELLED', 'FULFILLED', 'CLOSED'].includes(record.status);
    return { phase: record.status, owner: 'Project Manager', nextAction: record.status === 'SUBMITTED' ? 'Project manager must approve or reject this independent request.' : terminal ? 'Review the recorded project decision and fulfilment history.' : 'Project manager records fulfilment with quantities and a supporting reference. Post approved costs separately through project cost controls.', overdue: !terminal && new Date(record.startDate).getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), lines };
  }
  const status = ["CLOSED","CANCELLED"].includes(record.status) ? record.status : record.manpower?.status || record.material?.status || record.status;
  const terminal = ['REJECTED', 'CANCELLED', 'CANCELED', 'CLOSED'].includes(status);
  const lines = details.items.map((item: any, index: number) => {
    let fulfilled = 0;
    if (record.kind === 'EQUIPMENT') fulfilled = record.dispatches.filter((d: any) => d.itemIndex === index).length;
    if (record.kind === 'MANPOWER') {
      // Match native line codes, not database return order; different trades must not be swapped.
      const native = record.manpower?.lines.find((line: any) => line.code === `${record.manpower.code}-L${index + 1}`);
      fulfilled = Number(native?.mobilized_quantity || 0);
    }
    if (record.kind === 'MATERIAL') {
      const native = record.material?.items[index];
      // Project lines have no guaranteed DB ordering: use the included item's own specification.
      fulfilled = (record.material?.purchaseOrders || []).filter((po: any) => !['CANCELLED', 'CANCELED', 'REJECTED'].includes(po.status)).flatMap((po: any) => po.items || []).filter((line: any) => line.requisitionItemId === native?.id).reduce((sum: number, line: any) => sum + Number(line.receivedQuantity || 0), 0);
      return { description: native?.description || item.description, unit: native?.unit || item.unit, requested: Number(native?.quantity ?? item.quantity), fulfilled: quantity(fulfilled), remaining: Math.max(0, quantity(Number(native?.quantity ?? item.quantity) - fulfilled)) };
    }
    return { description: item.description, unit: item.unit, requested: item.quantity, fulfilled, remaining: Math.max(0, item.quantity - fulfilled) };
  });
  const complete = lines.length > 0 && lines.every((line: any) => line.remaining === 0);
  const phase = terminal ? status : complete ? 'FULFILLED' : lines.some((line: any) => line.fulfilled > 0) ? 'PARTIALLY_FULFILLED' : 'AWAITING_FULFILMENT';
  const owner = record.kind === 'EQUIPMENT' ? 'Fleet' : record.kind === 'MANPOWER' ? 'Manpower' : 'Procurement';
  let nextAction = terminal ? 'Review the department decision before creating a replacement request.' : complete ? (record.kind === 'EQUIPMENT' ? 'Record and approve usage, then return equipment through Fleet.' : record.kind === 'MANPOWER' ? 'Approve worker timesheets through Manpower.' : 'Match supplier bills to accepted receipts through Finance.') : record.kind === 'EQUIPMENT' ? (status === 'SUBMITTED' ? 'Fleet must review availability and accept or reject with a note.' : 'Fleet must dispatch the outstanding units at the accepted project rate.') : record.kind === 'MANPOWER' ? (status === 'PENDING_APPROVAL' ? 'Manpower must review and approve the demand.' : 'Manpower must mobilize workers against outstanding trades.') : (status === 'PENDING_APPROVAL' ? 'Procurement must review prices and approve the request.' : status === 'APPROVED' ? 'Procurement must issue a purchase order.' : 'Procurement must arrange delivery and record accepted goods receipts.');
  const due = new Date(record.startDate).getTime();
  return { phase, owner, nextAction, overdue: !terminal && !complete && Number.isFinite(due) && due < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), lines };
}

/** Completion handoffs are distinct from dispatch/receipt progress. */
export function projectRequestProgress(record:any,now=new Date()) {
 const workflow:any=fulfilmentProgress(record,now),details=typeof record.details==='string'?JSON.parse(record.details):record.details;
 if(['CLOSED','CANCELLED','REJECTED'].includes(workflow.phase))return workflow;
 const waiting=(phase:string,owner:string,nextAction:string)=>({...workflow,fulfilmentPhase:workflow.phase,phase,owner,nextAction,overdue:new Date(record.startDate).getTime()<Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())});
 if(details.pendingChange)return waiting('AWAITING_CHANGE_REVIEW',workflow.owner,'The responsible owner must approve or reject the requested change.');
 if(details.siteIssues?.length)return waiting('SITE_ISSUE_REVIEW',workflow.owner,'The responsible owner must record corrective action or verify the return; the original receipt remains in history.');
 if(workflow.phase!=='FULFILLED')return workflow;
 const accepted=workflow.lines.every((line:any,index:number)=>{
  const key=record.kind==='MATERIAL'&&record.material?record.material.items[index].id:String(index);
  return (details.receipts||[]).flatMap((receipt:any)=>receipt.lines).filter((entry:any)=>entry.key===key).reduce((sum:number,entry:any)=>sum+entry.acceptedQuantity,0)+0.000001>=line.requested;
 });
 const returned=record.kind==='EQUIPMENT'&&(details.siteIssueHistory||[]).some((e:any)=>e.resolution==='RETURNED')&&(record.dispatches||[]).length>0&&record.dispatches.every((e:any)=>e.assignment.status==='RETURNED');
 return accepted||returned?waiting('AWAITING_FINANCE_CLOSURE','Finance','Complete source approvals, returns and settlement, then record Finance reconciliation and release commitments.'):waiting('AWAITING_SITE_ACCEPTANCE','Project site receiver','Record named site acceptance or report a short/rejected delivery; dispatch alone does not complete acceptance.');
}
