import {resolve} from 'node:path';
import puppeteer from 'puppeteer';
import auth from './routes/auth';
import {notificationsRouter} from './utils';
import{beforeAll,afterAll,it,expect,vi}from'vitest';
const fixture=await vi.hoisted(async()=>{process.env.JWT_SECRET='resource-governance-fixture-secret';const{createIsolatedTestDatabase}=await import('./lib/test-isolated-database');return createIsolatedTestDatabase('resource-governance');});
import express from'express';import crypto from'node:crypto';import jwt from'jsonwebtoken';import type{Server}from'node:http';import{prisma,authenticateToken,JWT_SECRET}from'./utils';import projects from'./routes/projects';import fleet from'./routes/fleet';
let server:Server,url:string,project:any,seq=0;const users:Record<string,any>={};
async function call(role:string,path:string,body?:any,method='POST',key=crypto.randomUUID()){const u=users[role];return fetch(url+path,{method,headers:{Authorization:`Bearer ${jwt.sign({id:u.id,email:u.email,name:u.name,role},JWT_SECRET)}`,'Content-Type':'application/json','Idempotency-Key':key},body:body?JSON.stringify(body):undefined});}
async function request(kind='MATERIAL',mode='PROJECT'){const r=await call('Project Manager',`/projects/${project.id}/requisitions`,{kind,fulfilmentMode:mode,title:'Governed resource '+(++seq),startDate:'2026-12-01',endDate:kind==='EQUIPMENT'?'2026-12-03':undefined,items:[{description:kind==='EQUIPMENT'?'Crane':'Steel',quantity:2}]});expect(r.status,await r.clone().text()).toBe(201);return await r.json()as any;}
const path=(r:any,action:string)=>`/projects/${project.id}/requisitions/${r.id}/${action}`;
async function dispatched(){const r=await request('EQUIPMENT','DEPARTMENT');expect((await call('Fleet Manager',`/fleet/requisitions/${r.id}/review`,{decision:'ACCEPTED',note:'Available'})).status).toBe(200);for(let i=0;i<2;i++){const e=await prisma.equipment.create({data:{istimaraExpiry: new Date("2035-01-01"), insuranceExpiry: new Date("2035-01-01"), tuvCertExpiry: new Date("2035-01-01"), fahasExpiry: new Date("2035-01-01"), code:'GOV-E-'+seq+'-'+i,name:'Crane',type:'Crane',dailyRate:100}});expect((await call('Fleet Manager',`/fleet/requisitions/${r.id}/dispatch`,{equipmentId:e.id,itemIndex:0,dailyRate:100})).status).toBe(200);}return await(await call('Project Manager',`/projects/${project.id}/requisitions`,undefined,'GET')).json()as any[];}
beforeAll(async()=>{for(const role of['Project Manager','Supervisor','Fleet Manager','Procurement Manager','Finance Manager','Admin'])users[role]=await prisma.user.create({data:{email:role.replace(/\W/g,'')+'@governance.invalid',name:role,role,passwordHash:'fixture',isActive:true}});project=await prisma.project.create({data:{code:'GOV-P',title:'Governed project',status:'ACTIVE',estimatedCost:1000}});for(const role of['Project Manager','Supervisor'])await prisma.projectMembership.create({data:{userId:users[role].id,projectId:project.id,assignedBy:'EXPLICIT_TEST_FIXTURE'}});const app=express();app.use(express.json());
 app.use(express.static(resolve('dist/public')));
 app.get('/resource-reviews',(_req,res)=>res.sendFile(resolve('dist/public/index.html')));
 app.use('/api/auth',auth);
 app.use(authenticateToken);
 app.use('/api/projects',projects);
 app.use('/api/notifications',notificationsRouter);
 app.use('/projects',projects);app.use('/fleet',fleet);server=await new Promise<Server>(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});url=`http://127.0.0.1:${(server.address()as any).port}`;},60000);
afterAll(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await prisma.$disconnect();fixture.cleanup();});
it('records partial named acceptance, prevents over-acceptance and requires Finance reconciliation',async()=>{
 const r=await request();expect((await call('Project Manager',path(r,'review'),{decision:'APPROVED',note:'Reviewed'})).status).toBe(200);expect((await call('Project Manager',path(r,'fulfil'),{reference:'DEL-1',note:'Delivered',lines:[{itemIndex:0,quantity:2}]})).status).toBe(200);
 const receipt={reference:'SITE-1',note:'Checked at gate',decision:'ACCEPTED',lines:[{key:'0',acceptedQuantity:1}]},key=crypto.randomUUID();expect((await call('Supervisor',path(r,'receipts'),receipt,'POST',key)).status).toBe(200);expect((await call('Supervisor',path(r,'receipts'),receipt,'POST',key)).status).toBe(200);
 expect((await call('Supervisor',path(r,'receipts'),{...receipt,reference:'SITE-OVER',lines:[{key:'0',acceptedQuantity:2}]})).status).toBe(409);
 expect((await call('Supervisor',path(r,'receipts'),{...receipt,reference:'SITE-2'})).status).toBe(200);
 const close={reference:'FIN-1',note:'Matched accepted delivery to project expense',financialOutcome:'COSTS_RECONCILED'};
 expect((await call('Project Manager',path(r,'close'),close)).status).toBe(403);expect((await call('Finance Manager',path(r,'close'),close)).status).toBe(409);
 const cost=await prisma.projectCost.create({data:{code:'GOV-COST',projectId:project.id,description:'Accepted steel',category:'MATERIALS',actualCost:100,estimatedCost:100}});
 const finished=await call('Finance Manager',path(r,'close'),{...close,costIds:[cost.id]});expect(finished.status,await finished.clone().text()).toBe(200);const body:any=await finished.json();expect(body.status).toBe('CLOSED');expect(body.details.receipts).toHaveLength(2);expect(body.details.receipts[0].receivedBy).toContain(users.Supervisor.id);expect((await prisma.projectCost.findUniqueOrThrow({where:{id:cost.id}})).actualCost).toBe(100);
 expect((await call('Finance Manager',path(r,'close'),close)).status).toBe(200);expect(await prisma.auditLog.count({where:{entityId:r.id,action:'RESOURCE_FINANCIAL_CLOSE'}})).toBe(1);
});
it('requires the responsible department to review cancellation and timing changes',async()=>{
 const r=await request('EQUIPMENT','DEPARTMENT');let response=await call('Project Manager',path(r,'changes'),{action:'AMEND_TIMING',title:'Updated crane plan',startDate:'2026-12-04',endDate:'2026-12-06',note:'Site rescheduled'});expect(response.status).toBe(200);let current:any=await response.json();
 const decision={changeId:current.details.pendingChange.id,decision:'APPROVED',note:'Availability rechecked'};expect((await call('Project Manager',path(r,'change-review'),decision)).status).toBe(403);expect((await call('Procurement Manager',path(r,'change-review'),decision)).status).toBe(403);
 expect((await call('Fleet Manager',path(r,'change-review'),decision)).status).toBe(200);
 response=await call('Project Manager',path(r,'changes'),{action:'CANCEL',note:'Equipment no longer needed'});current=await response.json();expect(response.status).toBe(200);
 const inbox:any[]=await(await call('Fleet Manager','/projects/resource-reviews',undefined,'GET')).json();expect(inbox.some(x=>x.id===r.id)).toBe(true);
 expect((await call('Fleet Manager',path(r,'change-review'),{changeId:current.details.pendingChange.id,decision:'APPROVED',note:'No dispatch or expense exists'})).status).toBe(200);expect((await prisma.projectRequisition.findUniqueOrThrow({where:{id:r.id}})).status).toBe('CANCELLED');
});
it('keeps rejected equipment open until verified return, then releases only its commitment',async()=>{
 const rows=await dispatched(),r=rows.find(x=>x.status==='DISPATCHED');expect(r).toBeTruthy();
 expect((await call('Project Manager',path(r,'changes'),{action:'CANCEL',note:'Cannot cancel after dispatch'})).status).toBe(409);
 const rejected=await call('Supervisor',path(r,'receipts'),{reference:'REJECT-1',note:'Wrong equipment returned unused',decision:'REJECTED',lines:[{key:'0',acceptedQuantity:0}]});expect(rejected.status).toBe(200);let current:any=await rejected.json();expect(current.workflow.phase).toBe('SITE_ISSUE_REVIEW');
 const close={reference:'FIN-RETURN',note:'Verified unused return and no source expense',financialOutcome:'RETURNED_NO_COST'};expect((await call('Finance Manager',path(r,'close'),close)).status).toBe(409);
 for(const dispatch of current.dispatches)expect((await call('Fleet Manager',`/fleet/assignments/${dispatch.assignment.id}`,{status:'RETURNED',endDate:'2026-12-03'},'PUT')).status).toBe(200);
 expect((await call('Fleet Manager',path(r,'resolve-site-issue'),{issueKey:current.details.siteIssues[0].key,resolution:'RETURNED',reference:'FLEET-RETURN-1',note:'Both units returned unused'})).status).toBe(200);
 const finished=await call('Finance Manager',path(r,'close'),close);expect(finished.status,await finished.clone().text()).toBe(200);const result:any=await finished.json();expect(result.dispatches.every((d:any)=>d.commitment.estimatedCost===0)).toBe(true);expect(result.details.closure.releasedCommitments.every((c:any)=>c.estimatedCost>0)).toBe(true);
});

it('reviews a project change from the mobile Fleet inbox and preserves the draft during search', async () => {
  const row = await request('EQUIPMENT','DEPARTMENT');
  expect((await call('Project Manager',path(row,'changes'),{action:'CANCEL',note:'Site released this crane'})).status).toBe(200);
  const {id,email,name,role} = users['Fleet Manager'];
  const user = {id,email,name,role};
  const token = jwt.sign(user,JWT_SECRET,{expiresIn:'1h'});
  const browser = await puppeteer.launch({headless:true,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage();
    await page.setViewport({width:390,height:844});
    await page.evaluateOnNewDocument((user,token)=>{
      localStorage.setItem('gcm_user',JSON.stringify(user));
      localStorage.setItem('gcm_token',token);
      localStorage.setItem('gcm_erp_language','en');
    },user,token);
    await page.goto(url+'/resource-reviews');
    await page.waitForFunction(code=>Array.from(document.querySelectorAll('article')).some(a=>a.innerText.includes(code)),{},row.code);
    const search = 'section[aria-busy] input[type=search]';
    await page.type(search,row.code);
    const note = 'section[aria-busy] article:not([hidden]) textarea';
    await page.type(note,'Crane reservation released');
    await page.type(search,'zzz');
    expect(await page.$(note)).toBeNull();
    for(let i=0;i<3;i++) await page.keyboard.press('Backspace');
    expect(await page.$eval(note,el=>(el as HTMLTextAreaElement).value)).toBe('Crane reservation released');
    const response = page.waitForResponse(r=>r.url().endsWith(path(row,'change-review')) && r.request().method()==='POST');
    await page.$eval('article:not([hidden]) fieldset',el=>{
      const button=Array.from(el.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Approve change');
      if(!button || button.disabled) throw Error('Missing approval action');
      button.click();
    });
    expect((await response).status()).toBe(200);
    await page.waitForFunction(code=>!Array.from(document.querySelectorAll('article')).some(a=>a.innerText.includes(code)),{},row.code);
    expect((await prisma.projectRequisition.findUniqueOrThrow({where:{id:row.id}})).status).toBe('CANCELLED');
  } finally { await browser.close(); }
},90000);
