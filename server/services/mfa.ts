import { isEphemeralPreviewMode } from '../init-env';
import {validateProductionSecret} from '../lib/production-secrets';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { prisma } from '../db';
import { PERMISSIONS } from '../../src/lib/erp-engines';
const fail = (message: string, httpStatus = 401) => Object.assign(new Error(message), { httpStatus });
import {totp, base32} from './totp';
export {totp, base32};
const equal = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function key() {
  const configured = process.env.MFA_ENCRYPTION_KEY || '';
  if (/^[a-fA-F0-9]{64}$/.test(configured) && !validateProductionSecret('MFA_ENCRYPTION_KEY',configured) && configured!==process.env.JWT_SECRET) return Buffer.from(configured, 'hex');
  if (process.env.NODE_ENV === 'production') throw fail('MFA encryption is not configured. Contact the system operator.', 503);
  return crypto.createHash('sha256').update('development-mfa-key:' + process.env.JWT_SECRET).digest();
}
function encrypt(secret: string) { const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key(), iv); return Buffer.concat([iv, cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64'); }
function decrypt(encrypted: string) { const bytes = Buffer.from(encrypted, 'base64'), decipher = crypto.createDecipheriv('aes-256-gcm', key(), bytes.subarray(0,12)); decipher.setAuthTag(bytes.subarray(-16)); return Buffer.concat([decipher.update(bytes.subarray(12,-16)), decipher.final()]).toString('utf8'); }
export function computeDefaultMfaRequiredRoles(): string[] {
  const privileged = new Set<string>(['Admin', 'System Admin', 'Finance Manager', 'MD / Executive Director', 'HR / Payroll']);
  const privilegedActions = new Set(['create', 'edit', 'delete', 'approve', 'manage', 'export', 'statutory']);
  for (const [mod, actions] of Object.entries(PERMISSIONS as Record<string, Record<string, string[]>>)) {
    for (const [action, roles] of Object.entries(actions || {})) {
      if (action === 'approve' || ((mod === 'finance' || mod === 'payroll' || mod === 'admin') && privilegedActions.has(action))) {
        for (const r of roles || []) {
          privileged.add(r);
        }
      }
    }
  }
  return Array.from(privileged);
}

export function getMfaRequiredRoles(): string[] {
  if (process.env.MFA_REQUIRED_ROLES !== undefined) {
    return process.env.MFA_REQUIRED_ROLES
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
  }
  return computeDefaultMfaRequiredRoles();
}

export const mfaRequired = (role: string) => {
  if (process.env.NODE_ENV === 'production' && !isEphemeralPreviewMode() && computeDefaultMfaRequiredRoles().includes(role)) return true;
  if (process.env.MFA_REQUIRED_ROLES !== undefined) {
    return getMfaRequiredRoles().includes(role);
  }
  return process.env.NODE_ENV === 'production' && !isEphemeralPreviewMode() && computeDefaultMfaRequiredRoles().includes(role);
};
export function publicUser(user: any) { return { id: user.id, email: user.email, role: user.role, name: user.name }; }
export function session(user: any, version?: number, verified = false) {
  const token = jwt.sign({ ...publicUser(user), sessionVersion: user.sessionVersion ?? 0, ...(version === undefined ? {} : { mfaVersion: version }), amr: verified ? ['pwd','otp'] : ['pwd'] }, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '8h' });
  return { token, user: publicUser(user) };
}
export async function validateMfaSession(user: any, claims: any) {
  if ((claims.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) throw fail("Session revoked. Sign in again.");
  if (claims.purpose && claims.purpose !== 'download') throw fail('Complete authentication before accessing the application.');
  const credential = await prisma.mfaCredential.findUnique({ where: { userId: user.id }, select: { enabledAt: true, version: true } });
  if ((credential && credential.version > 0 && claims.mfaVersion !== credential.version) || ((credential?.enabledAt || mfaRequired(user.role)) && !(Array.isArray(claims.amr) && claims.amr.includes('otp')))) throw fail('MFA verification is required. Sign in again.');
}
export async function loginStep(user: any) {
  const credential = await prisma.mfaCredential.findUnique({ where: { userId: user.id } });
  if (!credential?.enabledAt && !mfaRequired(user.role)) return session(user, credential?.version);
  const id = crypto.randomUUID();
  await prisma.mfaChallenge.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86400000) } } });
  await prisma.mfaChallenge.create({ data: { id, userId: user.id, expiresAt: new Date(Date.now() + 300000) } });
  const purpose = credential?.enabledAt ? 'mfa_challenge' : 'mfa_enrollment';
  return { mfaRequired: true, enrollmentRequired: !credential?.enabledAt, mfaToken: jwt.sign({ id: user.id, sessionVersion:user.sessionVersion ?? 0, jti: id, purpose }, process.env.JWT_SECRET!, { algorithm: 'HS256', expiresIn: '5m' }) };
}
export async function mfaActor(token: string, allowSession = true) {
  let claims: any; try { claims = jwt.verify(token, process.env.JWT_SECRET!, { algorithms: ['HS256'] }); } catch { throw fail('Authentication step expired. Sign in again.'); }
  const user = await prisma.user.findUnique({ where: { id: String(claims.id) } });
  if (!user?.isActive || (claims.sessionVersion ?? 0) !== user.sessionVersion) throw fail('Account is unavailable.');
  if (!claims.purpose && allowSession) { await validateMfaSession(user, claims); return { user, claims }; }
  if (!['mfa_enrollment','mfa_challenge'].includes(claims.purpose)) throw fail('Invalid authentication step.');
  const challenge = await prisma.mfaChallenge.findFirst({ where: { id: String(claims.jti), userId: user.id, usedAt: null, attempts: { lt: 5 }, expiresAt: { gt: new Date() } } });
  if (!challenge) throw fail('Authentication step expired or exhausted. Sign in again.');
  return { user, claims };
}
export async function verifyPassword(user: any, password: unknown) { if (typeof password !== 'string' || password.length > 200 || !await bcrypt.compare(password, user.passwordHash)) throw fail('Current password is incorrect.'); }
const recoveryHash = (userId: string, code: string) => crypto.createHash('sha256').update(userId + ':' + code.toUpperCase().replace(/[\s-]/g, '')).digest('hex');
function recoveryCodes(userId: string) { const codes = Array.from({ length: 10 }, () => crypto.randomBytes(10).toString('hex').toUpperCase().match(/.{4}/g)!.join('-')); return { codes, hashes: codes.map(c => recoveryHash(userId,c)) }; }
function factor(credential: any, code: string): any {
  if (/^\d{6}$/.test(code)) {
    const counter = BigInt(Math.floor(Date.now() / 30000));
    for (const c of [counter, counter - 1n, counter + 1n]) if (c >= 0n && c > credential.lastCounter && equal(totp(decrypt(credential.encryptedSecret), c), code)) return { lastCounter: c };
  } else {
    const hashes: string[] = JSON.parse(credential.recoveryHashes), hash = recoveryHash(credential.userId,code), index = hashes.findIndex(h => equal(h,hash));
    if (index >= 0) return { recoveryHashes: JSON.stringify(hashes.filter((_h,i) => i !== index)) };
  }
  return null;
}
async function audit(tx: any, action: string, id: string) { await tx.auditLog.create({ data: { code: 'AUD-MFA-' + crypto.randomUUID(), actorId: id, action, entity: 'User', entityId: id, details: JSON.stringify({ action, userId: id, secretsExcluded: true }) } }); }
export async function startEnrollment(user: any, claims: any, password?: unknown) {
  if (claims.purpose === 'mfa_challenge') throw fail('Verify the existing authenticator first.');
  if (!claims.purpose) await verifyPassword(user,password);
  const existing = await prisma.mfaCredential.findUnique({ where: { userId: user.id } });
  if (existing?.enabledAt) throw fail('MFA is already enabled.',409);
  const secret = base32(crypto.randomBytes(20)), encryptedSecret = encrypt(secret);
  if (existing) {
    const updated = await prisma.mfaCredential.updateMany({ where: { userId: user.id, enabledAt: null, version: existing.version }, data: { encryptedSecret, enrollmentExpiresAt: new Date(Date.now()+900000), lastCounter: -1n } });
    if (!updated.count) throw fail('Authenticator changed concurrently. Sign in again.',409);
  } else {
    try { await prisma.mfaCredential.create({ data: { userId: user.id, encryptedSecret, enrollmentExpiresAt: new Date(Date.now()+900000) } }); }
    catch (e: any) { if (e.code === 'P2002') throw fail('Enrollment started concurrently. Refresh and retry.',409); throw e; }
  }
  return { secret, otpauthUri: `otpauth://totp/${encodeURIComponent('GCM ERP:' + user.email)}?secret=${secret}&issuer=GCM%20ERP&algorithm=SHA1&digits=6&period=30` };
}
async function allowVerificationAttempt(tx: any,user: any,challengeId?: string) {
  // Serialize attempts per account across processes and newly issued challenges.
  const locked=await tx.user.updateMany({where:{id:user.id,isActive:true},data:{isActive:true}});
  if(!locked.count) return false;
  const attempts=await tx.mfaChallenge.aggregate({where:{userId:user.id,expiresAt:{gt:new Date(Date.now()-600000)}},_sum:{attempts:true}});
  if((attempts._sum.attempts || 0)>=20) return false;
  if(!challengeId) await tx.mfaChallenge.create({data:{id:crypto.randomUUID(),userId:user.id,expiresAt:new Date(Date.now()+300000),attempts:1,usedAt:new Date()}});
  return true;
}
export async function completeFactor(user: any, claims: any, code: unknown, enrollment = false) {
  if (typeof code !== 'string' || code.length > 80 || !code.trim()) throw fail('Enter an authenticator or recovery code.');
  const result: any = await prisma.$transaction(async tx => {
    if (!await allowVerificationAttempt(tx,user,claims.jti)) return null;
    if (claims.jti) {
      const claimed = await tx.mfaChallenge.updateMany({ where: { id: claims.jti, userId: user.id, usedAt: null, attempts: { lt: 5 }, expiresAt: { gt: new Date() } }, data: { attempts: { increment: 1 } } });
      if (!claimed.count) return null;
    }
    const credential = await tx.mfaCredential.findUnique({ where: { userId: user.id } });
    if (!credential || (enrollment ? credential.enabledAt || !credential.enrollmentExpiresAt || credential.enrollmentExpiresAt < new Date() : !credential.enabledAt)) return null;
    const verified = factor(credential,code.trim()); if (!verified || (enrollment && !/^\d{6}$/.test(code))) return null;
    const recovery = enrollment ? recoveryCodes(user.id) : null;
    const updated = await tx.mfaCredential.updateMany({ where: { userId: user.id, version: credential.version, lastCounter: credential.lastCounter, recoveryHashes: credential.recoveryHashes, encryptedSecret: credential.encryptedSecret }, data: { ...verified, ...(enrollment ? { enabledAt: new Date(), enrollmentExpiresAt: null, version: { increment: 1 }, recoveryHashes: JSON.stringify(recovery!.hashes) } : {}) } });
    if (!updated.count) return null;
    if (claims.jti) await tx.mfaChallenge.update({ where: { id: claims.jti }, data: { usedAt: new Date() } });
    await audit(tx, enrollment ? 'MFA_ENABLED' : 'MFA_VERIFIED', user.id);
    return { version: credential.version + (enrollment ? 1 : 0), codes: recovery?.codes };
  });
  if (!result) throw fail('Code is invalid, expired or already used. Try a fresh code or sign in again.');
  return { ...session(user,result.version,true), ...(result.codes ? { recoveryCodes: result.codes } : {}) };
}
export async function disableMfa(user: any, code: unknown, password: unknown) {
  if (mfaRequired(user.role)) throw fail('MFA is required for your role and cannot be disabled.',409);
  await verifyPassword(user,password);
  const result = await prisma.$transaction(async tx => {
    if (!await allowVerificationAttempt(tx,user)) return null;
    const credential = await tx.mfaCredential.findUnique({ where: { userId: user.id } });
    const verified = credential?.enabledAt && typeof code === 'string' ? factor(credential,code.trim()) : null;
    if (!verified) return null;
    const update = await tx.mfaCredential.updateMany({ where: { userId: user.id, version: credential!.version, lastCounter: credential!.lastCounter, recoveryHashes: credential!.recoveryHashes }, data: { enabledAt: null, encryptedSecret: '', recoveryHashes: '[]', version: { increment: 1 }, lastCounter: -1n } });
    if (!update.count) throw fail('Authenticator changed concurrently. Sign in again.');
    await audit(tx,'MFA_DISABLED',user.id); return credential!.version+1;
  }); if(result===null) throw fail('Enter a fresh code, or retry after the account verification window resets.'); return session(user,result);
}
