import {beforeAll,afterAll,it,expect,vi} from 'vitest';
const fixture=await vi.hoisted(async()=>{process.env.JWT_SECRET='effective-policy-isolated-test-secret';const{createIsolatedTestDatabase}=await import('./lib/test-isolated-database');return createIsolatedTestDatabase('payroll-policy');});
import express from 'express';import jwt from 'jsonwebtoken';import type{Server}from'node:http';
import{prisma,authenticateToken,JWT_SECRET}from'./utils';import hr from'./routes/hr-portal';import payroll from'./routes/payroll';
import{statutoryCalculation,recordStatutoryClaim,statutoryForecast}from'./services/payroll-policy';
let server:Server,url:string,worker:any,policy:any;const users:Record<string,any>={};
const draft={cohort:'LEGACY',wageBasis:'EARNED_WAGES',effectiveFrom:'2026-01-01',effectiveTo:'2026-12-31',employeeRate:.0975,employerRate:.1175,monthlyCap:45000,sourceUrl:'https://www.gosi.gov.sa/'};
async function req(role:string,path:string,body?:any,method='POST'){const u=users[role];return fetch(url+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({id:u.id,email:u.email,role},JWT_SECRET)},body:body?JSON.stringify(body):undefined});}
beforeAll(async()=>{for(const role of ['HR / Payroll','Finance Manager','Admin','Viewer'])users[role]=await prisma.user.create({data:{email:role.replace(/\W/g,'')+'@policy.invalid',name:role,role,passwordHash:'fixture',isActive:true}});worker=await prisma.worker.create({data:{code:'POLICY-EMP',full_name:'Reviewed Saudi Engineer',first_name:'Saudi',last_name:'Engineer',nationality:'Saudi Arabia',isSaudiNational:true,personnelDomain:'COMPANY_EMPLOYEE',employmentType:'EMPLOYEE',base_salary:30000,hireDate:new Date('2020-01-01')}});const app=express();app.use(express.json());app.use(authenticateToken);app.use('/hr',hr);app.use('/payroll',payroll);server=await new Promise<Server>(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});url=`http://127.0.0.1:${(server.address()as any).port}`;},60000);
afterAll(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await prisma.$disconnect();fixture.cleanup();});
it('requires explicit HR cohort review and an approved full-month policy',async()=>{
 expect((await req('HR / Payroll','/payroll/company-monthly/preview',{period:'2026-12',employeeIds:[worker.id]})).status).toBe(409);
 const estimate=await statutoryForecast(prisma,worker,new Date('2026-12-01'),30000,0);expect(estimate.policyReviewRequired).toBe(true);
 expect((await req('Viewer','/hr/statutory-review/'+worker.id,{cohort:'LEGACY',reference:'GOSI-RECORD',note:'Verified'})).status).toBe(403);
 expect((await req('HR / Payroll','/hr/statutory-review/'+worker.id,{cohort:'EXPAT',reference:'GOSI-RECORD',note:'Verified'})).status).toBe(400);
 expect((await req('HR / Payroll','/hr/statutory-review/'+worker.id,{cohort:'LEGACY',reference:'TEST-GOSI-RECORD',note:'Synthetic contribution history verified'})).status).toBe(200);
 expect((await req('HR / Payroll','/payroll/company-monthly/preview',{period:'2026-12',employeeIds:[worker.id]})).status).toBe(409);
 expect((await req('HR / Payroll','/hr/payroll-policies',{...draft,effectiveFrom:'2026-01-02'})).status).toBe(400);
});
it('requires a distinct Finance approver, current version and immutable approved policy',async()=>{
 const own=await req('Admin','/hr/payroll-policies',{...draft,cohort:'EXPAT'});expect(own.status).toBe(201);const a:any=await own.json();expect((await req('Admin',`/hr/payroll-policies/${a.id}/approve`,{expectedUpdatedAt:a.updatedAt,approvalReference:'TEST'})).status).toBe(403);
 const created=await req('HR / Payroll','/hr/payroll-policies',draft);expect(created.status).toBe(201);policy=await created.json();
 expect((await req('HR / Payroll',`/hr/payroll-policies/${policy.id}/approve`,{expectedUpdatedAt:policy.updatedAt,approvalReference:'TEST'})).status).toBe(403);
 expect((await req('Finance Manager',`/hr/payroll-policies/${policy.id}/approve`,{expectedUpdatedAt:'2000-01-01',approvalReference:'TEST'})).status).toBe(409);
 const approved=await req('Finance Manager',`/hr/payroll-policies/${policy.id}/approve`,{expectedUpdatedAt:policy.updatedAt,approvalReference:'SYNTHETIC-FINANCE-VERIFICATION'});expect(approved.status).toBe(200);policy=await approved.json();
 expect((await req('HR / Payroll',`/hr/payroll-policies/${policy.id}`,{...draft,expectedUpdatedAt:policy.updatedAt,employeeRate:0},'PUT')).status).toBe(409);
});
it('caps all runs for the contribution month and retains frozen claim evidence on rejection',async()=>{
 worker=await prisma.worker.findUniqueOrThrow({where:{id:worker.id}});
 const d=new Date('2026-11-01'),first=await statutoryCalculation(prisma,worker,d,d,30000,0);const batch=await prisma.payrollBatch.create({data:{code:'POLICY-CAP-1',name:'First',createdBy:'Fixture',totalAmount:0}});await recordStatutoryClaim(prisma,batch.id,first.claim);
 const second=await statutoryCalculation(prisma,worker,d,d,30000,0);expect(second.gosiBase).toBe(15000);expect(second.gosiEmployee).toBe(1462.5);expect((await statutoryForecast(prisma,worker,d,30000,0)).gosiBase).toBe(30000);
 const p=await req('HR / Payroll','/payroll/company-monthly/preview',{period:'2026-12',employeeIds:[worker.id]});expect(p.status).toBe(200);const preview:any=await p.json();
 const r=await req('HR / Payroll','/payroll/company-monthly',{period:preview.period,employeeIds:preview.employeeIds,previewToken:preview.previewToken,acknowledgeReview:true,reviewNote:'Fixture HR reviewed'});expect(r.status).toBe(201);const run:any=await r.json();const slip=await prisma.payslip.findFirstOrThrow({where:{batchId:run.id}});expect(JSON.parse(slip.statutorySnapshot!).approvalReference).toBe('SYNTHETIC-FINANCE-VERIFICATION');
 const newer=await req('HR / Payroll','/hr/payroll-policies',{...draft,effectiveFrom:'2026-12-01'});const next:any=await newer.json();expect((await req('Finance Manager',`/hr/payroll-policies/${next.id}/approve`,{expectedUpdatedAt:next.updatedAt,approvalReference:'CONFLICT'})).status).toBe(409);
 expect((await req('Finance Manager',`/payroll/batches/${run.id}`,{status:'REJECTED',reason:'Test reversal'},'PUT')).status).toBe(200);const claim=await prisma.statutoryPayrollClaim.findFirstOrThrow({where:{payrollBatchId:run.id}});expect(claim.active).toBe(false);expect(claim.wageBase).toBe(30000);expect(await prisma.payslip.count({where:{batchId:run.id}})).toBe(1);
});
it('charges registered monthly wage once and rejects mixed-month employee runs',async()=>{
 const expat=await prisma.worker.create({data:{code:'REGISTERED-EMP',first_name:'Registered',last_name:'Employee',full_name:'Registered wage employee',nationality:'India',gosiCohort:'EXPAT',gosiReviewReference:'TEST',gosiReviewedBy:'FIXTURE',gosiReviewedAt:new Date(),gosiRegisteredWage:5000}});await prisma.payrollPolicy.create({data:{code:'REGISTERED-POLICY',cohort:'EXPAT',wageBasis:'REGISTERED_WAGE',effectiveFrom:new Date('2026-02-01'),effectiveTo:new Date('2027-01-01'),employeeRate:0,employerRate:.02,monthlyCap:45000,sourceUrl:draft.sourceUrl,status:'APPROVED',createdBy:'HR',approvedBy:'FINANCE',approvalReference:'TEST'}});
 const d=new Date('2026-10-01'),one=await statutoryCalculation(prisma,expat,d,d,200,0);expect(one.gosiBase).toBe(5000);const b=await prisma.payrollBatch.create({data:{code:'REGISTERED-RUN',name:'Test',createdBy:'Fixture',totalAmount:0}});await recordStatutoryClaim(prisma,b.id,one.claim);expect((await statutoryCalculation(prisma,expat,d,d,300,0)).gosiBase).toBe(0);
 await expect(statutoryCalculation(prisma,worker,d,new Date('2026-11-01'),1000,0)).rejects.toThrow('individual calendar months');await expect(statutoryCalculation(prisma,worker,new Date('2027-01-01'),new Date('2027-01-31'),1000,0)).rejects.toThrow('approved');
});
