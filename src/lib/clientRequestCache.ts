import axios from "axios";
import { sessionEpoch } from "./authUtils";

const SETUP_STATUS_TTL_MS = 60_000;
const APPROVALS_COUNT_TTL_MS = 15_000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 30_000;

let rateLimitedUntil = 0;

let setupStatusCache: { data: any; expiresAt: number } | null = null;
let setupStatusInFlight: Promise<any> | null = null;

let approvalsCountCache: { key: string; data: any; expiresAt: number } | null = null;
let approvalsCountInFlight: { key: string; promise: Promise<any> } | null = null;

export function markRateLimited(retryAfter?: string | number | null): void {
  let waitMs = DEFAULT_RATE_LIMIT_COOLDOWN_MS;
  if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0) {
    waitMs = retryAfter * 1000;
  } else if (typeof retryAfter === "string" && retryAfter.trim()) {
    const secs = Number(retryAfter.trim());
    if (Number.isFinite(secs) && secs > 0) {
      waitMs = secs * 1000;
    }
  }
  waitMs = Math.min(60_000, Math.max(15_000, waitMs));
  rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + waitMs);
}

export function isRateLimited(): boolean {
  return Date.now() < rateLimitedUntil;
}

export function invalidateApprovalsCountCache(): void {
  approvalsCountCache = null;
  approvalsCountInFlight = null;
}

export function resetClientRequestCaches(): void {
  setupStatusCache = null;
  setupStatusInFlight = null;
  approvalsCountCache = null;
  approvalsCountInFlight = null;
  rateLimitedUntil = 0;
}

export async function fetchSetupStatusCached(options?: { forceFresh?: boolean }): Promise<any> {
  const forceFresh = options?.forceFresh === true;
  if (!forceFresh && setupStatusCache && Date.now() < setupStatusCache.expiresAt) {
    return setupStatusCache.data;
  }
  if (!forceFresh && setupStatusInFlight) {
    return setupStatusInFlight;
  }
  const req = axios
    .get("/api/auth/setup-status")
    .then((res) => {
      const data = res.data || {};
      setupStatusCache = { data, expiresAt: Date.now() + SETUP_STATUS_TTL_MS };
      return data;
    })
    .finally(() => {
      if (setupStatusInFlight === req) {
        setupStatusInFlight = null;
      }
    });
  setupStatusInFlight = req;
  return req;
}

export async function fetchApprovalsCountCached(
  role: string,
  options?: { forceFresh?: boolean }
): Promise<any> {
  const forceFresh = options?.forceFresh === true;
  const key = `${sessionEpoch()}:${role}`;
  if (!forceFresh && approvalsCountCache && approvalsCountCache.key === key && Date.now() < approvalsCountCache.expiresAt) {
    return approvalsCountCache.data;
  }
  if (!forceFresh && approvalsCountInFlight && approvalsCountInFlight.key === key) {
    return approvalsCountInFlight.promise;
  }
  const promise = axios
    .get("/api/dashboard/approvals-count")
    .then((res) => {
      approvalsCountCache = { key, data: res.data, expiresAt: Date.now() + APPROVALS_COUNT_TTL_MS };
      return res.data;
    })
    .finally(() => {
      if (approvalsCountInFlight?.promise === promise) {
        approvalsCountInFlight = null;
      }
    });
  approvalsCountInFlight = { key, promise };
  return promise;
}

export async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 3
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const results = new Array<T>(tasks.length);
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length));
  let nextIndex = 0;
  let firstError: unknown = null;
  let hasError = false;

  const worker = async () => {
    while (!hasError) {
      const idx = nextIndex++;
      if (idx >= tasks.length) return;
      try {
        results[idx] = await tasks[idx]();
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (hasError) throw firstError;
  return results;
}
