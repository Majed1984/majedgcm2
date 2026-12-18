import { beforeAll, afterAll, it, expect, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET='isolated-mfa-security-fixture-secret';
  process.env.MFA_ENCRYPTION_KEY='a'.repeat(64);
  const {createIsolatedTestDatabase}=await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('mfa-security');
});
import express from 'express';
import bcrypt from 'bcryptjs';
import type {Server} from 'node:http';
import {prisma,authenticateToken} from './utils';
import auth from './routes/auth';
import {totp,base32} from './services/mfa';
let server:Server, url:string;
const password='MfaFixturePassword#2026';
async function call(path:string,body?:any,token?:string) { return fetch(url+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body?JSON.stringify(body):undefined}); }
beforeAll(async()=>{
  for(const [email,role] of [['mfa@fixture.invalid','Admin'],['required@fixture.invalid','System Admin']]) await prisma.user.create({data:{email,role,name:email,passwordHash:await bcrypt.hash(password,10),isActive:true}});
  const app=express();app.use(express.json());app.use('/auth',auth);app.get('/private',authenticateToken,(_req,res)=>res.json({ok:true}));
  server=await new Promise<Server>(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});url=`http://127.0.0.1:${(server.address() as any).port}`;
},60000);
afterAll(async()=>{delete process.env.MFA_REQUIRED_ROLES;await new Promise<void>(r=>server.close(()=>r()));await prisma.$disconnect();fixture.cleanup();});
it('matches the RFC 6238 SHA-1 vector at 59 seconds (six-digit rendering)',()=>{expect(totp(base32(Buffer.from('12345678901234567890')),1n)).toBe('287082');});
it('enrolls, revokes old sessions, enforces a single-use factor and consumes recovery codes durably',async()=>{
  const first:any=await (await call('/auth/login',{email:'mfa@fixture.invalid',password})).json(); expect(first.token).toBeTruthy();
  const setup:any=await (await call('/auth/mfa/enroll',{password},first.token)).json();expect(setup.secret).toMatch(/^[A-Z2-7]+$/);
  const pending=await prisma.mfaCredential.findFirstOrThrow();expect(pending.encryptedSecret).not.toContain(setup.secret);
  const counter=BigInt(Math.floor(Date.now()/30000));
  const enabled:any=await (await call('/auth/mfa/confirm',{code:totp(setup.secret,counter-1n)},first.token)).json(); expect(enabled.recoveryCodes).toHaveLength(10);
  expect((await call('/private',undefined,first.token)).status).toBe(401);
  expect((await call('/private',undefined,enabled.token)).status).toBe(200);
  const step:any=await (await call('/auth/login',{email:'mfa@fixture.invalid',password})).json();expect(step.mfaRequired).toBe(true);expect(step.token).toBeUndefined();
  expect((await call('/private',undefined,step.mfaToken)).status).toBe(401);
  expect((await call('/auth/me',undefined,step.mfaToken)).status).toBe(401);
  expect((await call('/auth/mfa/verify',{code:'not-a-valid-factor'},step.mfaToken)).status).toBe(401);
  const verified=await call('/auth/mfa/verify',{code:totp(setup.secret,counter)},step.mfaToken);expect(verified.status).toBe(200);
  expect((await call('/auth/mfa/verify',{code:totp(setup.secret,counter)},step.mfaToken)).status).toBe(401);
  const next:any=await (await call('/auth/login',{email:'mfa@fixture.invalid',password})).json();
  expect((await call('/auth/mfa/verify',{code:totp(setup.secret,counter)},next.mfaToken)).status).toBe(401);
  const recovered:any=await (await call('/auth/mfa/verify',{code:enabled.recoveryCodes[0]},next.mfaToken)).json();expect(recovered.token).toBeTruthy();
  const status:any=await (await call('/auth/mfa/status',undefined,recovered.token)).json();expect(status.recoveryCodesRemaining).toBe(9);expect(status.encryptedSecret).toBeUndefined();
  const disabled=await call('/auth/mfa/disable',{password,code:enabled.recoveryCodes[1]},recovered.token);expect(disabled.status).toBe(200);
  expect((await call('/private',undefined,recovered.token)).status).toBe(401);
  expect((await prisma.auditLog.findMany({where:{action:{in:['MFA_ENABLED','MFA_VERIFIED','MFA_DISABLED']}}})).map(x=>x.details).join('')).not.toContain(setup.secret);
});
it('requires guided enrollment for a required role and never treats its token as a session',async()=>{
  process.env.MFA_REQUIRED_ROLES='System Admin';
  try {
    const step:any=await (await call('/auth/login',{email:'required@fixture.invalid',password})).json();expect(step.enrollmentRequired).toBe(true);
    expect((await call('/private',undefined,step.mfaToken)).status).toBe(401);
    const setup:any=await (await call('/auth/mfa/enroll',{},step.mfaToken)).json();
    const ready=await call('/auth/mfa/confirm',{code:totp(setup.secret)},step.mfaToken);expect(ready.status).toBe(200);const data:any=await ready.json();
    expect((await call('/private',undefined,data.token)).status).toBe(200);
    expect((await call('/auth/mfa/disable',{password,code:data.recoveryCodes[0]},data.token)).status).toBe(409);
    expect((await call('/auth/logout',{},data.token)).status).toBe(204);
    expect((await call('/private',undefined,data.token)).status).toBe(401);
  } finally {delete process.env.MFA_REQUIRED_ROLES;}
});
