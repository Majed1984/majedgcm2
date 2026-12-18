import type { Prisma } from "@prisma/client";
import { parseCalendarSpec, simulateScheduleNetwork, isoToUtcDayIndex, utcDayIndexToIso } from "../server/modules/projects/project-network";

type Tx = Prisma.TransactionClient;
const shift = (iso:string,n:number) => utcDayIndexToIso(isoToUtcDayIndex(iso)+n);

// Extend each pair of delivery stages with a parallel inspection and a phase gate.
// Never replace stage IDs, quantity links, daily reports or other execution evidence.
export async function seedSchedule(db:Tx,projectId:string) {
  const calendar = await db.projectCalendar.findFirstOrThrow({where:{projectId,isDefault:true}});
  const baseline = await db.scheduleBaseline.findFirstOrThrow({where:{projectId,versionNo:1}});
  const tasks = await db.projectActivity.findMany({where:{projectId},orderBy:{sortOrder:"asc"}});
  if (!tasks.length || tasks.length%2 || tasks.some(a=>a.activityType!=="ACTIVITY"))
    throw Error("Unexpected demo schedule structure");
  const approved=baseline.status==="APPROVED";
  const links=[];
  for(let i=0;i<tasks.length;i+=2) {
    const first=tasks[i], last=tasks[i+1];
    const phase=i/2+1, order=phase*10;
    const start=first.plannedStartDate!, finish=last.plannedFinishDate!;
    const common={projectId,calendarId:calendar.id,locationId:first.locationId,sectorId:first.sectorId,
      milestoneId:first.milestoneId,wbsGroup:first.wbsGroup,owner:first.owner};
    const add=async (kind:string,suffix:string,name:string,sortOrder:number,from:string,to:string,progress:number) => {
      const code=kind+"-"+phase;
      const days=kind==="MILESTONE"?0:isoToUtcDayIndex(to)-isoToUtcDayIndex(from)+1;
      return db.projectActivity.create({data:{...common,code,sourceActivityId:code,activityType:kind,
        wbsCode:String(phase)+suffix,name,sortOrder,durationDays:days,remainingDurationDays:Math.ceil(days*(100-progress)/100),
        progressPct:progress,approvedProgressPct:progress===100?100:0,
        status:progress===100?"COMPLETED":progress?"IN_PROGRESS":"NOT_STARTED",
        actualStartDate:progress?from:null,actualFinishDate:progress===100?to:null,
        plannedStartDate:from,plannedFinishDate:to,baselineStartDate:approved?from:null,baselineFinishDate:approved?to:null}});
    };
    await add("GROUP","",first.wbsGroup,order,start,finish,(first.progressPct+last.progressPct)/2);
    await db.projectActivity.update({where:{id:first.id},data:{sortOrder:order+1}});
    await db.projectActivity.update({where:{id:last.id},data:{sortOrder:order+2}});
    const check=await add("ACTIVITY",".3","Quality review · "+first.wbsGroup,order+3,shift(start,1),shift(start,3),first.progressPct===100?100:0);
    const gate=await add("MILESTONE",".4",["Mobilization accepted","Delivery accepted","Final handover"][phase-1],order+4,finish,finish,last.progressPct===100?100:0);
    links.push(
      {projectId,predecessorId:first.id,successorId:check.id,dependencyType:"SS",lagDays:1},
      {projectId,predecessorId:check.id,successorId:gate.id,dependencyType:"FS",lagDays:0},
      // The zero-duration milestone lands on the last inclusive working day.
      {projectId,predecessorId:last.id,successorId:gate.id,dependencyType:"FS",lagDays:-1}
    );
    if (tasks[i+2]) {
      await db.activityDependency.update({where:{projectId_predecessorId_successorId:{
        projectId,predecessorId:last.id,successorId:tasks[i+2].id}},data:{predecessorId:gate.id,dependencyType:"SS",lagDays:1}});
    }
  }
  await db.activityDependency.createMany({data:links});
  const activities=await db.projectActivity.findMany({where:{projectId},orderBy:{sortOrder:"asc"}});
  const dependencies=await db.activityDependency.findMany({where:{projectId}});
  const network={activities,dependencies,calendar:parseCalendarSpec(calendar),projectStartDate:baseline.plannedStartDate};
  const plan=simulateScheduleNetwork(network);
  // Preserve the original baseline when a site permit delays the second phase.
  const delay=baseline.forecastFinishDate && baseline.plannedFinishDate
    ? isoToUtcDayIndex(baseline.forecastFinishDate)-isoToUtcDayIndex(baseline.plannedFinishDate) : 0;
  const inProgress = activities.some(a => a.actualStartDate && !a.actualFinishDate);
  let sim = inProgress ? simulateScheduleNetwork({...network, statusDate:baseline.statusDate}) : plan;
  if (tasks.length===6 && delay>0) {
    const data={constraintType:"SNET",constraintDate:shift(tasks[2].plannedStartDate!,delay)};
    await db.projectActivity.update({where:{id:tasks[2].id},data});
    sim=simulateScheduleNetwork({...network,activities:activities.map(a=>a.id===tasks[2].id?{...a,...data}:a)});
  }
  for (const row of sim.activities) {
    row.sourceCriticalFlag=row.calculatedCritical;
    row.criticalityNote=null;
    await db.projectActivity.update({where:{id:row.id},data:{
      forecastStartDate:row.draftStartDate,forecastFinishDate:row.draftFinishDate,
      earlyStartDay:row.earlyStartIdx,earlyFinishDay:row.earlyFinishIdx,lateStartDay:row.lateStartIdx,lateFinishDay:row.lateFinishIdx,
      totalFloatDays:row.totalFloatDays,freeFloatDays:row.freeFloatDays,calculatedCritical:row.calculatedCritical,
      sourceCriticalFlag:row.calculatedCritical,criticalityNote:null
    }});
  }
  await db.scheduleBaseline.update({where:{id:baseline.id},data:{snapshotJson:JSON.stringify(plan.activities),
    forecastFinishDate:sim.projectFinishDate}});
}

// The cross-module fixture owns one stage. Only initialize a missing schedule.
export async function seedRoleSchedule(db:Tx) {
  const p=await db.project.findUnique({where:{code:"PRJ-DEMO-ROLE-WORKFLOW"}});
  if (!p || await db.projectCalendar.count({where:{projectId:p.id}}) || await db.projectActivity.count({where:{projectId:p.id}})) return;
  const stage=await db.stage.findFirstOrThrow({where:{milestone:{projectId:p.id}}});
  const projectId=p.id;
  const start=new Date(Date.now()+10800000).toISOString().slice(0,10);
  const cal=await db.projectCalendar.create({data:{projectId,name:"Daily site rotation",isDefault:true,durationBasis:"CALENDAR_DAYS",
    workingDays:JSON.stringify(["SUN","MON","TUE","WED","THU","FRI","SAT"])}});
  const nodes=[];
  for(const [i,name] of ["Confirm workforce and equipment","Mobilize resources to site"].entries()) {
    const code="MOB-"+(i+1);
    nodes.push(await db.projectActivity.create({data:{projectId,calendarId:cal.id,sourceActivityId:code,code,
      stageId:stage.id,milestoneId:stage.milestoneId,owner:p.projectManager,sortOrder:i+1,wbsCode:"1."+(i+1),
      wbsGroup:"Resource mobilization",name,durationDays:7,remainingDurationDays:7,
      plannedStartDate:shift(start,i*7),plannedFinishDate:shift(start,i*7+6)}}));
  }
  await db.activityDependency.create({data:{projectId,predecessorId:nodes[0].id,successorId:nodes[1].id}});
  await db.scheduleBaseline.create({data:{projectId,versionNo:1,calendarId:cal.id,label:"Mobilization plan",
    status:"DRAFT",plannedStartDate:start,plannedFinishDate:shift(start,13),createdBy:p.projectManager}});
  await seedSchedule(db,projectId);
}
