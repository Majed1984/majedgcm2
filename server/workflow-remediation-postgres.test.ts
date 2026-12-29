import {beforeAll,afterAll,it,expect} from 'vitest';
import {spawn,type ChildProcess} from 'node:child_process';
import {createRequire} from 'node:module';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import {createDisposablePostgresServer,runPrismaMigrateDeploy} from './lib/pglite-tcp-server';
let pg:any,db:any,token:string;
const processes:ChildProcess[]=[];const urls:string[]=[];
const secret='fiscal-multiprocess-fixture-jwt-secret-2026';
beforeAll(async()=>{
 const native=process.env.NATIVE_TEST_POSTGRES_URL;
 if(native){const target=new URL(native);if(!['127.0.0.1','localhost'].includes(target.hostname)||!target.pathname.startsWith('/gcm_native_concurrency_'))throw new Error('Disposable native loopback database required.');pg={databaseUrl:native,close:async()=>{}};}else pg=await createDisposablePostgresServer();
 await runPrismaMigrateDeploy(pg.databaseUrl);
 const {PrismaClient}=createRequire(import.meta.url)(path.join(process.cwd(),'server/generated/prisma-postgres'));db=new PrismaClient({datasources:{db:{url:pg.databaseUrl}}});
 const user=await db.user.create({data:{email:'workflow-fiscal-pg@fixture.invalid',name:'Workflow fixture',role:'Admin',passwordHash:'fixture',isActive:true}});
 token='Bearer '+jwt.sign({id:user.id,email:user.email,role:user.role,name:user.name},secret);
 const script=`import express from 'express';
 const {authenticateToken}=await import('./server/utils.ts');
 const {zatcaProvider}=await import('./server/lib/zatcaProvider.ts');
 zatcaProvider.submitInvoiceForClearance=async p=>{const r={uuid:p.uuid,invoiceHash:'pg-hash-'+p.uuid,previousInvoiceHash:p.previousInvoiceHash,qrCode:'fixture-qr',status:'CLEARED',simulationMode:true,complianceStatus:'SIMULATED_SANDBOX',clearedAt:new Date().toISOString(),clearedInvoiceXml:'<Invoice>native concurrency fixture</Invoice>'};await p.onPrepared({uuid:p.uuid,invoiceHash:r.invoiceHash,previousInvoiceHash:r.previousInvoiceHash,qrCode:r.qrCode,signedXml:r.clearedInvoiceXml});return r;};
 const {default:finance}=await import('./server/routes/finance.ts');const {default:procurement}=await import('./server/routes/procurement.ts');const {default:treasury}=await import('./server/routes/treasury.ts');
 const {AccountingAutomationService}=await import('./server/services/accounting-automation.service.ts');await AccountingAutomationService.ensureChartOfAccounts();
 const app=express();app.use(express.json());app.use(authenticateToken);app.use('/finance',finance);app.use('/procurement',procurement);app.use('/treasury',treasury);
 const server=app.listen(0,'127.0.0.1',()=>console.log('FIXTURE_URL=http://127.0.0.1:'+server.address().port));process.on('SIGTERM',()=>server.close(()=>process.exit(0)));`;
 // Initialize chart once before the second process starts; the workflows themselves then race.
 for(let i=0;i<2;i++){
  const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',script],{cwd:process.cwd(),env:{...process.env,DATABASE_URL:pg.databaseUrl,JWT_SECRET:secret},stdio:['ignore','pipe','pipe']});processes.push(child);
  urls.push(await new Promise<string>((resolve,reject)=>{let logs='';const timeout=setTimeout(()=>reject(new Error('Fiscal API startup timeout: '+logs)),20000);child.stdout!.on('data',chunk=>{logs+=chunk.toString();const match=logs.match(/FIXTURE_URL=(http:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(timeout);resolve(match[1]);}});child.stderr!.on('data',chunk=>logs+=chunk.toString());child.once('exit',code=>{clearTimeout(timeout);reject(new Error('Fiscal API exited '+code+': '+logs));});}));
 }
},60000);
afterAll(async()=>{
 for(const child of processes)if(child.exitCode===null){const closed=new Promise<void>(resolve=>child.once('exit',()=>resolve()));child.kill('SIGTERM');await Promise.race([closed,new Promise<void>(resolve=>setTimeout(()=>{child.kill('SIGKILL');resolve();},3000))]);}
 if(db)await db.$disconnect();if(pg)await pg.close();
});
async function request(index:number,route:string,body:any={}){const response=await fetch(urls[index]+route,{method:'POST',headers:{Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,data:await response.json() as any};}
it(`${process.env.NATIVE_TEST_POSTGRES_URL?'Native':'Embedded (not native)'} PostgreSQL serializes different fiscal documents across two OS processes`,async()=>{
 const client=await db.client.create({data:{code:'WF-PG-CLI',name:'Fiscal fixture'}});
 const invoices=await Promise.all([1,2].map(i=>db.financeInvoice.create({data:{code:'WF-PG-INV-'+i,clientId:client.id,amount:100,vatAmount:15,grossAmount:115}})));
 const results=await Promise.all(invoices.map((invoice:any,i:number)=>request(i,'/finance/invoices/'+invoice.id+'/issue')));expect(results.map(r=>r.status),JSON.stringify(results)).toEqual([200,200]);
 const documents=await db.fiscalDocument.findMany({where:{invoiceId:{in:invoices.map((invoice:any)=>invoice.id)}},orderBy:{counter:'asc'}});
 expect(documents).toHaveLength(2);expect(documents[1].counter).toBe(documents[0].counter+1);expect(documents[1].previousHash).toBe(documents[0].invoiceHash);expect(documents.every((document:any)=>document.state==='ACCEPTED')).toBe(true);
 for(const invoice of invoices)expect(await db.journalEntry.count({where:{referenceType:'INVOICE',referenceId:invoice.id}})).toBe(1);
});
it('PostgreSQL receipts replay one identity and roll stock back on journal failure',async()=>{
 const warehouse=await db.warehouse.create({data:{code:'WF-PG-WH',name:'Receipt fixture warehouse',isDefault:true}});
 const material=await db.material.create({data:{code:'WF-PG-MAT',name:'Exact SKU',unit:'PCS',quantity:0,unitCost:10}});
 const po=await db.purchaseOrder.create({data:{code:'WF-PG-PO',supplierName:'Fixture',totalAmount:20,status:'APPROVED',items:{create:{description:'Receipt line',materialId:material.id,quantity:2,unitPrice:10}}},include:{items:true}});
 const body={code:'WF-PG-GRN',warehouseId:warehouse.id,items:[{itemId:po.items[0].id,receivedQuantity:1}]};
 const results=await Promise.all([0,1].map(i=>request(i,'/procurement/pos/'+po.id+'/grn',body)));expect(results.map(r=>r.status),JSON.stringify(results)).toEqual([201,201]);expect(results[0].data.id).toBe(results[1].data.id);
 expect((await db.material.findUniqueOrThrow({where:{id:material.id}})).quantity).toBe(1);
 await db.$executeRawUnsafe(`CREATE FUNCTION wf_grn_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."referenceType"='GRN' THEN RAISE EXCEPTION 'Injected receipt posting failure'; END IF; RETURN NEW; END $$`);
 await db.$executeRawUnsafe('CREATE TRIGGER wf_grn_failure BEFORE INSERT ON "JournalEntry" FOR EACH ROW EXECUTE FUNCTION wf_grn_failure()');
 try{const failed=await request(0,'/procurement/pos/'+po.id+'/grn',{...body,code:'WF-PG-FAIL'});expect(failed.status).toBe(500);expect((await db.material.findUniqueOrThrow({where:{id:material.id}})).quantity).toBe(1);expect(await db.grn.count({where:{poId:po.id}})).toBe(1);expect((await db.poItem.findUniqueOrThrow({where:{id:po.items[0].id}})).receivedQuantity).toBe(1);}
 finally{await db.$executeRawUnsafe('DROP TRIGGER wf_grn_failure ON "JournalEntry"');await db.$executeRawUnsafe('DROP FUNCTION wf_grn_failure()');}
});

it(`${process.env.NATIVE_TEST_POSTGRES_URL?'Native':'Embedded (not native)'} PostgreSQL prevents concurrent retention over-release across two OS processes`,async()=>{
 const client=await db.client.create({data:{code:'RECON-PG-C',name:'Retention fixture'}});
 const contract=await db.contract.create({data:{code:'RECON-PG-CON',title:'Retention fixture',clientId:client.id,value:10000,status:'ACTIVE'}});
 const blocked=await request(0,'/treasury/contract-billing',{contractId:contract.id,entryType:'IPC_PROGRESS',amount:1000,retentionPct:10});expect(blocked.status).toBe(409);expect(blocked.data.code).toBe('USE_PROJECT_CLAIMS');
 const legacyReason='Projectless contract concurrent retention serialization test';
 const held=await request(0,'/treasury/contract-billing',{contractId:contract.id,entryType:'IPC_PROGRESS',amount:1000,retentionPct:10,legacyReason});expect(held.status,JSON.stringify(held)).toBe(201);
 const releases=await Promise.all([0,1].map(i=>request(i,'/treasury/contract-billing',{contractId:contract.id,entryType:'RETENTION_RELEASE',amount:75,legacyReason})));
 expect(releases.map(r=>r.status).sort(),JSON.stringify(releases)).toEqual([201,400]);
 expect(releases.find(r=>r.status===400)?.data.code).toBe('RETENTION_RELEASE_EXCEEDS_HELD');
 const total=await db.contractBillingLedger.aggregate({where:{contractId:contract.id,entryType:'RETENTION_RELEASE'},_sum:{amount:true}});expect(total._sum.amount).toBe(75);
});

it("binds concurrent receipt retries to one bank, date and ledger across processes",async()=>{
  const client=await db.client.create({data:{code:"PG-REC-C",name:"Receipt fixture"}});
  const inv=await db.financeInvoice.create({data:{code:"PG-REC-INV",createdAt:new Date("2026-01-01"),clientId:client.id,amount:1000,grossAmount:1150,vatAmount:150,isIssued:true,status:"UNPAID"}});
  const ledger=await db.account.create({data:{code:"PG-REC-GL",name:"Bank",nameAr:"بنك",type:"ASSET",category:"CURRENT_ASSETS"}});
  const bank=await db.bankAccount.create({data:{code:"PG-REC-B",bankName:"Fixture",accountName:"Bank",accountNumber:"123",glAccountId:ledger.id}});
  const payload={amount:100,paymentDate:"2026-06-01",bankAccountId:bank.id,idempotencyKey:"one-receipt"};
  const path="/finance/invoices/"+inv.id+"/payments";
  const results=await Promise.all([request(0,path,payload),request(1,path,payload)]);
  expect(results.map(r=>r.status),JSON.stringify(results)).toEqual([200,200]);
  expect(results.filter(r=>r.data.idempotentReplay)).toHaveLength(1);
  expect((await request(1,path,{...payload,paymentDate:"2026-06-02"})).status).toBe(409);
  expect(await db.payment.count({where:{invoiceId:inv.id}})).toBe(1);
  expect((await db.account.findUniqueOrThrow({where:{id:ledger.id}})).balance).toBe(100);
  expect((await db.bankAccount.findUniqueOrThrow({where:{id:bank.id}})).currentBalance).toBe(100);
});

it('runs the historical exception report on the migrated PostgreSQL schema',async()=>{
 const {readFileSync}=await import('node:fs');
 const report=readFileSync('scripts/review-finance-attendance.sql','utf8');
 const rows=await db.$queryRawUnsafe(report);
 expect(Array.isArray(rows)).toBe(true);
});
