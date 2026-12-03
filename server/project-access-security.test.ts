import {beforeAll,afterAll,it,expect,vi} from 'vitest';
const fixture=await vi.hoisted(async()=>{process.env.JWT_SECRET='project-scope-security-fixture-secret';const {createIsolatedTestDatabase}=await import('./lib/test-isolated-database');return createIsolatedTestDatabase('project-access-security');});
import express from 'express';import jwt from 'jsonwebtoken';import type {Server} from 'node:http';
import {prisma,authenticateToken,JWT_SECRET} from './utils';import projects from './routes/projects';import documents from './routes/documents';
let server:Server,url:string;const users:Record<string,any>={};let own:any,other:any,document:any,client:any;
async function call(role:string,path:string,method='GET',body?:any){const user=users[role];return fetch(url+path,{method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${jwt.sign({id:user.id,email:user.email,role},JWT_SECRET)}`},body:body?JSON.stringify(body):undefined});}
beforeAll(async()=>{
 for(const role of ['Admin','Project Manager','Supervisor']) users[role]=await prisma.user.create({data:{email:role.replace(/\W/g,'')+'@scope.invalid',name:role,role,passwordHash:'fixture',isActive:true}});
 client=await prisma.client.create({data:{code:'ACCESS-C',name:'Shared client'}});
 own=await prisma.project.create({data:{code:'ACCESS-OWN',title:'Assigned project',clientId:client.id}});other=await prisma.project.create({data:{code:'ACCESS-OTHER',title:'Other project secret',clientId:client.id}});
 for(const role of ['Project Manager','Supervisor']) await prisma.projectMembership.create({data:{userId:users[role].id,projectId:own.id,assignedBy:users.Admin.id}});
 document=await prisma.document.create({data:{code:'ACCESS-DOC',name:'Unassigned project document',entityType:'Project',entityId:other.id,projectId:other.id}});
 const app=express();app.use(express.json());app.use(authenticateToken);app.use('/projects',projects);app.use('/documents',documents);
 app.get('/nested',async(_req,res)=>res.json(await prisma.client.findUnique({where:{id:client.id},include:{Project:true}})));
 server=await new Promise<Server>(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});url=`http://127.0.0.1:${(server.address() as any).port}`;
},60000);
afterAll(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await prisma.$disconnect();fixture.cleanup();});
it('limits lists, direct requests and nested relations to assigned projects',async()=>{
 for(const role of ['Project Manager','Supervisor']){
  const list:any=await(await call(role,'/projects')).json();expect(list.items.map((p:any)=>p.id)).toEqual([own.id]);expect(list.total).toBe(1);
  expect((await call(role,`/projects/${other.id}`)).status).toBe(404);
  const nested:any=await(await call(role,'/nested')).json();expect(nested.Project.map((p:any)=>p.id)).toEqual([own.id]);
  expect((await call(role,`/documents/${document.id}/download`)).status).not.toBe(200);
 }
 expect((await call('Admin',`/projects/${other.id}`)).status).toBe(200);
});
it('prevents unassigned writes and membership self-grants',async()=>{
 const before=await prisma.project.findUniqueOrThrow({where:{id:other.id}});
 expect((await call('Project Manager',`/projects/${other.id}`,'PUT',{title:'Forged'})).status).not.toBe(200);
 expect((await prisma.project.findUniqueOrThrow({where:{id:other.id}})).title).toBe(before.title);
 expect((await call('Project Manager',`/projects/${other.id}/access/${users['Project Manager'].id}`,'PUT',{note:'self grant'})).status).toBe(403);
});
it('grants and revokes access immediately through audited administration',async()=>{
 const path=`/projects/${other.id}/access/${users['Project Manager'].id}`;
 expect((await call('Admin',path,'PUT',{note:'Approved project responsibility'})).status).toBe(200);
 expect((await call('Project Manager',`/projects/${other.id}`)).status).toBe(200);
 expect((await call('Admin',path,'DELETE',{note:'Responsibility ended'})).status).toBe(200);
 expect((await call('Project Manager',`/projects/${other.id}`)).status).toBe(404);
 expect(await prisma.auditLog.count({where:{entityId:other.id,action:{in:['GRANT_PROJECT_ACCESS','REVOKE_PROJECT_ACCESS']}}})).toBe(2);
});
it('creates an explicitly owned first project from an unused contract without granting access to existing unassigned work',async()=>{
 const c=await prisma.contract.create({data:{code:'FIRST-HANDOFF',title:'New approved execution handoff',clientId:client.id,value:10000,status:'ACTIVE'}});
 const r=await call('Project Manager','/projects','POST',{title:'First assigned execution',clientId:client.id,contractId:c.id,status:'ACTIVE'});expect(r.status).toBe(201);const p:any=await r.json();expect(await prisma.projectMembership.count({where:{projectId:p.id,userId:users['Project Manager'].id}})).toBe(1);expect((await call('Supervisor',`/projects/${p.id}`)).status).toBe(404);
 const blocked=await prisma.contract.create({data:{code:'OTHER-EXECUTION',title:'Other execution contract',clientId:client.id,value:10000,status:'ACTIVE'}});await prisma.project.update({where:{id:other.id},data:{contractId:blocked.id}});
 expect((await call('Project Manager','/projects','POST',{title:'Unassigned contract reuse',clientId:client.id,contractId:blocked.id,status:'ACTIVE'})).status).toBe(404);expect(await prisma.project.count({where:{title:'Unassigned contract reuse'}})).toBe(0);
});
