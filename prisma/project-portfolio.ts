import {seedSchedule} from "./project-schedules";
import type { Prisma, Contract, User } from "@prisma/client";
import { createHash } from "node:crypto";
import { projectPlanSignature } from "../server/services/project-plan-signature";

type Tx = Prisma.TransactionClient;
type Person = Pick<User, "id"|"name"|"role">;
const money = (amount:number) => Math.round(amount*100)/100;
const split = (total:number, pct:number[]) => {
  const parts=pct.map(p=>money(total*p/100));
  parts[parts.length-1]=money(total-parts.slice(0,-1).reduce((a,b)=>a+b,0));
  return parts;
};
const demo="Project delivery training • synthetic data";
const sites=[
  ["Jubail","Utilities corridor"],["Yanbu","West process area"],["Riyadh","North logistics park"],
  ["Dammam","Terminal extension"],["Ras Tanura","Tank farm"],["Tabuk","Service depot"],
  ["Jeddah","Distribution campus"],["Al Khobar","Cooling plant"]
];
const packages=[
  ["Mechanical installation crews","Personnel clearance","Mobilize crews","Pipe supports","Mechanical installation","Punch walk","Demobilization"],
  ["Heavy lift and transport","Lift survey","Crane mobilization","Rigging","Equipment placement","Load verification","Equipment return"],
  ["Industrial materials supply","Submittals","Vendor inspection","Batch preparation","Site deliveries","Receipt inspection","Final acceptance"],
  ["Utility network upgrade","Design review","Site preparation","Civil works","Utility installation","Commissioning","Client handover"]
];

const managedCodes=[
  ...Array.from({length:65},(_,i)=>"PRJ-2026-"+String(1000+i).padStart(6,"0")),
  "PRJ-PLAN-001","PRJ-PLAN-002","PRJ-PLAN-003","PRJ-PM-MEASURE","PRJ-PM-HANDOVER","PRJ-PM-COMPLETE"
];
const marker="PM-SEED-V2";
const claimCode="PM-QTY-001";
const ownedTables=[
  "claimQuantityReservation","progressMeasurementEntry","projectDelayEvent","projectReadinessGate",
  "activityDependency","activityBoqLink","boqLocationAllocation","projectCloseoutChecklist",
  "scheduleImportBatch","scheduleBaseline","projectActivity","projectCalendar","projectSector","projectLocation",
  "projectRfi","projectSnagItem","dailySiteReport","boqItem","projectControlRecord","projectScope",
  "projectCost","projectAmendment","projectDocument","projectAudit","projectMembership"
] as const;

// Detect edited fixtures before replacing them, including a changed claim or downstream posting.
export async function inventory(db:Tx) {
  const projects=await db.project.findMany({where:{code:{in:managedCodes}},orderBy:{code:"asc"}});
  const ids=projects.map(p=>p.id);
  const hash=createHash("sha256");
  const add=(rows:unknown)=>hash.update(JSON.stringify(rows));
  add(projects);
  add(await db.contract.findMany({where:{id:{in:projects.flatMap(p=>p.contractId?[p.contractId]:[])}},orderBy:{id:"asc"}}));
  const projectId={in:ids};
  for(const key of [...ownedTables,"milestone","invoiceRequest","siteMaterialRequisition","projectRequisition",
    "projectTimeEntry","subcontract","projectWipRun","projectDlpRecord"] as const) {
    const where=key==="projectAudit"?{projectId,code:{not:marker}}:{projectId};
    add(await (db[key] as any).findMany({where,orderBy:{id:"asc"}}));
  }
  add(await db.stage.findMany({where:{milestone:{projectId}},orderBy:{id:"asc"}}));
  add(await db.stageCostLineItem.findMany({where:{stage:{milestone:{projectId}}},orderBy:{id:"asc"}}));
  return {ids,digest:hash.digest("hex")};
}
export async function sealPortfolio(db:Tx) {
  const {ids,digest}=await inventory(db);
  if(ids.length!==managedCodes.length) throw Error("Incomplete demo portfolio");
  await db.projectAudit.create({data:{projectId:ids[0],code:marker,action:"Demo fixture inventory",description:digest,performedBy:demo}});
}

// Called only on an exact match to the recorded fixture inventory. Stable project,
// milestone and stage IDs keep cross-module references intact.
export async function resetPortfolio(db:Tx) {
  const stamp=await db.projectAudit.findUnique({where:{code:marker}});
  const {ids,digest}=await inventory(db);
  if(!stamp || stamp.description!==digest || ids.length!==managedCodes.length)
    throw Error("Unrecognized or edited portfolio. No changes made. Use a fresh development seed or a separate demo copy.");
  const projectId={in:ids};
  const costIds=(await db.projectCost.findMany({where:{projectId},select:{id:true}})).map(row=>row.id);
  const linked={projectCostId:{in:costIds}};
  if(await db.equipmentTimesheet.count({where:linked}) || await db.subcontractIpc.count({where:linked}))
    throw Error("Project costs are referenced by another workflow.");
  const claim=await db.invoiceRequest.findUniqueOrThrow({where:{code:claimCode},include:{invoices:true}});
  if(claim.status!=="PENDING" || claim.invoices.length || !ids.includes(claim.projectId))
    throw Error("The demonstration claim is in use.");
  for(const key of ownedTables) await (db[key] as any).deleteMany({where:{projectId}});
  await db.invoiceRequest.delete({where:{id:claim.id}});
  await db.stageCostLineItem.deleteMany({where:{stage:{milestone:{projectId}}}});
}

export async function seedProjectPortfolio(db:Tx, contracts:Contract[], users:Person[], now=new Date()) {
  const pm=users.find(u=>u.role==="Project Manager");
  const supervisor=users.find(u=>u.role==="Supervisor");
  const admin=users.find(u=>u.role==="Admin");
  if(!pm || !supervisor || !admin || contracts.length!==65) throw Error("Missing demo managers or contracts");
  const day=(offset:number)=>new Date(now.getTime()+10800000+offset*86400000).toISOString().slice(0,10);
  const projects=[];
  const stages=[];
  for(const [i,code] of managedCodes.entries()) {
    const contract=contracts[i];
    const planning=i>=65 && i<=67;
    const measured=code==="PRJ-PM-MEASURE";
    const complete=code==="PRJ-PM-COMPLETE";
    const closing=code==="PRJ-PM-HANDOVER" || (i<65 && i%13===11);
    const hold=!closing && i<65 && i%16===7;
    const status=planning?(i===65?"DRAFT":"PLANNED"):complete?"COMPLETED":closing?"CLOSING":hold?"ON_HOLD":"ACTIVE";
    const [city,site]=sites[i%sites.length];
    const [sector,...defaultTasks]=packages[contract?({"Manpower":0,"Fleet":1,"Supply Material":2}[contract.type]??3):3];
    const tasks=measured?["West trench","East trench","Road crossing","Main corridor","Service branch","Final connection"]:defaultTasks;
    const title=contract ? sector+" · "+city+" / Package "+String(i+1).padStart(2,"0") :
      ["Switchgear replacement study","Cooling water expansion","Depot drainage upgrade","Utility trench installation","Workshop acceptance","Pump station refurbishment"][i-65];
    const value=contract?.value??(measured?200000:0);
    const budget=money(contract?value*0.76:measured?145000:120000+i*1000);
    const start=planning?7:complete?-150:closing?-124:-120-(i%6)*4;
    const finish=planning?127:complete?-30:closing?-4:hold?start+150:i%9===4?-3:i%5===2?9:start+150;
    const date=(n:number)=>day(start+Math.floor(n*(finish-start+1)/6));
    const amounts=split(value,[10,15,20,25,20,10]);
    const budgets=split(budget,[10,15,20,25,20,10]);
    const done=planning?0:complete||closing?6:hold?2:measured?3:2+i%3;
    const progress=tasks.map((_,j)=>j<done?100:j===done&&!planning&&!hold&&!measured?20+(i%4)*15:0);
    const actuals=budgets.map((b,j)=>money(b*progress[j]/100*(i%17===3?1.08:0.88)));
    const actualCost=money(actuals.reduce((a,b)=>a+b,0));
    const weights=[25,45,30];
    const data={
      clientId:contract?.clientId??contracts[i%65].clientId,contractId:contract?.id??null,
      title,site,location:city,status,projectManagerId:pm.id,projectManager:pm.name,
      description:demo+" · "+tasks[0]+" through "+tasks[5]+".",
      priority:hold?"CRITICAL":closing||i%4===1?"HIGH":"NORMAL",
      startDate:planning&&i===65?null:day(start),targetEndDate:planning&&i===65?null:day(finish),
      actualEndDate:complete?day(finish):null,
      billingModel:measured?"UNIT_RATE_BOQ":contract&&["Manpower","Fleet"].includes(contract.type)?"TIME_AND_MATERIAL":"LUMP_SUM_IPC",
      contractValue:value,estimatedCost:budget,actualCost,
      progress:money(weights.reduce((n,w,k)=>n+w*(progress[k*2]+progress[k*2+1])/200,0))
    };
    const project=await db.project.upsert({where:{code},create:{code,...data},update:data});
    const projectId=project.id;
    if(contract) projects.push(project);
    await db.projectMembership.createMany({data:(planning?[pm]:[pm,supervisor]).map(u=>({
      projectId,userId:u.id,assignedBy:admin.id
    }))});
    await db.projectScope.create({data:{projectId,title,description:tasks.join(" / "),quantity:1,unit:"LS",contractValue:value,notes:demo}});
    const location=await db.projectLocation.create({data:{projectId,code:"SITE",name:site,locationType:"SITE",isDefault:true}});
    const sectorRow=await db.projectSector.create({data:{projectId,locationId:location.id,code:"A",name:city+" · Area A"}});
    const zone={projectId,locationId:location.id,sectorId:sectorRow.id};
    const calendar=await db.projectCalendar.create({data:{projectId,name:"Seven-day site rotation",workingDays:JSON.stringify(["SUN","MON","TUE","WED","THU","FRI","SAT"]),durationBasis:"CALENDAR_DAYS",isDefault:true}});
    const activities=[];
    const stageRows=[];
    const key=contract?String(1000+i):code;
    for(const [k,name] of ["Initiation and mobilization","Execution and delivery","Inspection and handover"].entries()){
      const first=k*2;
      const sum=(n:number[])=>money(n[first]+n[first+1]);
      const md={projectId,name,weight:weights[k],estimatedValue:sum(amounts),estimatedCost:sum(budgets),actualCost:sum(actuals),
        plannedStartDate:date(first),plannedEndDate:day(start+Math.floor((first+2)*(finish-start+1)/6)-1),
        progress:sum(progress)/2,approvedProgress:done>=first+2?100:done>first?50:0,
        status:done>=first+2?"COMPLETED":progress[first]?"IN_PROGRESS":"NOT_STARTED",
        approvalStatus:done>=first+2?"APPROVED":"PENDING",invoiceStatus:"UNINVOICED"};
      const mc="MS-2026-"+key+"-"+(k+1);
      const ms=await db.milestone.upsert({where:{code:mc},create:{code:mc,...md},update:md});
      for(const j of [first,first+1]){
        const category=contract?.type==="Fleet"?"EQUIPMENT":contract?.type==="Supply Material"?"MATERIALS":
          contract?.type==="Manpower"?"MANPOWER":["MANPOWER","EQUIPMENT","MATERIALS","MANPOWER","EQUIPMENT","MANPOWER"][j];
        const sd={milestoneId:ms.id,name:tasks[j],weight:50,estimatedValue:amounts[j],actualCost:actuals[j],
          progress:progress[j],approvedProgress:j<done?100:0,estManpower:category==="MANPOWER"?budgets[j]:0,actManpower:category==="MANPOWER"?actuals[j]:0,
          estEquipment:category==="EQUIPMENT"?budgets[j]:0,actEquipment:category==="EQUIPMENT"?actuals[j]:0,
          estMaterials:category==="MATERIALS"?budgets[j]:0,actMaterials:category==="MATERIALS"?actuals[j]:0,
          plannedStartDate:date(j),plannedEndDate:day(start+Math.floor((j+1)*(finish-start+1)/6)-1),
          actualStartDate:progress[j]?date(j):null,actualEndDate:j<done?day(start+Math.floor((j+1)*(finish-start+1)/6)-1):null,
          status:j<done?"COMPLETED":progress[j]?"IN_PROGRESS":"NOT_STARTED",invoiceRequestStatus:"UNINVOICED"};
        const sc="STG-2026-"+key+"-"+(k+1)+"-"+(j%2+1);
        const st=await db.stage.upsert({where:{code:sc},create:{code:sc,...sd},update:sd});
        stageRows.push(st);
        if(j===0 && contract) stages.push(st);
        await db.stageCostLineItem.create({data:{stageId:st.id,category,isActual:false,itemName:st.name,unit:"LS",quantity:1,unitPrice:budgets[j]}});
        if(actuals[j]>0) await db.projectCost.create({data:{projectId,stageId:st.id,code:"PC-"+key+"-"+j,
          category,description:st.name+" • "+category.toLowerCase(),quantity:1,unit:"LS",unitCost:actuals[j],
          actualCost:actuals[j],sourceModule:"PROJECTS",notes:demo}});
        const durationDays=Math.floor((j+1)*(finish-start+1)/6)-Math.floor(j*(finish-start+1)/6);
        const offset=Math.floor(j*(finish-start+1)/6);
        const a=await db.projectActivity.create({data:{...zone,sourceActivityId:sc,code:sc,stageId:st.id,milestoneId:ms.id,
          calendarId:calendar.id,wbsCode:(k+1)+"."+(j%2+1),wbsGroup:name,sortOrder:j+1,name:st.name,owner:pm.name,
          earlyStartDay:offset,earlyFinishDay:offset+durationDays,lateStartDay:offset,lateFinishDay:offset+durationDays,
          durationDays,remainingDurationDays:Math.ceil(durationDays*(100-progress[j])/100),calculatedCritical:true,
          plannedStartDate:sd.plannedStartDate,plannedFinishDate:sd.plannedEndDate,
          baselineStartDate:planning?null:sd.plannedStartDate,baselineFinishDate:planning?null:sd.plannedEndDate,
          forecastStartDate:sd.plannedStartDate,forecastFinishDate:sd.plannedEndDate,
          actualStartDate:progress[j]?sd.plannedStartDate:null,actualFinishDate:j<done?sd.plannedEndDate:null,
          status:sd.status,progressPct:progress[j],approvedProgressPct:sd.approvedProgress}});
        if(j)await db.activityDependency.create({data:{projectId,predecessorId:activities[j-1].id,successorId:a.id,dependencyType:"FS"}});
        activities.push(a);
      }
    }
    const milestones=await db.milestone.findMany({where:{projectId},include:{stages:true}});
    const scopes=await db.projectScope.findMany({where:{projectId}});
    const control={projectId,createdById:pm.id,ownerId:pm.id,description:demo};
    await db.projectControlRecord.createMany({data:[
      {...control,kind:"CHARTER",title:title+" • delivery mandate",status:"RECORDED",description:tasks.join(" → ")},
      {...control,kind:"STAKEHOLDER",title:city+" site representative",status:"RECORDED",description:"Weekly interface meeting with the site supervisor."}
    ]});
    if(!planning || i===67){
      const snapshot={priorBaselineId:null,scopePlan:null,project:{contractValue:value,estimatedCost:budget,startDate:data.startDate,targetEndDate:data.targetEndDate},
        milestones,scopes,allocations:[],approvedPlanSignature:planning?undefined:projectPlanSignature(milestones,scopes)};
      await db.projectControlRecord.create({data:{...control,kind:"BASELINE",title:"Delivery baseline 01",version:1,
        amount:budget,status:planning?"SUBMITTED":"APPROVED",reviewedById:planning?null:admin.id,payload:JSON.stringify(snapshot)}});
    }
    await db.scheduleBaseline.create({data:{projectId,versionNo:1,label:"Site delivery programme",calendarId:calendar.id,
      status:planning?"DRAFT":"APPROVED",statusDate:day(0),plannedStartDate:day(start),plannedFinishDate:day(finish),
      forecastFinishDate:day(finish+(hold?14:0)),snapshotJson:JSON.stringify(activities),createdBy:pm.name,
      approvedBy:planning?null:admin.name,approvedAt:planning?null:new Date(day(start))}});
    await seedSchedule(db,projectId);
    if(measured)await db.scheduleImportBatch.create({data:{projectId,sourceFileName:"trench-programme.csv",status:"APPLIED",
      summaryJson:JSON.stringify({activities:activities.length}),rawRowsJson:JSON.stringify(activities),importedBy:pm.name,appliedAt:now}});
    await db.projectAudit.create({data:{projectId,code:"AUD-PM-"+key,action:"Demo project setup",description:demo,performedBy:pm.name}});
    const doc=await db.projectDocument.create({data:{projectId,code:"DOC-PM-"+key,category:"Other",title:"Site inspection checklist",
      fileUrl:"/demo-project-site-checklist.txt",notes:demo}});
    const current=Math.min(done,5);
    await db.projectReadinessGate.create({data:{...zone,activityId:activities[current].id,gateType:"PERMIT",title:"Site access clearance",
      status:planning||hold?"PENDING":"APPROVED",requiredDate:date(current),responsibleParty:"Site coordinator",
      blockingReason:hold?"Awaiting renewed site permit":null}});
    if(planning)continue;
    if(contract && i<25)await db.siteMaterialRequisition.updateMany({where:{projectId,code:"SMR-2026-"+String(1000+i).padStart(6,"0"),stageId:{not:stageRows[0].id}},
      data:{stageId:stageRows[0].id}});
    const report=await db.dailySiteReport.create({data:{projectId,code:"DSR-PM-"+key,reportDate:closing||complete?day(finish):day(-1),
      manpowerCount:hold?0:8+i%9,equipmentCount:hold?0:2,workSummary:hold?"Access suspended":tasks[current],
      safetyNotes:"Site inspection recorded",preparedBy:supervisor.name}});
    if(hold){
      await db.projectControlRecord.create({data:{...control,kind:"RISK",title:"Site access expiry",targetDate:day(3)}});
      await db.projectDelayEvent.create({data:{projectId,sectorId:sectorRow.id,code:"DEL-PM-"+key,title:"Permit renewal delay",
        eventDate:day(-3),durationDays:3,forecastImpactDays:14,affectedActivityIds:JSON.stringify([activities[current].id]),recordedBy:pm.name}});
      await db.projectAmendment.create({data:{projectId,code:"AMD-PM-"+key,type:"TIME_EXTENSION",timeExtensionDays:14,description:"Permit renewal delay under review"}});
      await db.projectRfi.create({data:{projectId,stageId:stageRows[current].id,code:"RFI-PM-"+key,subject:"Permit renewal",
        question:"When can the next shift enter the work area?",dueDate:day(2),raisedBy:supervisor.name}});
    }
    if(closing||complete){
      await db.projectCloseoutChecklist.create({data:{projectId,finalAcceptanceStatus:complete?"APPROVED":"PENDING",
        finalAcceptanceDate:complete?day(finish):null,punchListClosed:complete,asBuiltDocsApproved:complete,contractVerified:!!contract,reviewNotes:demo}});
      if(closing)await db.projectSnagItem.create({data:{projectId,code:"SNAG-PM-"+key,stageId:stageRows[5].id,
        title:"Replace missing asset tags",location:site,dueDate:day(4),createdBy:supervisor.name,assignedTo:pm.name}});
      else await db.projectControlRecord.create({data:{...control,kind:"HANDOVER",title:"Final site acceptance",status:"APPROVED",reviewedById:admin.id}});
    }
    if(measured){
      const boq=await db.boqItem.create({data:{projectId,code:"BOQ-PM-001",itemNo:"01",description:"Utility trench",
        unit:"m",contractQty:1000,unitRate:200,contractAmount:value,measuredQty:500,approvedWeightPct:100}});
      const boqItemId=boq.id;
      await db.boqLocationAllocation.create({data:{...zone,boqItemId,allocatedQty:1000,approvedWeightPct:100,status:"APPROVED",approvedBy:admin.name,approvedAt:now}});
      const claim=await db.invoiceRequest.create({data:{code:claimCode,projectId,requestedById:pm.id,requestType:"QUANTITY",
        quantity:500,currentWorkVal:100000,retentionRate:10,retentionDeducted:10000,advanceDeducted:0,
        netPayable:90000,amount:90000,status:"PENDING",description:demo}});
      for(const [j,qty] of [150,150,200,200,150,150].entries()){
        const activityId=activities[j].id;
        await db.activityBoqLink.create({data:{...zone,activityId,boqItemId,weightPct:qty/10,plannedQty:qty}});
        if(j>=done)continue;
        const entry=await db.progressMeasurementEntry.create({data:{...zone,code:"MEAS-PM-"+j,activityId,boqItemId,entryDate:report.reportDate,
          dailyReportId:report.id,documentId:doc.id,reportedQty:qty,approvedQty:qty,unit:"m",status:"APPROVED",submittedById:supervisor.id,
          submittedByName:supervisor.name,approvedById:pm.id,approvedByName:pm.name,approvedAt:now,eligibleForClaim:true,notes:demo}});
        await db.claimQuantityReservation.create({data:{...zone,invoiceRequestId:claim.id,measurementEntryId:entry.id,boqItemId,
          reservedQty:qty,unitRate:200,reservedAmount:qty*200,status:"DRAFT_RESERVED"}});
      }
    }
  }
  return {projects,stages};
}
