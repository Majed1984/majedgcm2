import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'project-browser-acceptance-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('project-workspace-browser');
});
import express from 'express';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import puppeteer from 'puppeteer';
import type { Server } from 'node:http';
import type { Page } from 'puppeteer';
import { prisma, authenticateToken, notificationsRouter } from './utils';
import auth from './routes/auth';
import projects from './routes/projects';
import api from './routes/api';
import dashboard from './routes/dashboard';
let server: Server, base: string, project: any, worker: any, plannedProject:any;
const password = 'ProjectBrowserPassword#2026';
async function clickButton(page: Page, label: string) {
  await page.waitForFunction(expected => Array.from(document.querySelectorAll('button')).some(element => element.textContent?.trim() === expected && !element.matches(':disabled') && element.getClientRects().length > 0), {}, label);
  for (const button of await page.$$('button')) {
    if (await button.boundingBox() && await button.evaluate((element, expected) => element.textContent?.trim() === expected, label)) { await button.click(); return; }
  }
  throw new Error(`Visible workflow button not found: ${label}`);
}
async function waitText(page: Page, text: string) { await page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 15000 }, text); }
async function replaceInput(page: Page, selector: string, text: string) {
  await page.waitForSelector(selector);
  await page.$eval(selector, (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true }));
  }, text);
}
async function login(page: Page, email: string) {
  await replaceInput(page, 'input[type="email"]', email); await replaceInput(page, 'input[type="password"]', password);
  await clickButton(page, 'Sign In to ERP'); await page.waitForSelector('[data-testid="project-personnel-timesheets"]');
}
beforeAll(async () => {
  for (const [email, role] of [['pm@browser.invalid', 'Project Manager'], ['admin@browser.invalid', 'Admin']]) await prisma.user.create({ data: { email, role, name: `Browser ${role}`, passwordHash: await bcrypt.hash(password, 10), isActive: true } });
  project = await prisma.project.create({ data: { code: 'BROWSER-WORKSPACE', title: 'Project workflow browser acceptance', status: 'ACTIVE' } });
  const pm=await prisma.user.findUniqueOrThrow({where:{email:"pm@browser.invalid"}});
  await prisma.projectMembership.create({data:{userId:pm.id,projectId:project.id,assignedBy:"EXPLICIT_TEST_FIXTURE"}});
  plannedProject=await prisma.project.create({data:{code:'BROWSER-BASELINE',title:'Browser baseline lifecycle project',status:'PLANNED',estimatedCost:50000,contractValue:100000,createdAt:new Date('2020-01-01')}});
  await prisma.projectMembership.create({data:{userId:pm.id,projectId:plannedProject.id,assignedBy:'BROWSER_FIXTURE'}});
  const milestone=await prisma.milestone.create({data:{code:'BROWSER-BASELINE-M',name:'Civil plan',projectId:plannedProject.id,weight:100}});
  await prisma.stage.create({data:{code:'BROWSER-BASELINE-S',name:'Foundations',milestoneId:milestone.id,weight:100,estMaterials:20000}});
  await prisma.project.createMany({data:Array.from({length:105},(_,i)=>({code:'BROWSER-PORTFOLIO-'+i,title:'Portfolio fixture '+i,status:'DRAFT'}))});
  worker = await prisma.worker.create({ data: { code: 'BROWSER-ENGINEER', first_name: 'Browser', last_name: 'Engineer', full_name: 'Browser Engineer', personnelDomain: 'COMPANY_EMPLOYEE', status: 'ACTIVE', base_salary: 5000 } });
  await prisma.workerAssignment.create({ data: { code: 'BROWSER-ASSIGNMENT', worker_id: worker.id, projectId: project.id, project_id: project.id, start_date: new Date('2026-01-01'), status: 'ACTIVE' } });
  const app = express(); app.use(express.json());
  app.use('/api/auth', auth); app.use('/api', authenticateToken); app.use('/api/notifications', notificationsRouter);
  app.use('/api', api); app.use('/api/projects', projects); app.use('/api/dashboard', dashboard);
  const dist = path.resolve('dist/public'); app.use(express.static(dist)); app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  server = await new Promise<Server>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); }); base = `http://127.0.0.1:${(server.address() as any).port}`;
}, 60000);
afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await prisma.$disconnect(); fixture.cleanup(); });
describe('Project workspace browser acceptance', () => {
  it('submits company project time, approves independent partial fulfilment, and reviews time as a different approver', async () => {
    const browser = await puppeteer.launch({ headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
    try {
      const page = await browser.newPage(); page.setDefaultTimeout(15000); const errors: string[] = []; page.on('pageerror', error => errors.push(String(error)));
      await page.goto(`${base}/projects/${project.id}?tab=personnel`); await login(page, 'pm@browser.invalid');
      await replaceInput(page, '[aria-label="Project timesheet date"]', '2026-11-15');
      await page.waitForSelector('[aria-label="Select Browser Engineer"]', { visible: true });
      await page.click('[aria-label="Select Browser Engineer"]');
      await page.waitForFunction(() => (document.querySelector('[aria-label="Select Browser Engineer"]') as HTMLInputElement)?.checked);
      await page.type('[aria-label="Browser Engineer work notes"]', 'Civil site coordination');
      await clickButton(page, 'Submit selected timesheets'); await waitText(page, 'Project time submitted.');
      const entry = await prisma.projectTimeEntry.findFirstOrThrow({ where: { projectId: project.id, workerId: worker.id } });
      expect(entry.status).toBe('SUBMITTED'); expect(entry.nativeTimesheetId).toBeNull();
      await clickButton(page, 'Resource Requisitions'); await page.waitForSelector('[data-testid="project-resource-requisitions"]');
      await page.select('[aria-label="Requisition fulfilment workflow"]', 'PROJECT'); await page.select('[aria-label="Resource request type"]', 'MATERIAL');
      await page.type('[aria-label="Requisition title"]', 'Browser independent barriers'); await page.type('[aria-label="Line 1 description"]', 'Safety barrier');
      await replaceInput(page, '[aria-label="Line 1 quantity"]', '2');
      await clickButton(page, 'Create independent project request'); await waitText(page, 'created for project manager approval');
      const request = await prisma.projectRequisition.findFirstOrThrow({ where: { projectId: project.id, title: 'Browser independent barriers' } });
      await page.waitForSelector(`[aria-label="Project review note ${request.code}"]`, { visible: true });
      await page.type(`[aria-label="Project review note ${request.code}"]`, 'Approved site requirement'); await clickButton(page, 'Approve project request'); await waitText(page, 'Record project fulfilment');
      await replaceInput(page, `[aria-label="Fulfil ${request.code} line 1"]`, '1');
      await page.type(`[aria-label="Project review note ${request.code}"]`, 'First delivery inspected'); await page.type(`[aria-label="Fulfilment reference ${request.code}"]`, 'DEL-BROWSER-1');
      await clickButton(page, 'Record project fulfilment'); await waitText(page, '1 outstanding');
      expect((await prisma.projectRequisition.findUniqueOrThrow({ where: { id: request.id } })).status).toBe('PARTIALLY_FULFILLED');
      expect(await prisma.projectCost.count({ where: { projectId: project.id } })).toBe(0);
      await clickButton(page, 'Sign Out'); await page.goto(`${base}/projects/${project.id}?tab=personnel`); await login(page, 'admin@browser.invalid');
      await page.waitForSelector(`[aria-label="Review note ${entry.code}"]`, { visible: true });
      await page.type(`[aria-label="Review note ${entry.code}"]`, 'Checked work record'); await clickButton(page, 'Approve time'); await waitText(page, 'Project time reviewed.');
      expect((await prisma.projectTimeEntry.findUniqueOrThrow({ where: { id: entry.id } })).status).toBe('APPROVED');
      expect(await prisma.payrollReadyRecord.count({ where: { worker_id: worker.id } })).toBe(0);
      expect(await prisma.groupTimesheetWorker.count({ where: { worker_id: worker.id } })).toBe(0);
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  }, 120000);
  it('proposes and independently approves a baseline, activates it, finds an older portfolio record and displays Arabic mobile controls',async()=>{
    const browser=await puppeteer.launch({headless:true,executablePath:process.env.PUPPETEER_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage']});
    try{
      const page=await browser.newPage();page.setDefaultTimeout(15000);const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.accept());
      await page.goto(`${base}/projects/${plannedProject.id}?tab=personnel`);await login(page,'pm@browser.invalid');
      await page.goto(`${base}/projects/${plannedProject.id}?tab=controls`);await page.waitForSelector('[data-testid="project-controls-workspace"]');
      await page.select('[data-testid="project-control-kind"]','BASELINE');
      await page.type('[data-testid="project-control-title"]','Browser baseline plan');await page.type('[data-testid="project-control-description"]','Reviewed scope, schedule and budget proposal.');await replaceInput(page,'[data-testid="project-control-amount"]','60000');
      await clickButton(page,'Save for the responsible review');
      await expect.poll(async()=>prisma.projectControlRecord.findFirst({where:{projectId:plannedProject.id,kind:'BASELINE'}}),{timeout:15000}).not.toBeNull();
      const record=await prisma.projectControlRecord.findFirstOrThrow({where:{projectId:plannedProject.id,kind:'BASELINE'}});expect(record.status).toBe('SUBMITTED');
      await clickButton(page,'Sign Out');await page.goto(`${base}/projects/${plannedProject.id}?tab=personnel`);await login(page,'admin@browser.invalid');await page.goto(`${base}/projects/${plannedProject.id}?tab=controls`);
      await page.waitForSelector(`[data-control-id="${record.id}"]`);await clickButton(page,'Review / resolve');await page.type(`[data-control-id="${record.id}"] textarea`,'Budget and plan independently checked');await clickButton(page,'Approve');
      await expect.poll(async()=>(await prisma.projectControlRecord.findUniqueOrThrow({where:{id:record.id}})).status,{timeout:15000}).toBe('APPROVED');
      await clickButton(page,'Activate approved plan');await expect.poll(async()=>(await prisma.project.findUniqueOrThrow({where:{id:plannedProject.id}})).status,{timeout:15000}).toBe('ACTIVE');
      await page.goto(`${base}/projects`);await page.waitForSelector('input[placeholder="Search by code, title, client, PM, or location..."]');await replaceInput(page,'input[placeholder="Search by code, title, client, PM, or location..."]','Browser baseline lifecycle project');await waitText(page,'Browser baseline lifecycle project');
      await page.setViewport({width:390,height:844});await page.evaluate(()=>localStorage.setItem('gcm_erp_language','ar'));await page.goto(`${base}/projects/${plannedProject.id}?tab=controls`);await waitText(page,'مهام المشروع والحوكمة');
      const controls=await page.$('[data-testid="project-controls-workspace"]');expect(await controls!.evaluate(e=>e.getAttribute('dir'))).toBe('rtl');expect(await controls!.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
      expect(await controls!.evaluate(e=>Array.from(e.querySelectorAll('input,select,textarea')).every(i=>!!i.closest('label')||i.hasAttribute('aria-label')))).toBe(true);
      await page.keyboard.press('Tab');expect(await page.evaluate(()=>document.activeElement!==document.body)).toBe(true);expect(errors).toEqual([]);
    }finally{await browser.close();}
  },120000);

});
