// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import {vi,beforeAll,afterAll,afterEach,it,expect} from 'vitest';
const fixture=await vi.hoisted(async()=>{const {createIsolatedTestDatabase}=await import('./lib/test-isolated-database');return createIsolatedTestDatabase('workflow-remediation-dec05');});
import express from 'express';
import jwt from 'jsonwebtoken';
import {prisma,authenticateToken,JWT_SECRET} from './utils';
import manpower from './routes/manpower';
import procurement from './routes/procurement';
import cron from './routes/cron';
import adminRouter from './routes/admin';
import rfqs from './routes/rfqs';
import transactions from './routes/transactions';
import inventory from './routes/inventory';
import treasury from './routes/treasury';
import finance from './routes/finance';
import {zatcaProvider} from './lib/zatcaProvider';
import {AccountingAutomationService} from './services/accounting-automation.service';
import {submitFiscalDocument, reconcileFiscalDocument} from './services/fiscal-documents';
import {createReportReader} from './services/report-budget';
import reports from './routes/reports';
let server:any,url:string,client:any,admin:any,token:string,seq=0;
async function request(path:string,body?:any,method='POST'){const r=await fetch(url+path,{method,headers:{Authorization:token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json() as any};}
const accepted=(p:any)=>({uuid:p.uuid,invoiceHash:'hash-'+p.uuid,previousInvoiceHash:p.previousInvoiceHash||'',qrCode:'fixture-qr',status:'CLEARED',clearedAt:new Date().toISOString(),simulationMode:true,complianceStatus:'SIMULATED_SANDBOX',clearedInvoiceXml:'<Invoice>isolated fixture</Invoice>',warningMessages:[]});
async function prepared(p:any){const result=accepted(p);await p.onPrepared?.({uuid:p.uuid,invoiceHash:result.invoiceHash,previousInvoiceHash:result.previousInvoiceHash,qrCode:result.qrCode,signedXml:result.clearedInvoiceXml});return result;}
async function invoice(){return prisma.financeInvoice.create({data:{code:'FIX-INV-'+(++seq),clientId:client.id,amount:100,vatAmount:15,grossAmount:115,status:'DRAFT'}});}
async function project(status='ACTIVE'){return prisma.project.create({data:{code:'FIX-P-'+(++seq),title:'Fixture project',status}});}
async function po(mode='WAREHOUSE'){const mat=await prisma.material.create({data:{code:'FIX-MAT-'+(++seq),name:'Exact SKU '+seq,unit:'PCS',unitCost:10,quantity:0}});const po=await prisma.purchaseOrder.create({data:{code:'FIX-PO-'+seq,supplierName:'Fixture supplier',totalAmount:20,status:'APPROVED',deliveryMode:mode,items:{create:{description:'A different descriptive label',materialId:mat.id,quantity:2,unitPrice:10}}},include:{items:true}});return {mat,po};}
beforeAll(async()=>{
 process.env.CRON_SECRET='fixture-cron-secret-not-a-user-jwt';
 admin=await prisma.user.create({data:{email:'remediation@fixture.invalid',name:'Remediation Admin',role:'Admin',passwordHash:'fixture',isActive:true}});
 token='Bearer '+jwt.sign({id:admin.id,email:admin.email,name:admin.name,role:admin.role},JWT_SECRET);
 client=await prisma.client.create({data:{code:'FIX-CLI',name:'Fixture client'}});
 await AccountingAutomationService.ensureChartOfAccounts(prisma);
 await prisma.warehouse.create({data:{code:'FIX-WH',name:'Fixture warehouse',isDefault:true}});
 const app=express();app.use(express.json());app.use(authenticateToken);
 for(const [path,router] of [['rfqs',rfqs],['transactions',transactions],['inventory',inventory],['treasury',treasury],['finance',finance],['manpower',manpower],['procurement',procurement],['cron',cron],['admin',adminRouter],['reports',reports]] as const)app.use('/'+path,router);
 server=await new Promise<any>(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});url='http://127.0.0.1:'+server.address().port;
});
afterEach(()=>vi.restoreAllMocks());
afterAll(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));await prisma.$disconnect();fixture.cleanup();});
it('F13 rolls RFQ creation back when its mandatory audit fails',async()=>{
 await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_rfq BEFORE INSERT ON "AuditLog" WHEN NEW.entity='Rfq' BEGIN SELECT abs(-9223372036854775808) /* audit injection */; END`);
 try{expect((await request('/rfqs',{code:'FIX-RFQ',clientId:client.id,title:'RFQ rollback',enquiryCategory:'MANPOWER'})).status).toBe(500);}finally{await prisma.$executeRawUnsafe('DROP TRIGGER fail_rfq');}
 expect(await prisma.rfq.findUnique({where:{code:'FIX-RFQ'}})).toBeNull();
});
it('F07 rolls quotation summary, version, and header back on transition failure',async()=>{
 const t=await prisma.transactionHeader.create({data:{code:'FIX-Q',clientId:client.id,subject:'Fixture quotation',transactionType:'Proposal',createdBy:admin.email,lineItems:{create:{itemNumber:1,description:'Work',quantity:1,unit:'EA',costPricePerUnitExVat:50,sellingPricePerUnitExVat:100,totalCostExVat:50,totalSellingExVat:100,netProfitExVat:50,markupPercentage:100,grossMarginPercentage:50,vatRatePercentage:15,vatAmount:15,totalIncVat:115}}}});
 await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_quote BEFORE UPDATE ON "TransactionHeader" WHEN NEW.status='Pending Approval' BEGIN SELECT abs(-9223372036854775808) /* header injection */; END`);
 try{expect((await request('/transactions/'+t.id+'/workflow',{action:'SUBMIT'})).status).toBe(500);}finally{await prisma.$executeRawUnsafe('DROP TRIGGER fail_quote');}
 const saved=await prisma.transactionHeader.findUniqueOrThrow({where:{id:t.id},include:{versions:true,financialSummary:true}});
 expect(saved.status).toBe('Draft');expect(saved.versions).toHaveLength(0);expect(saved.financialSummary).toBeNull();
 expect((await request('/transactions/'+t.id+'/workflow',{action:'SUBMIT'})).status).toBe(200);
 expect((await prisma.transactionHeader.findUniqueOrThrow({where:{id:t.id}})).status).toBe('Pending Approval');
});
it('F09/F12 preserves unit cost and blocks closed-project replenishment',async()=>{
 const p=await project(),closed=await project('COMPLETED'),{mat}=await po();
 const r=await request('/inventory/replenish',{projectId:p.id,materialId:mat.id,quantity:3});expect(r.status).toBe(201);
 const item=await prisma.siteMaterialRequisitionItem.findFirstOrThrow({where:{requisitionId:r.data.record.id}});expect(item.estimatedCost).toBe(10);expect(item.quantity*item.estimatedCost).toBe(30);
 expect((await request('/inventory/replenish',{projectId:closed.id,materialId:mat.id,quantity:3})).status).toBe(409);
 expect((await request('/inventory/replenish',{materialId:mat.id,quantity:-1})).status).toBe(400);
});
it('F05 rolls receipt, stock, PO status and movements back on GL failure',async()=>{
 const {mat,po:p}=await po();vi.spyOn(AccountingAutomationService,'postGrnAccepted').mockRejectedValue(new Error('Injected GL failure'));
 expect((await request('/procurement/pos/'+p.id+'/grn',{items:[{itemId:p.items[0].id,receivedQuantity:1}]})).status).toBe(500);
 expect((await prisma.material.findUniqueOrThrow({where:{id:mat.id}})).quantity).toBe(0);
 expect((await prisma.poItem.findUniqueOrThrow({where:{id:p.items[0].id}})).receivedQuantity).toBe(0);
 expect(await prisma.grn.count({where:{poId:p.id}})).toBe(0);expect(await prisma.materialMovement.count({where:{materialId:mat.id}})).toBe(0);
 expect((await prisma.purchaseOrder.findUniqueOrThrow({where:{id:p.id}})).status).toBe('APPROVED');
});
it('F06 keeps SKU/unit identity, applies tolerance to dictionary receipts, and suppresses direct-site stock',async()=>{
 const {mat,po:p}=await po();
 expect((await request('/procurement/pos/'+p.id+'/grn',{itemReceipts:{[p.items[0].id]:3}})).status).toBe(400);
 const receipt=await request('/procurement/pos/'+p.id+'/grn',{itemReceipts:{[p.items[0].id]:1}});expect(receipt.status).toBe(201);expect(receipt.data.journalEntry.totalDebit).toBe(10);
 const material=await prisma.material.findUniqueOrThrow({where:{id:mat.id}});expect(material.quantity).toBe(1);expect(material.unit).toBe('PCS');
 expect(await prisma.material.count({where:{name:'A different descriptive label'}})).toBe(0);
 const direct=await po('DIRECT_SITE');const r=await request('/procurement/pos/'+direct.po.id+'/grn',{itemReceipts:{[direct.po.items[0].id]:1}});expect(r.status).toBe(201);
 expect((await prisma.material.findUniqueOrThrow({where:{id:direct.mat.id}})).quantity).toBe(0);
 expect(r.data.journalEntry.lines.some((line:any)=>line.account.code==='5010'&&line.debit===10)).toBe(true);
});
it('F10/F15 prevents concurrent duplicate assignments and edits notes without creating placements',async()=>{
 const p=await project();const worker=await prisma.worker.create({data:{code:'FIX-W',iqama_expiry:new Date('2035-01-01'),first_name:'Fixture',last_name:'Worker',full_name:'Fixture Worker',personnelDomain:'MANPOWER_WORKER',employmentType:'FREELANCER'}});
 const results=await Promise.all([1,2].map(()=>request('/manpower/assignments',{project_id:p.id,worker_ids:[worker.id]})));expect(results.map(r=>r.status).sort()).toEqual([201,409]);
 const assignment=await prisma.workerAssignment.findFirstOrThrow({where:{worker_id:worker.id}});
 expect((await request('/manpower/assignments/'+assignment.id,{notes:'Revised gate instructions'},'PUT')).status).toBe(200);
 expect(await prisma.workerAssignment.count({where:{worker_id:worker.id}})).toBe(1);
 expect((await request('/manpower/assignments/'+assignment.id,{worker_ids:[worker.id]},'PUT')).status).toBe(400);
});
it('F08/F11 requires parent ownership and real posted evidence; never auto-matches a difference',async()=>{
 const gl=await prisma.account.findUniqueOrThrow({where:{code:'1010'}});
 const bank=await prisma.bankAccount.create({data:{code:'FIX-BANK',bankName:'Fixture',accountName:'Fixture',accountNumber:'TEST',glAccountId:gl.id,currentBalance:1000}});
 const make=(code:string)=>prisma.bankReconciliation.create({data:{code,bankAccountId:bank.id,statementDate:new Date(),statementBalance:1050,bookBalance:1000,difference:50,lines:{create:{transactionDate:new Date(),description:'Deposit',amount:50}}},include:{lines:true}});
 const a=await make('FIX-RA'),b=await make('FIX-RB');
 expect((await request('/treasury/reconciliations/'+a.id+'/match-line',{lineId:b.lines[0].id,journalEntryId:'missing'},'PUT')).status).toBe(404);
 expect((await request('/treasury/reconciliations/'+a.id+'/match-line',{lineId:a.lines[0].id,journalEntryId:'missing'},'PUT')).status).toBe(400);
 expect((await request('/treasury/reconciliations/'+a.id+'/finalize',{postAdjustmentGl:true})).status).toBe(409);
 expect((await prisma.bankReconciliationLine.findUniqueOrThrow({where:{id:a.lines[0].id}})).isMatched).toBe(false);
 const revenue=await prisma.account.findUniqueOrThrow({where:{code:'4010'}});
 const j=await prisma.journalEntry.create({data:{code:'FIX-BANK-JV',entryDate:new Date(),description:'Evidenced deposit',referenceType:'ADJUSTMENT',referenceId:'FIX-REF',status:'POSTED',totalDebit:50,totalCredit:50,lines:{create:[{accountId:gl.id,debit:50,credit:0},{accountId:revenue.id,debit:0,credit:50}]}}});
 expect((await request('/treasury/reconciliations/'+a.id+'/match-line',{lineId:a.lines[0].id,journalEntryId:j.id},'PUT')).status).toBe(200);
 expect((await request('/treasury/reconciliations/'+a.id+'/finalize',{})).status).toBe(409);
 await prisma.bankAccount.update({where:{id:bank.id},data:{currentBalance:1050}});
 expect((await request('/treasury/reconciliations/'+a.id+'/finalize',{})).status).toBe(200);
 expect(await prisma.journalEntry.count({where:{referenceType:'BANK_RECON',referenceId:a.id}})).toBe(0);
});
it('F02 refuses a locked period before gateway transmission',async()=>{
 const now=new Date(),year=now.getUTCFullYear();const fy=await prisma.fiscalYear.create({data:{code:'FIX-FY',name:'Locked fixture',startDate:new Date(Date.UTC(year,0,1)),endDate:new Date(Date.UTC(year+1,0,1)-1),periods:{create:{periodNumber:1,name:'Locked',startDate:new Date(Date.UTC(year,0,1)),endDate:new Date(Date.UTC(year+1,0,1)-1),isLocked:true}}}});
 const inv=await invoice();const mock=vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>prepared(p) as any);
 try{expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBeGreaterThanOrEqual(400);expect(mock).not.toHaveBeenCalled();expect(await prisma.journalEntry.count({where:{referenceType:'INVOICE',referenceId:inv.id}})).toBe(0);}finally{await prisma.accountingPeriod.deleteMany({where:{fiscalYearId:fy.id}});await prisma.fiscalYear.delete({where:{id:fy.id}});}
});
it('F03 recovers accepted outbox evidence when invoice projection persistence fails without resubmitting',async()=>{
 const inv=await invoice();const mock=vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>prepared(p) as any);
 await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_accepted BEFORE UPDATE ON "FinanceInvoice" WHEN NEW.issuanceStatus='SUBMITTED_ACCEPTED' BEGIN SELECT abs(-9223372036854775808) /* projection injection */; END`);
 try{expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBe(500);}finally{await prisma.$executeRawUnsafe('DROP TRIGGER fail_accepted');}
 const document=await prisma.fiscalDocument.findFirstOrThrow({where:{invoiceId:inv.id}});expect(document.state).toBe('ACCEPTED');expect(document.signedXml).toBeTruthy();
 expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBe(200);expect(mock).toHaveBeenCalledTimes(1);
 expect(await prisma.journalEntry.count({where:{referenceType:'INVOICE',referenceId:inv.id}})).toBe(1);
});
it('F03 holds uncertain gateway outcomes without allocating a second identity',async()=>{
 const inv=await invoice();const mock=vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>{await prepared(p);throw new Error('Connection lost after transmission');});
 await request('/finance/invoices/'+inv.id+'/issue',{});
 const document=await prisma.fiscalDocument.findFirstOrThrow({where:{invoiceId:inv.id}});expect(document.state).toBe('UNCERTAIN');expect(document.id).toBe((await prisma.financeInvoice.findUniqueOrThrow({where:{id:inv.id}})).zatcaUuid);
 expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBe(409);expect(mock).toHaveBeenCalledTimes(1);expect(await prisma.fiscalDocument.count({where:{invoiceId:inv.id}})).toBe(1);
});
it('F04 allocates distinct counters across invoices and chains generated rejected documents',async()=>{
 const captured:any[]=[];vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>{captured.push(p);return prepared(p) as any;});
 const invoices=await Promise.all([invoice(),invoice()]);const results=await Promise.all(invoices.map(inv=>request('/finance/invoices/'+inv.id+'/issue',{})));expect(results.map(r=>r.status)).toEqual([200,200]);
 const ordered=captured.sort((a,b)=>a.icv-b.icv);expect(ordered[1].icv).toBe(ordered[0].icv+1);expect(ordered[1].previousInvoiceHash).toBe('hash-'+ordered[0].uuid);
 vi.restoreAllMocks();let reject=true;const seen:any[]=[];vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>{seen.push(p);const result=await prepared(p);return {...result,status:reject?'REJECTED':'CLEARED'} as any;});
 const inv=await invoice();const payload:any={id:inv.id,code:inv.code,clientId:client.id,amount:100,vatAmount:15};
 expect((await submitFiscalDocument(payload)).status).toBe('REJECTED');reject=false;await submitFiscalDocument(payload);
 expect(seen[1].uuid).not.toBe(seen[0].uuid);expect(seen[1].previousInvoiceHash).toBe('hash-'+seen[0].uuid);expect(await prisma.fiscalDocument.count({where:{invoiceId:inv.id}})).toBe(2);
});
it('F14 allows the authenticated admin queue while retaining cron secret authentication',async()=>{
 expect((await request('/cron/zatca-queue-sync',{})).status).toBe(401);
 const handler=vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>prepared(p) as any);
 const r=await request('/admin/zatca/queue-sync',{});expect([200,207]).toContain(r.status);expect(r.data.details.scannedCount).toBeTypeOf('number');
});

it('F05 receipt replay returns the original posting and rejects changed quantities', async()=>{
 const {mat,po:p}=await po();const body={code:'FIX-REPLAY',items:[{itemId:p.items[0].id,receivedQuantity:1}]};
 const first=await request('/procurement/pos/'+p.id+'/grn',body),second=await request('/procurement/pos/'+p.id+'/grn',body);
 expect(first.status).toBe(201);expect(second.status).toBe(201);expect(second.data.idempotent).toBe(true);expect(second.data.id).toBe(first.data.id);
 expect((await prisma.material.findUniqueOrThrow({where:{id:mat.id}})).quantity).toBe(1);
 expect(await prisma.journalEntry.count({where:{referenceType:'GRN',referenceId:first.data.id}})).toBe(1);
 expect((await request('/procurement/pos/'+p.id+'/grn',{...body,items:[{itemId:p.items[0].id,receivedQuantity:2}]})).status).toBe(409);
});
it('F17 reports unknown scheduler provisioning and observable failed executions honestly',async()=>{
 const status=async()=>{const r=await fetch(url+'/cron/status',{headers:{Authorization:token,'x-cron-secret':process.env.CRON_SECRET!}});return r.json() as Promise<any>;};
 const first=await status();expect(first.status).toBe('ATTENTION_REQUIRED');expect(first.activeTasks.every((task:any)=>task.schedulerStatus==='UNVERIFIED')).toBe(true);expect(first.activeTasks.some((task:any)=>task.status==='NEVER_OBSERVED')).toBe(true);
 await prisma.auditLog.create({data:{code:'FIX-CRON-FAIL',action:'CRON_JOB_STATE',entity:'CronJob',entityId:'daily-backup',details:JSON.stringify({state:'FAILED',finishedAt:new Date().toISOString()})}});
 const failed=await status();expect(failed.activeTasks.find((task:any)=>task.name==='daily-backup').status).toBe('FAILED');expect(failed.queue.pendingCount).toBeTypeOf('number');
});
it('F18 paginates beyond 100 workers and refuses oversized reports without partial totals',async()=>{
 await prisma.worker.createMany({data:Array.from({length:2001},(_,i)=>({code:'FIX-BULK-'+i,first_name:'Bulk',last_name:String(i),full_name:'Bulk '+i,personnelDomain:'MANPOWER_WORKER'}))});
 const first=await request('/manpower/workers?page=1&pageSize=500',undefined,'GET');expect(first.status).toBe(200);expect(first.data.pageSize).toBe(100);expect(first.data.items).toHaveLength(100);expect(first.data.total).toBeGreaterThan(2000);
 const seen=new Set(first.data.items.map((worker:any)=>worker.id));
 for(let page=2;seen.size<first.data.total;page++){const r=await request('/manpower/workers?page='+page+'&pageSize=100',undefined,'GET');expect(r.status).toBe(200);expect(r.data.items.length).toBeGreaterThan(0);for(const worker of r.data.items)seen.add(worker.id);}
 expect(seen.size).toBe(first.data.total);
 await expect(createReportReader()('worker',{where:{personnelDomain:'MANPOWER_WORKER'}})).rejects.toMatchObject({httpStatus:413});
 const future=new Date(Date.now()+86400000).toISOString();expect(await createReportReader({startDate:future})('worker')).toEqual([]);
 expect((await request('/reports/manpower',undefined,'GET')).status).toBe(413);
 const contract=await prisma.contract.create({data:{code:'FIX-ROSTER-CON',title:'Roster fixture',clientId:client.id,value:1000,status:'ACTIVE'}});
 const requirement=await prisma.manpowerRequirement.create({data:{code:'FIX-ROSTER-REQ',request_title:'Large roster fixture',client_id:client.id,contract_id:contract.id,request_date:new Date(),required_start_date:new Date(),requested_by:admin.id,lines:{create:{code:'FIX-ROSTER-LINE',trade:'Welder',required_quantity:150,start_date:new Date()}}},include:{lines:true}});
 const crew=await prisma.deploymentGroup.create({data:{code:'FIX-ROSTER-DG',name:'Large crew',manpower_requirement_id:requirement.id,client_id:client.id,contract_id:contract.id,start_date:new Date(),created_by:admin.id}});
 const workers=await prisma.worker.findMany({where:{code:{startsWith:'FIX-BULK-'}},select:{id:true},take:150});
 await prisma.deploymentGroupWorker.createMany({data:workers.map((worker,index)=>({code:'FIX-ROSTER-W-'+index,manpower_requirement_id:requirement.id,manpower_requirement_line_id:requirement.lines[0].id,deployment_group_id:crew.id,worker_id:worker.id,trade:'Welder',start_date:new Date(),added_by:admin.id}))});
 const page1=await request('/manpower/deployment-groups/'+crew.id,undefined,'GET');const page2=await request('/manpower/deployment-groups/'+crew.id+'?rosterPage=2',undefined,'GET');
 expect(page1.data.workers).toHaveLength(100);expect(page2.data.workers).toHaveLength(50);expect(page1.data.rosterWindow.total).toBe(150);
 const detail=await request('/manpower/requirements/'+requirement.id,undefined,'GET');expect(detail.data.detailWindow.activeCrewWorkers).toBe(150);expect(detail.data.deployment_groups[0].workers).toHaveLength(100);

});
it('F03 requires recorded Finance evidence for uncertain recovery and preserves its original identity',async()=>{
 const inv=await invoice();vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>{await prepared(p);throw new Error('Gateway response lost');});
 await request('/finance/invoices/'+inv.id+'/issue',{});const doc=await prisma.fiscalDocument.findFirstOrThrow({where:{invoiceId:inv.id}});
 await expect(reconcileFiscalDocument(doc.id,'ACCEPTED','',admin)).rejects.toMatchObject({code:'FISCAL_EVIDENCE_REQUIRED'});
 await reconcileFiscalDocument(doc.id,'ACCEPTED','Synthetic test attestation REF-123; not live acceptance',admin);
 expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBe(200);
 expect(await prisma.fiscalDocument.count({where:{invoiceId:inv.id}})).toBe(1);expect((await prisma.financeInvoice.findUniqueOrThrow({where:{id:inv.id}})).zatcaUuid).toBe(doc.id);
 expect(await prisma.auditLog.count({where:{entityId:doc.id,action:'FISCAL_MANUAL_RECONCILIATION'}})).toBe(1);
});
it('F02 retains gateway acceptance when the accounting period closes before finalization',async()=>{
 const now=new Date(),year=now.getUTCFullYear();let fiscalYearId:string|undefined;
 const inv=await invoice();const gateway=vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>{
   const result=await prepared(p);
   const fy=await prisma.fiscalYear.create({data:{code:'FIX-LOCK-AFTER-GATEWAY',name:'Lock after gateway fixture',startDate:new Date(Date.UTC(year,0,1)),endDate:new Date(Date.UTC(year+1,0,1)-1),periods:{create:{periodNumber:1,name:'Lock after acceptance',startDate:new Date(Date.UTC(year,0,1)),endDate:new Date(Date.UTC(year+1,0,1)-1),isLocked:true}}}});fiscalYearId=fy.id;return result as any;
 });
 try {
  expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBeGreaterThanOrEqual(400);
  expect((await prisma.financeInvoice.findUniqueOrThrow({where:{id:inv.id}})).issuanceStatus).toBe('SUBMITTED_ACCEPTED');
  expect((await prisma.fiscalDocument.findFirstOrThrow({where:{invoiceId:inv.id}})).state).toBe('ACCEPTED');
  expect(await prisma.journalEntry.count({where:{referenceType:'INVOICE',referenceId:inv.id}})).toBe(0);
 }finally{if(fiscalYearId){await prisma.accountingPeriod.deleteMany({where:{fiscalYearId}});await prisma.fiscalYear.delete({where:{id:fiscalYearId}});}}
 expect((await request('/finance/invoices/'+inv.id+'/issue',{})).status).toBe(200);expect(gateway).toHaveBeenCalledTimes(1);
});
it('F03 the real provider stops when preparation persistence fails and stores signed XML before simulated reporting succeeds',async()=>{
 const prior=process.env.ZATCA_SIMULATION_MODE;process.env.ZATCA_SIMULATION_MODE='true';
 const inv=await invoice();const input:any={id:inv.id,code:inv.code,clientId:client.id,amount:100,vatAmount:15,invoiceSubtype:'0200000',strictValidation:false,sellerName:'Fixture Seller',vatRegistrationNumber:'300000000000003'};
 await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_prepared BEFORE UPDATE ON "FiscalDocument" WHEN NEW.state='SUBMITTING' BEGIN SELECT abs(-9223372036854775808) /* prepared persistence injection */; END`);
 try{await expect(submitFiscalDocument(input,true)).rejects.toThrow();const attempt=await prisma.fiscalDocument.findFirstOrThrow({where:{invoiceId:inv.id}});expect(attempt.state).toBe('PREPARATION_FAILED');expect(attempt.counter).toBeNull();expect(attempt.signedXml).toBeNull();expect(attempt.responseJson).toBeNull();}
 finally{await prisma.$executeRawUnsafe('DROP TRIGGER fail_prepared');}
 try{const result=await submitFiscalDocument(input,true);expect(result.status).toBe('REPORTED');const document=await prisma.fiscalDocument.findUniqueOrThrow({where:{id:result.uuid}});expect(document.signedXml).toContain('<Invoice');expect(document.invoiceHash).toBe(result.invoiceHash);expect(document.state).toBe('ACCEPTED');}
 finally{if(prior===undefined)delete process.env.ZATCA_SIMULATION_MODE;else process.env.ZATCA_SIMULATION_MODE=prior;}
});
it('F03/F04 diagnostic dry runs cannot replace persisted invoice identities or use a live pipeline gateway',async()=>{
 const before=await prisma.financeInvoice.findMany({select:{id:true,isIssued:true,zatcaUuid:true,zatcaInvoiceHash:true,issuanceStatus:true},orderBy:{id:'asc'}});
 const journals=await prisma.journalEntry.count(), documents=await prisma.fiscalDocument.count();
 vi.spyOn(zatcaProvider,'isSimulationMode').mockReturnValue(true);
 vi.spyOn(zatcaProvider,'submitInvoiceForClearance').mockImplementation(async(p:any)=>({...accepted({...p,uuid:'nonpersistent-preview-uuid'}),simulationMode:true}) as any);
 const preview=await request('/admin/zatca/simulate-clearance',{});expect(preview.status).toBe(200);
 expect(await prisma.financeInvoice.findMany({select:{id:true,isIssued:true,zatcaUuid:true,zatcaInvoiceHash:true,issuanceStatus:true},orderBy:{id:'asc'}})).toEqual(before);
 expect(await prisma.journalEntry.count()).toBe(journals);expect(await prisma.fiscalDocument.count()).toBe(documents);
 vi.mocked(zatcaProvider.isSimulationMode).mockReturnValue(false);
 expect((await request('/admin/simulate-pipeline',{})).status).toBe(403);expect(await prisma.financeInvoice.count()).toBe(before.length);
});

it('clears partial PO accruals at receipt value and posts only supplier totals to payables', async () => {
  const {po: order} = await po('DIRECT_SITE');
  const itemId = order.items[0].id;
  const path = '/procurement/pos/' + order.id;
  const opening = (await prisma.account.findUniqueOrThrow({where:{code:'2020'}})).balance;
  for (const n of [1, 2]) {
    const receipt = await request(path + '/grn', {items:[{itemId, receivedQuantity:1}], deliveryNote:'PART-'+n});
    expect(receipt.status, JSON.stringify(receipt.data)).toBe(201);
  }
  for (const n of [1, 2]) {
    const bill = await request(path + '/vendor-invoices/approve', {invoiceNumber:'PART-BILL-'+n,
      billItems:[{poItemId:itemId, quantityBilled:1, unitPrice:9}]});
    expect([200,201], JSON.stringify(bill.data)).toContain(bill.status);
    const journal = await prisma.journalEntry.findFirstOrThrow({where:{referenceType:'VENDOR_BILL',referenceId:bill.data.vendorBill.id},include:{lines:{include:{account:true}}}});
    expect(journal.lines.find(l=>l.account.code==='2020')?.debit).toBe(10);
    expect(journal.lines.find(l=>l.account.code==='5010')?.credit).toBe(1);
    expect(journal.lines.find(l=>l.account.code==='2010')?.credit).toBe(10.35);
    expect(journal.totalDebit).toBe(journal.totalCredit);
    expect((await prisma.account.findUniqueOrThrow({where:{code:'2020'}})).balance).toBeCloseTo(opening+20-10*n);
  }
});
