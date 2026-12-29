import { sendRouteError } from "../lib/http-runtime";
import express from 'express';
import rateLimit from 'express-rate-limit';
import { rateLimitClientKey } from '../lib/trust-proxy';
import { prisma } from '../db';
import { mfaActor, mfaRequired, startEnrollment, completeFactor, disableMfa } from '../services/mfa';
import { cookieCsrf, parseCookieHeader, setAuthCookies } from '../utils';
export const mfaRouter = express.Router();
mfaRouter.use(cookieCsrf);
mfaRouter.use((_req,res,next) => { res.setHeader('Cache-Control','no-store'); next(); });
mfaRouter.use(rateLimit({ windowMs: 15*60*1000, limit: 20, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, keyGenerator: rateLimitClientKey }));
const token = (req: express.Request) => req.get('Authorization')?.replace(/^Bearer /,'') || parseCookieHeader(req.headers.cookie)['gcm_session'] || '';
function endpoint(handler: (req: express.Request, actor: any) => Promise<any>, allowSession = true): express.RequestHandler {
  return async (req,res) => {
    try {
      const actor = await mfaActor(token(req),allowSession);
      const out = await handler(req,actor);
      if (out && typeof out === 'object' && typeof out.token === 'string') {
        const csrfToken = setAuthCookies(req, res, out.token);
        return res.json({ ...out, csrfToken });
      }
      res.json(out);
    } catch (e: any) { sendRouteError(res, req, e, e?.httpStatus, 'Authenticator service unavailable.', () => ({ error: e.httpStatus ? e.message : 'Authenticator service unavailable.', code: 'MFA_ACTION_FAILED' })); }
  };
}
mfaRouter.get('/status',endpoint(async (_req,{user,claims}) => {
  if (claims.purpose) throw Object.assign(new Error('Complete authentication first.'),{httpStatus:401});
  const c = await prisma.mfaCredential.findUnique({ where: { userId:user.id } });
  return { enabled: !!c?.enabledAt, required: mfaRequired(user.role), recoveryCodesRemaining: c?.enabledAt ? JSON.parse(c.recoveryHashes).length : 0 };
}));
mfaRouter.post('/enroll',endpoint((req,{user,claims}) => startEnrollment(user,claims,req.body.password)));
mfaRouter.post('/confirm',endpoint((req,{user,claims}) => completeFactor(user,claims,req.body.code,true)));
mfaRouter.post('/verify',endpoint((req,{user,claims}) => completeFactor(user,claims,req.body.code),false));
mfaRouter.post('/disable',endpoint((req,{user,claims}) => {
  if (claims.purpose) throw Object.assign(new Error('Complete authentication first.'),{httpStatus:401});
  return disableMfa(user,req.body.code,req.body.password);
}));
