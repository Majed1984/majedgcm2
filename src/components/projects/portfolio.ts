export type PortfolioProject = {
  id:string; code:string; title:string; status:string; progress:number; priority:string;
  projectManager?:string; site?:string; location?:string; startDate?:string; targetEndDate?:string;
  estimatedCost:number|null; actualCost:number|null; contractValue:number|null; billingModel:string;
  client?:{ name:string }; contract?:{id:string; code:string; client?:{name:string}};
};

export function deadline(p:PortfolioProject,today:string,through:string) {
  if (["COMPLETED","ARCHIVED","CLOSED","CANCELLED"].includes(p.status)) return "finished";
  if (!p.targetEndDate) return "undated";
  if (p.targetEndDate < today) return "overdue";
  return p.targetEndDate <= through ? "due" : "later";
}

export function dateLabel(value:string|undefined, rtl:boolean) {
  const date = new Date((value || "").slice(0,10)+"T00:00:00Z");
  return Number.isFinite(+date) ? date.toLocaleDateString(rtl?"ar-SA-u-ca-gregory":"en-GB",
    {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}) : "—";
}

export function portfolioCsv(items:PortfolioProject[], financial:boolean) {
  const field=(v:unknown)=>{
    const s=String(v??"");
    const text=typeof v==="string" && /^\s*[=+@-]/.test(s) ? "'"+s : s;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const rows = [
    ["Code","Project","Client","Manager","Site","Status","Priority","Start","Target","Progress (%)","Billing model",
      ...(financial?["Contract (SAR)","Budget (SAR)","Actual (SAR)"]:[])],
    ...items.map(p=>[p.code,p.title,p.client?.name??p.contract?.client?.name,p.projectManager,p.site||p.location,
      p.status,p.priority,p.startDate,p.targetEndDate,p.progress,p.billingModel,
      ...(financial?[p.contractValue,p.estimatedCost,p.actualCost]:[])])
  ];
  return "\uFEFF"+rows.map(row=>row.map(field).join(",")).join("\r\n");
}

// All bars share one time scale for the visible projects. Unscheduled work stays visible.
export function scheduleScale(items:PortfolioProject[],today:string) {
  const time=(v?:string)=>Date.parse((v||"").slice(0,10)+"T00:00:00Z");
  const values=[time(today),...items.flatMap(p=>[time(p.startDate),time(p.targetEndDate)])].filter(Number.isFinite);
  const min=Math.min(...values), max=Math.max(...values,min+86400000);
  const position=(date?:string)=>100*(time(date)-min)/(max-min);
  return {from:new Date(min).toISOString().slice(0,10),to:new Date(max).toISOString().slice(0,10),position};
}
