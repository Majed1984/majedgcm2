import {vi,beforeAll,afterAll,it,expect} from 'vitest';
const fixture=await vi.hoisted(async()=>{process.env.JWT_SECRET='manpower-review-browser-fixture-secret';const{createIsolatedTestDatabase}=await import('./lib/test-isolated-database');return createIsolatedTestDatabase('manpower-review-browser');});
import express from 'express';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import puppeteer,{type Page} from 'puppeteer';
import {prisma,authenticateToken,notificationsRouter} from './utils';
import auth from './routes/auth';
import manpower from './routes/manpower';
import dashboard from './routes/dashboard';
import {createManpowerTimesheet} from './services/manpower-timesheets';
let n=0,server:any,base:string,sheet:any,data:any;
const password='ManpowerBrowser#2026';
async function setup(worker?:any){const i=++n;const client=await prisma.client.create({data:{code:'TI-C-'+i,name:'Integrity client'}});const contract=await prisma.contract.create({data:{code:'TI-CON-'+i,title:'Hourly work',clientId:client.id,status:'ACTIVE',value:10000}});const project=await prisma.project.create({data:{code:'TI-P-'+i,title:'Assigned work',status:'ACTIVE',clientId:client.id,contractId:contract.id,estimatedCost:5000}});const req=await prisma.manpowerRequirement.create({data:{code:'TI-R-'+i,client_id:client.id,contract_id:contract.id,project_id:project.id,request_title:'Demand',request_date:new Date('2026-11-01'),required_start_date:new Date('2026-11-01'),requested_by:'Fixture',status:'ACTIVE'}});const line=await prisma.manpowerRequirementLine.create({data:{code:'TI-L-'+i,manpower_requirement_id:req.id,trade:'Electrician',required_quantity:1,start_date:new Date('2026-11-01'),client_regular_rate:30}});const group=await prisma.deploymentGroup.create({data:{code:'TI-G-'+i,name:'Crew',manpower_requirement_id:req.id,client_id:client.id,contract_id:contract.id,project_id:project.id,start_date:new Date('2026-11-01'),status:'ACTIVE',created_by:'Fixture'}});worker ||=await prisma.worker.create({data:{code:'TI-W-'+i,first_name:'Hourly',last_name:'Worker',full_name:'Hourly Worker',personnelDomain:'MANPOWER_WORKER',employmentType:'FREELANCER',hourly_rate:20,overtime_rate:30,allowanceEligible:false}});const assignment=await prisma.workerAssignment.create({data:{code:'TI-AS-'+i,worker_id:worker.id,manpower_requirement_id:req.id,manpower_requirement_line_id:line.id,deployment_group_id:group.id,projectId:project.id,project_id:project.id,clientId:client.id,client_id:client.id,contractId:contract.id,contract_id:contract.id,start_date:new Date('2026-11-01'),status:'ACTIVE'}});const member=await prisma.deploymentGroupWorker.create({data:{code:'TI-MEM-'+i,worker_id:worker.id,worker_assignment_id:assignment.id,manpower_requirement_id:req.id,manpower_requirement_line_id:line.id,deployment_group_id:group.id,trade:'Electrician',start_date:new Date('2026-11-01'),client_regular_rate:30,client_overtime_rate:45,status:'ACTIVE',added_by:'Fixture'}});await prisma.attendance.create({data:{code:'TI-ATT-'+i,worker_id:worker.id,worker_assignment_id:assignment.id,manpower_requirement_id:req.id,deployment_group_id:group.id,work_date:new Date('2026-11-10'),regular_hours:8,overtime_hours:0,created_by:'Fixture'}});return {i,client,contract,project,req,line,group,worker,assignment,member};}

beforeAll(async()=>{
 const manager=await prisma.user.create({data:{email:'manager@review.invalid',name:'Submitting manager',role:'Manpower Manager',passwordHash:await bcrypt.hash(password,10),isActive:true}});
 await prisma.user.create({data:{email:'reviewer@review.invalid',name:'Independent reviewer',role:'Admin',passwordHash:await bcrypt.hash(password,10),isActive:true}});
 data=await setup();sheet=(await createManpowerTimesheet({groupId:data.group.id,periodStart:'2026-11-10',periodEnd:'2026-11-10'},manager)).timesheet;
 const app=express();app.use(express.json());app.use('/api/auth',auth);app.use('/api',authenticateToken);app.use('/api/manpower',manpower);app.use('/api/notifications',notificationsRouter);app.use('/api/dashboard',dashboard);app.use(express.static(path.resolve('dist/public')));app.get(/.*/,(_req,res)=>res.sendFile(path.resolve('dist/public/index.html')));
 server=await new Promise<any>(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});base='http://127.0.0.1:'+server.address().port;
},60000);
afterAll(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));await prisma.$disconnect();fixture.cleanup();});
async function click(page:Page,label:string){await page.waitForFunction(text=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent?.trim()===text&&!b.disabled&&b.getClientRects().length>0),{},label);for(const b of await page.$$('button'))if(await b.boundingBox()&&await b.evaluate((el,text)=>el.textContent?.trim()===text,label)){await b.click();return;}throw new Error('Button missing: '+label);}
async function login(page:Page,email:string){
 await page.goto(base+'/manpower/group-timesheets/'+sheet.id);await page.waitForSelector('input[type="email"]');
 for(const [selector,value]of [['input[type="email"]',email],['input[type="password"]',password]])await page.$eval(selector,(element,next)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(element,next);element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));},value);
 const response=page.waitForResponse(r=>r.url().endsWith('/api/auth/login')&&r.request().method()==='POST');await click(page,'Sign In to ERP');expect((await response).status()).toBe(200);
 try{await page.waitForFunction(code=>document.body.innerText.includes(code),{},sheet.code);}catch(error){throw new Error('Timesheet navigation failed: '+JSON.stringify({url:page.url(),body:await page.evaluate(()=>document.body.innerText.slice(0,5000))}),{cause:error});}
}
it('saves only selected days in weekly and monthly muster and preserves premiums and notes',async()=>{
 const original=await prisma.attendance.create({data:{
   code:'MR-LATE', worker_id:data.worker.id, worker_assignment_id:data.assignment.id,
   manpower_requirement_id:data.req.id,deployment_group_id:data.group.id,
   work_date:new Date('2026-11-11'), attendance_status:'LATE',regular_hours:6,
   holiday_hours:2, night_shift_hours:1, supervisor_notes:'Signed daily log',created_by:'Fixture'
 }});
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']});
 try {
   const page=await browser.newPage();
   await login(page,'manager@review.invalid');
   for(const [path,type,value,day,label] of [
     ['muster-matrix','date','2026-11-08','12','Save Weekly Muster'],
     ['monthly-muster','month','2026-11','13','Save Monthly Muster']
   ]) {
     await page.goto(base+'/manpower/'+path,{waitUntil:'networkidle0'});
     await page.$eval('input[type="'+type+'"]',(el,v)=>{
       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,v);
       el.dispatchEvent(new Event('input',{bubbles:true}));
       el.dispatchEvent(new Event('change',{bubbles:true}));
     },value);
     await page.waitForSelector('[data-muster-day="2026-11-11"][title*="Late"]');
     await page.click('[data-muster-day="2026-11-'+day+'"]');
     const pending=page.waitForResponse(r=>r.url().endsWith('/api/manpower/attendance')&&r.request().method()==='POST');
     await click(page,label);
     const saved=await pending;
     expect(saved.status(),await saved.text()).toBe(201);
     expect(JSON.parse(saved.request().postData()!).attendance_rows).toEqual([
       expect.objectContaining({worker_id:data.worker.id,work_date:'2026-11-'+day,attendance_status:'PRESENT',regular_hours:8})
     ]);
     expect(await prisma.attendance.findUnique({where:{id:original.id}})).toEqual(original);
   }
   expect(await prisma.attendance.count({where:{deployment_group_id:data.group.id}})).toBe(4);
 } finally {await browser.close();}
},90000);
it('shows a submitter review blocker in English and Arabic and allows an independent reviewer to compile once',async()=>{
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(15000);const errors:string[]=[];page.on('pageerror',e=>{errors.push(String(e));console.error('Manpower browser page error:',String(e));});page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=400)console.error('Manpower browser HTTP error:',r.status(),new URL(r.url()).pathname);});
  await login(page,'manager@review.invalid');await page.waitForFunction(()=>document.body.innerText.includes('A different authorized reviewer'));
  expect(await page.evaluate(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent?.includes('Approve & Compile Logs')))).toBe(false);
  expect((await prisma.groupTimesheet.findUniqueOrThrow({where:{id:sheet.id}})).status).toBe('PENDING_VERIFICATION');expect(await prisma.payrollReadyRecord.count({where:{group_timesheet_id:sheet.id}})).toBe(0);
  await page.setViewport({width:390,height:844});await page.evaluate(()=>localStorage.setItem('gcm_erp_language','ar'));await page.reload();await page.waitForFunction(()=>document.body.innerText.includes('يجب أن يراجع الساعات ويعتمدها شخص مخول آخر.'));
  await page.setViewport({width:1366,height:900});await page.evaluate(()=>localStorage.setItem('gcm_erp_language','en'));await page.reload();await page.waitForFunction(()=>document.body.innerText.includes('A different authorized reviewer'));await click(page,'Sign Out');
  await login(page,'reviewer@review.invalid');await click(page,'Approve & Compile Logs');
  await expect.poll(async()=>(await prisma.groupTimesheet.findUniqueOrThrow({where:{id:sheet.id}})).status,{timeout:15000}).toBe('APPROVED');
  await page.waitForFunction(()=>document.body.innerText.includes('Timesheet approved!'));expect(await prisma.payrollReadyRecord.count({where:{group_timesheet_id:sheet.id}})).toBe(1);expect(await prisma.invoiceReadyRecord.count({where:{group_timesheet_id:sheet.id}})).toBe(1);expect((await prisma.project.findUniqueOrThrow({where:{id:data.project.id}})).actualCost).toBe(160);expect(errors).toEqual([]);
 }finally{await browser.close();}
},120000);
