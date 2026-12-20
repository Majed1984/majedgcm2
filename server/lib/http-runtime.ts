import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response, RequestHandler, ErrorRequestHandler } from 'express';

const context = new AsyncLocalStorage<{ requestId: string }>();
export const requestContext = () => context.getStore();
export function authorizeOperationsMetrics(authenticate: RequestHandler): RequestHandler {
  return (req,res,next) => {
    const configured=process.env.METRICS_BEARER_TOKEN || '', supplied=req.get('Authorization')?.replace(/^Bearer /,'') || '';
    if (configured.length>=32 && Buffer.byteLength(configured)===Buffer.byteLength(supplied) && timingSafeEqual(Buffer.from(configured),Buffer.from(supplied))) return next();
    authenticate(req,res,() => {
      if (!['Admin','System Admin','MD / Executive Director'].includes((req as any).user?.role)) return res.status(403).json({error:'Operations access required.'});
      next();
    });
  };
}
export function previewParent(active:boolean, configured?:string) {
  if (!active || !configured) return undefined;
  const url = new URL(configured);
  if (url.protocol !== 'https:' || url.origin !== configured || url.hostname.includes('*'))
    throw new Error('PREVIEW_PARENT_ORIGIN must be one exact HTTPS origin.');
  return url.origin;
}
export function createHttpRuntime(options: { preview?:boolean; production?: boolean; logging?: boolean; write?: (line: string) => void } = {}) {
  const production = options.production ?? process.env.NODE_ENV === 'production';
  const parent = previewParent(options.preview === true,process.env.PREVIEW_PARENT_ORIGIN);
  const logging = options.logging ?? (production && process.env.HTTP_ACCESS_LOGS !== 'false');
  const write = options.write ?? (line => console.log(line));
  const buckets = [0.05, 0.1, 0.3, 1, 3, 10];
  let requests = 0, errors = 0, aborted = 0, inFlight = 0, duration = 0;
  const histogram = buckets.map(() => 0);
  const middleware: RequestHandler = (req, res, next) => {
    const supplied = req.get('X-Request-ID') || '';
    const requestId = /^[A-Za-z0-9_.-]{8,80}$/.test(supplied) ? supplied : randomUUID();
    res.setHeader('X-Request-ID', requestId);
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.toLowerCase().startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    if (production) {
      if (!parent) res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'" + (parent ? " " + parent : ""));
      if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    const start = performance.now(); inFlight++;
    let finished = false;
    const complete = (closed: boolean) => {
      if (finished) return; finished = true; inFlight--;
      const seconds = (performance.now() - start) / 1000;
      requests++; duration += seconds; if (closed) aborted++; else if (res.statusCode >= 500) errors++;
      buckets.forEach((bound, index) => { if (seconds <= bound) histogram[index]++; });
      // Never log URLs, query tokens, headers, bodies, user names or raw errors.
      if (logging) write(JSON.stringify({ event: 'http_request', requestId, method: req.method, status: closed ? 499 : res.statusCode, durationMs: Math.round(seconds * 1000), aborted: closed }));
    };
    res.once('finish', () => complete(false)); res.once('close', () => complete(!res.writableFinished));
    context.run({ requestId }, next);
  };
  const metrics: RequestHandler = async (_req, res) => {
    const lines = ['# TYPE erp_http_requests_total counter', `erp_http_requests_total ${requests}`, '# TYPE erp_http_server_errors_total counter', `erp_http_server_errors_total ${errors}`, '# TYPE erp_http_aborted_total counter', `erp_http_aborted_total ${aborted}`, '# TYPE erp_http_in_flight gauge', `erp_http_in_flight ${inFlight}`, '# TYPE erp_http_duration_seconds histogram', ...buckets.map((bound, i) => `erp_http_duration_seconds_bucket{le="${bound}"} ${histogram[i]}`), `erp_http_duration_seconds_bucket{le="+Inf"} ${requests}`, `erp_http_duration_seconds_sum ${duration}`, `erp_http_duration_seconds_count ${requests}`];
    try {
      const { getCronHealth } = await import('../services/cron-health');
      const health = await getCronHealth();
      lines.push('# TYPE erp_background_telemetry_available gauge', 'erp_background_telemetry_available 1', '# TYPE erp_cron_observed_health gauge');
      for (const task of health.activeTasks) lines.push(`erp_cron_observed_health{task="${task.name}"} ${task.status === 'SUCCEEDED' ? 1 : 0}`);
      lines.push('# TYPE erp_fiscal_queue_oldest_age_seconds gauge', `erp_fiscal_queue_oldest_age_seconds ${health.queue.oldestAgeMs / 1000}`);
    } catch {
      lines.push('# TYPE erp_background_telemetry_available gauge', 'erp_background_telemetry_available 0');
    }
    res.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  };
  const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (databaseConflict(error)) return sendServerError(res, _req, error, "Request failed");
    const requestId = requestContext()?.requestId || String(res.getHeader('X-Request-ID') || '');
    const status = [400, 401, 403, 404, 409, 413, 422, 429, 503].includes(error?.httpStatus) ? error.httpStatus : error?.type === 'entity.too.large' ? 413 : error instanceof SyntaxError && 'body' in error ? 400 : 500;
    const code = status === 500 ? 'INTERNAL_ERROR' : status === 403 ? 'ACCESS_DENIED' : 'REQUEST_REJECTED';
    write(JSON.stringify({ event: 'http_error', requestId, status, code }));
    if (status === 500) return sendServerError(res, _req, error, 'Unable to complete the request.');
    res.status(status).json({ error: status >= 500 ? 'Unable to complete the request.' : status === 403 ? 'Access denied.' : 'Request could not be accepted.', code, requestId });
  };
  return { middleware, metrics, errorHandler };
}

// Only this module can mark an immutable response as safe for the API boundary.
const publicErrors = new WeakSet<object>();
export function isPublicServerError(body: unknown): boolean {
  return typeof body === 'object' && body !== null && publicErrors.has(body);
}

function databaseConflict(err: unknown) {
  const code = (err as {code?:unknown} | null)?.code;
  if (typeof code !== 'string') return;
  if (['P2001','P2025','P2018'].includes(code)) return {status:404,error:'The requested record was not found.'};
  if (code === 'P2002') return {status:409,error:'A record with these values already exists.'};
  if (['P2003','P2004','P2014','P2015','P2017'].includes(code))
    return {status:409,error:'This change conflicts with related records.'};
  if (code === 'P2034') return {status:409,error:'Another update conflicted with this request. Please retry.'};
}

export function sendServerError(res: Response, req: Request, err: unknown, publicMessage: string) {
  return sendPublicFailure(res, req, err, publicMessage, 500);
}

function sendPublicFailure(res: Response, req: Request, err: unknown, publicMessage: string, status: 500 | 503) {
  const supplied = requestContext()?.requestId ?? res.getHeader('X-Request-ID') ?? req?.headers?.['x-request-id'];
  const requestId = typeof supplied === 'string' && /^[A-Za-z0-9_.-]{8,80}$/.test(supplied) ? supplied : randomUUID();
  console.error('[http_error]', {requestId, method:req?.method, route:req?.route?.path}, err);
  const conflict = databaseConflict(err);
  const body = Object.freeze({error:conflict?.error ?? publicMessage, requestId});
  publicErrors.add(body);
  res.setHeader('X-Request-ID',requestId);
  res.removeHeader('Content-Disposition');
  res.removeHeader('Content-Length');
  return res.status(conflict?.status ?? status).type('application/json').json(body);
}

// Only explicit validation/business failures may construct a client-specific payload.
// Never evaluate the callback for a database exception or an unknown/server failure.
export function sendRouteError(res: Response, req: Request, err: unknown, status: unknown,
  publicMessage: string, clientBody: () => unknown, options?: { preserveUnavailable: true }) {
  const code = (err as {code?:unknown} | null)?.code;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500 &&
      !(typeof code === 'string' && /^P\d{4}$/.test(code))) {
    return res.status(status).json(clientBody());
  }
  if (status === 503 && options?.preserveUnavailable) return sendPublicFailure(res, req, err, publicMessage, 503);
  return sendServerError(res, req, err, publicMessage);
}
