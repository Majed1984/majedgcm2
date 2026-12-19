/** Read workload against an app wired only to a freshly created disposable database. No external URL is accepted. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {createRequire} from 'node:module';
import type {Server} from 'node:http';
import type {PrismaClient as ClientType} from '@prisma/client';
const args=process.argv.slice(2);
function option(name:string,fallback:string){const i=args.indexOf(name);return i<0?fallback:args[i+1];}
function integer(name:string,fallback:number,min:number,max:number){const raw=option(name,String(fallback)),n=Number(raw);if(!Number.isInteger(n)||n<min||n>max)throw new Error(`${name} must be ${min}–${max}.`);return n;}
function percentile(values:number[],p:number){return values.length?Math.round([...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]*100)/100:0;}
async function main(){
 const projects=integer('--projects',300,20,1000),employees=integer('--employees',2000,101,20000),costs=integer('--costs',6000,100,50000),requests=integer('--requests',400,40,10000);
 const levels=option('--concurrency','1,8,16').split(',').map(Number);
 if(!levels.length||levels.length>5||levels.some(n=>!Number.isInteger(n)||n<1||n>64))throw new Error('Use 1–5 concurrency levels, each 1–64.');
 const seconds=integer('--duration-seconds',0,0,60);
 const native=args.includes('--native-postgres');
 const budget=option('--max-p95-ms','')?integer('--max-p95-ms',5000,1,60000):null;
 const report=path.resolve(option('--output','verification-artifacts/enterprise-load.json'));
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gcm-enterprise-load-'));let url='file:'+path.join(directory,'fixture.db');
 let db:ClientType|undefined,appDb:ClientType|undefined,server:Server|undefined,admin:any,nativeName:string|undefined;
 const secret=crypto.randomBytes(32).toString('hex');
 // Set before importing application modules. Inherited dev/prod configuration cannot select the DB.
 Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:url,JWT_SECRET:secret,AUTO_SEED:'false',GCM_ALLOW_EPHEMERAL_PREVIEW:'false'});
 delete process.env.MFA_REQUIRED_ROLES;
 try{
  if(native){
   const source=new URL(process.env.NATIVE_TEST_POSTGRES_URL||'');
   if(!['postgres:','postgresql:'].includes(source.protocol)||!['localhost','127.0.0.1','[::1]'].includes(source.hostname)||!/^\/gcm_native_concurrency_[a-zA-Z0-9_]+$/.test(source.pathname))throw new Error('Native load testing requires the disposable loopback CI source database.');
   const require=createRequire(import.meta.url),{PrismaClient}=require(path.resolve('server/generated/prisma-postgres'));
   admin=new PrismaClient({datasources:{db:{url:source.toString()}}});const name='gcm_load_'+crypto.randomBytes(8).toString('hex');await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);nativeName=name;
   source.pathname='/'+nativeName;url=source.toString();process.env.DATABASE_URL=url;
   const {runPrismaMigrateDeploy}=await import('../server/lib/pglite-tcp-server');await runPrismaMigrateDeploy(url);
   db=new PrismaClient({datasources:{db:{url}}});
  }else{
   const schema=fs.readFileSync('prisma/schema.prisma','utf8');if(!/provider\s*=\s*"sqlite"/.test(schema))throw new Error('Load fixture requires the canonical development schema.');
   const schemaFile=path.join(directory,'schema.prisma');fs.writeFileSync(schemaFile,schema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, 'url = env("DATABASE_URL")'));
   execFileSync(path.resolve('node_modules/.bin/prisma'),['db','push','--skip-generate','--schema',schemaFile],{env:process.env,stdio:'pipe',timeout:120000});
   const {PrismaClient}=await import('@prisma/client');db=new PrismaClient({datasources:{db:{url}}});await db.$queryRawUnsafe('PRAGMA journal_mode=WAL');
  }
  const users:Record<string,any>={};for(const role of ['Admin','Project Manager','HR / Payroll'])users[role]=await db.user.create({data:{role,email:role.replace(/\W/g,'')+'@load.invalid',name:'Synthetic load '+role,passwordHash:'no-login-fixture',isActive:true}});
  for(let start=0;start<projects;start+=100)await db.project.createMany({data:Array.from({length:Math.min(100,projects-start)},(_,i)=>({id:'load-project-'+String(start+i).padStart(5,'0'),code:'LOAD-PROJECT-'+String(start+i).padStart(5,'0'),title:'Synthetic load project',status:'ACTIVE',estimatedCost:60000,contractValue:100000,actualCost:(Math.floor(costs/projects)+(start+i<costs%projects?1:0))*50}))});
  const assigned=new Set(Array.from({length:Math.ceil(projects/2)},(_,i)=>'load-project-'+String(i*2).padStart(5,'0')));
  for(const projectId of assigned)await db.projectMembership.create({data:{projectId,userId:users['Project Manager'].id,assignedBy:users.Admin.id}});
  for(let start=0;start<employees;start+=100)await db.worker.createMany({data:Array.from({length:Math.min(100,employees-start)},(_,i)=>({code:'LOAD-EMP-'+String(start+i).padStart(6,'0'),first_name:'Synthetic',last_name:'Employee '+(start+i),full_name:'Synthetic Employee '+(start+i),personnelDomain:'COMPANY_EMPLOYEE',employmentType:'EMPLOYEE',base_salary:6000,status:'ACTIVE'}))});
  for(let start=0;start<costs;start+=100)await db.projectCost.createMany({data:Array.from({length:Math.min(100,costs-start)},(_,i)=>({code:'LOAD-COST-'+String(start+i).padStart(7,'0'),projectId:'load-project-'+String((start+i)%projects).padStart(5,'0'),category:'Materials',description:'Synthetic received material',sourceModule:'MANUAL',actualCost:50,estimatedCost:0}))});
  const express=(await import('express')).default,jwt=(await import('jsonwebtoken')).default;
  const utils=await import('../server/utils');appDb=utils.prisma;
  const {createHttpRuntime}=await import('../server/lib/http-runtime');const runtime=createHttpRuntime({logging:false});
  const app=express();app.use(runtime.middleware);app.use('/api',utils.authenticateToken);
  app.use('/api/projects',(await import('../server/routes/projects')).default);app.use('/api/reports',(await import('../server/routes/reports')).default);app.use('/api/hr',(await import('../server/routes/hr-portal')).default);app.use('/api/payroll',(await import('../server/routes/payroll')).default);
  app.get('/api/metrics',runtime.metrics);
  server=await new Promise<Server>(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});const base=`http://127.0.0.1:${(server.address()as any).port}/api`;
  const tokens=Object.fromEntries(Object.entries(users).map(([role,u])=>[role,jwt.sign({id:u.id,email:u.email,name:u.name,role},secret,{algorithm:'HS256',expiresIn:'1h'})]));
  const lastCode='LOAD-EMP-'+String(employees-1).padStart(6,'0');
  const scenarios=[
   {name:'assigned-project-page',role:'Project Manager',path:'/projects?pageSize=50',status:200,valid:(b:any)=>b.total===assigned.size&&b.items.length<=50&&b.items.every((p:any)=>assigned.has(p.id))},
   {name:'employee-search-beyond-first-page',role:'HR / Payroll',path:'/payroll/company-monthly/employees?search='+lastCode,status:200,valid:(b:any)=>Array.isArray(b)&&b.length===1&&b[0].code===lastCode},
   {name:'filtered-project-report',role:'Admin',path:'/reports/projects?projectId=load-project-00000',status:200,valid:(b:any)=>b.summary?.totalProjects===1&&b.summary.totalContractValue===100000&&b.data.length===1},
   {name:'unassigned-project-denied',role:'Project Manager',path:'/projects/load-project-00001',status:404,valid:(b:any)=>typeof b.error==='string'&&!('title'in b)&&!('project'in b)&&!('id'in b)},
  ];
  async function call(s:typeof scenarios[number],sequence=0){const begin=performance.now();try{const r=await fetch(base+s.path+(s.name==='assigned-project-page'?'&page='+String(1+sequence%Math.ceil(assigned.size/50)):''),{headers:{Authorization:'Bearer '+tokens[s.role]},signal:AbortSignal.timeout(30000)});const body=await r.json();return{ms:performance.now()-begin,passed:r.status===s.status&&s.valid(body)};}catch{return{ms:performance.now()-begin,passed:false};}}
  for(const s of scenarios)for(let i=0;i<3;i++)if(!(await call(s)).passed)throw new Error('Load warmup failed its authorization/data invariant: '+s.name);
  const phases:any[]=[];
  for(const concurrency of levels){
   const samples:Record<string,number[]>=Object.fromEntries(scenarios.map(s=>[s.name,[]]));let index=0,errors=0,peakRss=process.memoryUsage().rss;
   const loop=monitorEventLoopDelay({resolution:20});loop.enable();const memory=setInterval(()=>{peakRss=Math.max(peakRss,process.memoryUsage().rss);},50),started=performance.now();
   try{await Promise.all(Array.from({length:concurrency},async()=>{while(true){const n=index++;if(n>=requests&&performance.now()-started>=seconds*1000)return;if(n>=100000)throw new Error('Load request safety limit reached before the requested duration.');const s=scenarios[n%scenarios.length],r=await call(s,n);samples[s.name].push(r.ms);if(!r.passed)errors++;}}));}finally{clearInterval(memory);loop.disable();}
   const elapsed=performance.now()-started,all=Object.values(samples).flat(),p95=percentile(all,.95),measured=all.length,scenarioProfiles=Object.entries(samples).map(([name,v])=>({name,requests:v.length,p95Ms:percentile(v,.95)}));
   phases.push({concurrency,requests:measured,errors,elapsedMs:Math.round(elapsed),requestsPerSecond:Math.round(measured*1000/elapsed*100)/100,p50Ms:percentile(all,.5),p95Ms:p95,p99Ms:percentile(all,.99),peakRssMiB:Math.round(peakRss/1048576),eventLoopP95Ms:Math.round(loop.percentile(95)/1e6*100)/100,scenarios:scenarioProfiles,budgetPassed:budget===null?null:p95<=budget&&scenarioProfiles.every(s=>s.p95Ms<=budget)});
  }
  const passed=phases.every(p=>p.errors===0&&p.budgetPassed!==false),result={passed,fixture:{projects,employees,costs,assignedProjects:assigned.size},provider:native?'disposable-native-postgresql':'disposable-sqlite',durationSecondsPerPhase:seconds,configuredP95BudgetMs:budget,productionAcceptance:false,phases};
  fs.mkdirSync(path.dirname(report),{recursive:true});fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(result));if(!passed)process.exitCode=1;
 }finally{if(server){server.closeAllConnections();await new Promise<void>(r=>server!.close(()=>r()));}await appDb?.$disconnect();await db?.$disconnect();if(admin){try{if(nativeName)await admin.$executeRawUnsafe(`DROP DATABASE "${nativeName}" WITH (FORCE)`);}finally{await admin.$disconnect();}}fs.rmSync(directory,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
