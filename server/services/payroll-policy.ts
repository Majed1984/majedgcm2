import { roundHalala } from '../../src/lib/money';
import { calculateSaudiGosi, isSaudiWorker } from './saudi-payroll-engine';
import { accountingPeriod } from '../lib/accounting-date';
export const policyError=(message:string)=>Object.assign(new Error(message),{httpStatus:409,code:'STATUTORY_POLICY_REVIEW_REQUIRED'});
const isUtcDayStart=(d:Date)=>d.getUTCHours()===0&&d.getUTCMinutes()===0&&d.getUTCSeconds()===0&&d.getUTCMilliseconds()===0;
const isUtcDayEnd=(d:Date)=>d.getUTCHours()===23&&d.getUTCMinutes()===59&&d.getUTCSeconds()===59&&d.getUTCMilliseconds()===999;
export function contributionMonth(start:Date,end:Date){
 if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||start>end)throw policyError('Split statutory employee payroll into individual calendar months.');
 const startPeriod=isUtcDayStart(start)?start.toISOString().slice(0,7):accountingPeriod(start);
 const endPeriod=(isUtcDayEnd(end)||(isUtcDayStart(start)&&isUtcDayStart(end)))?end.toISOString().slice(0,7):accountingPeriod(end);
 if(startPeriod!==endPeriod)throw policyError('Split statutory employee payroll into individual calendar months.');
 const period=startPeriod,from=new Date(period+'-01T00:00:00Z'),to=new Date(Date.UTC(from.getUTCFullYear(),from.getUTCMonth()+1,1));return{period,from,to};
}
export async function statutoryCalculation(db:any,worker:any,start:Date,end:Date,basicSalary:number,housingAllowance:number,options:{ignoreClaims?:boolean}={}){
 const employmentType=String(worker.employmentType||'EMPLOYEE').toUpperCase();
 if(['FREELANCER','CONTRACTOR'].includes(employmentType))return{...calculateSaudiGosi({employmentType,basicSalary,housingAllowance}),policySnapshot:null,claim:null};
 const month=contributionMonth(start,end),saudi=isSaudiWorker(worker.isSaudiNational,worker.nationality),cohort=worker.gosiCohort;
 if(!worker.gosiReviewReference||!worker.gosiReviewedBy||!worker.gosiReviewedAt||!(saudi?['LEGACY','NEW_ENTRANT']:['EXPAT']).includes(cohort))throw policyError(`${worker.code}: HR must verify the contribution cohort and record its supporting reference.`);
 const policy=await db.payrollPolicy.findFirst({where:{cohort,status:'APPROVED',effectiveFrom:{lte:month.from},effectiveTo:{gte:month.to}},orderBy:{effectiveFrom:'desc'}});
 if(!policy)throw policyError(`${worker.code}: an approved ${cohort} policy covering ${month.period} is required.`);
 const midMonth=await db.payrollPolicy.count({where:{cohort,status:'APPROVED',effectiveFrom:{gt:month.from,lt:month.to}}});if(midMonth)throw policyError('A policy changes within this contribution month. HR/Finance must resolve the period before payroll.');
 const claims=options.ignoreClaims?{_sum:{wageBase:0},_count:{id:0}}:await db.statutoryPayrollClaim.aggregate({where:{workerId:worker.id,period:month.period,active:true},_sum:{wageBase:true},_count:{id:true}});
 if(!options.ignoreClaims&&await db.statutoryPayrollClaim.count({where:{workerId:worker.id,period:month.period,active:true,policyId:{not:policy.id}}}))throw policyError('An active payroll claim uses a different policy for this employee/month. Finance must reconcile that run before changing policy.');
 const claimed=roundHalala(claims._sum.wageBase||0),cap=Number(policy.monthlyCap);
 let raw=roundHalala(Math.max(0,basicSalary+housingAllowance));
 if(policy.wageBasis==='REGISTERED_WAGE'){
  if(!Number.isFinite(worker.gosiRegisteredWage)||worker.gosiRegisteredWage<=0)throw policyError(`${worker.code}: verify the registered contributory wage with HR.`);
  raw=claims._count.id?0:roundHalala(worker.gosiRegisteredWage);
 }
 const gosiBase=roundHalala(Math.max(0,Math.min(raw,cap-claimed))),gosiEmployee=roundHalala(gosiBase*policy.employeeRate),gosiEmployer=roundHalala(gosiBase*policy.employerRate);
 const policySnapshot={id:policy.id,code:policy.code,cohort,period:month.period,effectiveFrom:policy.effectiveFrom,effectiveTo:policy.effectiveTo,employeeRate:policy.employeeRate,employerRate:policy.employerRate,monthlyCap:cap,wageBasis:policy.wageBasis,approvalReference:policy.approvalReference,sourceUrl:policy.sourceUrl,cohortReviewReference:worker.gosiReviewReference,registeredWage:worker.gosiRegisteredWage,previouslyClaimedBase:claimed};
 return{gosiBase,gosiEmployee,gosiEmployer,totalGosi:roundHalala(gosiEmployee+gosiEmployer),scheme:saudi?'SAUDI_FULL_GOSI':'EXPAT_HAZARD_2PCT',policySnapshot,claim:{workerId:worker.id,policyId:policy.id,period:month.period,wageBase:gosiBase,employeeAmount:gosiEmployee,employerAmount:gosiEmployer}};
}
export async function recordStatutoryClaim(db:any,payrollBatchId:string,claim:any){if(claim)await db.statutoryPayrollClaim.create({data:{...claim,payrollBatchId}});}
export async function statutoryForecast(db:any,worker:any,asOf:Date,basicSalary:number,housingAllowance:number){
 try{return{...await statutoryCalculation(db,worker,asOf,asOf,basicSalary,housingAllowance,{ignoreClaims:true}),policyReviewRequired:false};}
 catch(e:any){if(!e.httpStatus)throw e;return{...calculateSaudiGosi({...worker,basicSalary,housingAllowance}),policyReviewRequired:true,policyNotice:'Unverified estimate only. HR must review contribution cohort and approve effective policy before payroll or statutory export.'};}
}
