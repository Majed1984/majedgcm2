import crypto from "crypto";
import type { Request, Response } from "express";
import { prisma, withSerializableTransaction, isUniqueConstraintViolation } from "../utils";

const DEFAULT_IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:@/-]{1,200}$/;

const IDEMPOTENT_RESULT_MARKER = Symbol("IdempotentResult");

export interface WrappedIdempotentResult<T> {
  [IDEMPOTENT_RESULT_MARKER]: true;
  statusCode: number;
  body: T;
}

export function idempotentResult<T>(statusCode: number, body: T): WrappedIdempotentResult<T> {
  return {
    [IDEMPOTENT_RESULT_MARKER]: true,
    statusCode,
    body,
  };
}

function isWrappedResult<T>(val: unknown): val is WrappedIdempotentResult<T> {
  return Boolean(val && typeof val === "object" && (val as any)[IDEMPOTENT_RESULT_MARKER] === true);
}

/**
 * Deterministic canonical JSON serialization with sorted keys so semantically identical
 * payloads produce the exact same SHA-256 fingerprint regardless of key ordering.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`).join(",")}}`;
}

export function extractIdempotencyKey(req: Request): string | null {
  const raw = req.headers["idempotency-key"] ?? req.headers["x-idempotency-key"];
  if (raw === undefined || raw === null) return null;
  if (Array.isArray(raw)) {
    const unique = Array.from(new Set(raw.map((v) => String(v).trim()).filter(Boolean)));
    if (unique.length === 0) return null;
    if (unique.length > 1) {
      throw Object.assign(new Error("Conflicting Idempotency-Key headers supplied."), {
        httpStatus: 400,
        code: "INVALID_IDEMPOTENCY_KEY",
      });
    }
    return unique[0];
  }
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function computeIdempotencyRequestHash(params: {
  scope: string;
  actorId: string;
  routeParams?: Record<string, unknown>;
  payload: unknown;
}): string {
  const canonical = canonicalJsonStringify({
    scope: params.scope,
    actorId: params.actorId,
    routeParams: params.routeParams || {},
    payload: params.payload ?? null,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export interface IdempotencyOptions {
  /** Default HTTP status code recorded when handler returns a plain payload (default 200). */
  defaultStatus?: number;
  /** Require an Idempotency-Key header (reject with 400 IDEMPOTENCY_KEY_REQUIRED if absent). */
  required?: boolean;
  /** Error message when required key is missing. */
  requiredMessage?: string;
  /** Optional normalized payload to fingerprint instead of raw req.body. */
  fingerprintPayload?: unknown;
  /** Retention window in milliseconds (default 7 days). */
  ttlMs?: number;
  /** Optional Express Response to automatically set `Idempotency-Replayed: true` on replay. */
  res?: Response;
}

export interface IdempotencyOutcome<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
  key: string | null;
}

/**
 * Executes a state-changing financial operation atomically with durable idempotency backed by
 * `IdempotencyRecord` (migration M60).
 *
 * - If no `Idempotency-Key` header is supplied:
 *   - Throws 400 (`IDEMPOTENCY_KEY_REQUIRED`) when `options.required` is true.
 *   - Otherwise executes `handlerInTx` inside a serializable transaction directly.
 * - If `Idempotency-Key` is supplied:
 *   - Validates format (`1-200` URL-safe characters).
 *   - Checks `(scope, key)` inside the serializable transaction.
 *   - Same `requestHash` (including actorId, route params, and canonical body): replays the
 *     exact stored `statusCode` and JSON response without re-running `handlerInTx`.
 *   - Different `requestHash` (different payload, route target, or actor): rejects with 409
 *     (`IDEMPOTENCY_KEY_PAYLOAD_MISMATCH`).
 *   - First execution: runs `handlerInTx(tx)` and writes `IdempotencyRecord` in the SAME
 *     transaction so business mutations and idempotency storage commit or roll back atomically.
 *   - Concurrent duplicate race (`P2002` on `(scope, key)`): resolves cleanly against the
 *     winning record (replays on hash match, 409 on mismatch).
 */
export async function withIdempotency<T>(
  scope: string,
  req: Request,
  handlerInTx: (tx: any) => Promise<T | WrappedIdempotentResult<T>>,
  options: IdempotencyOptions = {}
): Promise<IdempotencyOutcome<T>> {
  const defaultStatus = options.defaultStatus ?? 200;
  const key = extractIdempotencyKey(req);

  if (!key) {
    if (options.required) {
      throw Object.assign(
        new Error(options.requiredMessage || "Supply an Idempotency-Key header (1-200 characters) for this operation."),
        { httpStatus: 400, code: "IDEMPOTENCY_KEY_REQUIRED" }
      );
    }
    const rawResult = await withSerializableTransaction(async (tx) => handlerInTx(tx));
    const statusCode = isWrappedResult<T>(rawResult) ? rawResult.statusCode : defaultStatus;
    const body = isWrappedResult<T>(rawResult) ? rawResult.body : (rawResult as T);
    return { statusCode, body, replayed: false, key: null };
  }

  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw Object.assign(
      new Error("Idempotency-Key must be 1-200 characters using letters, numbers, or . _ : @ / -."),
      { httpStatus: 400, code: "INVALID_IDEMPOTENCY_KEY" }
    );
  }

  const user = (req as any).user;
  const actorId = String(user?.id || user?.email || user?.role || "anonymous");
  const requestHash = computeIdempotencyRequestHash({
    scope,
    actorId,
    routeParams: (req.params || {}) as Record<string, unknown>,
    payload: options.fingerprintPayload !== undefined ? options.fingerprintPayload : req.body,
  });
  const ttlMs = options.ttlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS;

  const replayOrThrowMismatch = (existing: {
    requestHash: string;
    statusCode: number;
    responseJson: string;
  }): IdempotencyOutcome<T> => {
    if (existing.requestHash !== requestHash) {
      throw Object.assign(
        new Error(`Idempotency key '${key}' was already used with a different request payload.`),
        { httpStatus: 409, code: "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH" }
      );
    }
    if (options.res) {
      options.res.setHeader("Idempotency-Replayed", "true");
    }
    return {
      statusCode: existing.statusCode || defaultStatus,
      body: JSON.parse(existing.responseJson) as T,
      replayed: true,
      key,
    };
  };

  try {
    return await withSerializableTransaction(async (tx) => {
      const now = new Date();
      const existing = await tx.idempotencyRecord.findUnique({
        where: { scope_key: { scope, key } },
      });

      if (existing) {
        if (existing.expiresAt > now) {
          return replayOrThrowMismatch(existing);
        }
        await tx.idempotencyRecord.delete({ where: { id: existing.id } });
      }

      const rawResult = await handlerInTx(tx);
      const statusCode = isWrappedResult<T>(rawResult) ? rawResult.statusCode : defaultStatus;
      const body = isWrappedResult<T>(rawResult) ? rawResult.body : (rawResult as T);

      await tx.idempotencyRecord.create({
        data: {
          scope,
          key,
          actorId,
          requestHash,
          statusCode,
          responseJson: JSON.stringify(body),
          expiresAt: new Date(now.getTime() + ttlMs),
        },
      });

      return { statusCode, body, replayed: false, key };
    });
  } catch (err: any) {
    // Handle concurrent duplicate race where another transaction committed the same (scope, key) first
    if (isUniqueConstraintViolation(err)) {
      const winner = await prisma.idempotencyRecord.findUnique({
        where: { scope_key: { scope, key } },
      });
      if (winner) {
        return replayOrThrowMismatch(winner);
      }
    }
    throw err;
  }
}
