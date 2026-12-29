import { isIP } from "node:net";
import type { Request } from "express";
import { ipKeyGenerator } from "express-rate-limit";

/**
 * Resolves and validates the Express `trust proxy` hop count from `TRUST_PROXY_HOPS`.
 *
 * Rules:
 * - Valid values are base-10 integers in the inclusive range 0..5.
 * - Defaults to 1 when NODE_ENV === "production", and 0 otherwise.
 * - Rejects non-integers, negative numbers, values > 5, or non-numeric strings with a clear error.
 */
export function resolveTrustProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TRUST_PROXY_HOPS;
  if (raw === undefined || raw.trim() === "") {
    return env.NODE_ENV === "production" ? 1 : 0;
  }
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    throw new Error(
      `TRUST_PROXY_HOPS must be an integer between 0 and 5 (received "${raw}").`
    );
  }
  const hops = Number(trimmed);
  if (!Number.isSafeInteger(hops) || hops < 0 || hops > 5) {
    throw new Error(
      `TRUST_PROXY_HOPS must be an integer between 0 and 5 (received "${raw}").`
    );
  }
  return hops;
}

/**
 * Extracts validated IP addresses from an RFC 7239 `Forwarded` header (`for=...`).
 */
export function parseForwardedForIps(header: string | string[] | undefined): string[] {
  if (!header) return [];
  const raw = Array.isArray(header) ? header.join(",") : header;
  const ips: string[] = [];
  for (const element of raw.split(",")) {
    for (const part of element.split(";")) {
      const trimmed = part.trim();
      const match = /^for\s*=\s*(.+)$/i.exec(trimmed);
      if (!match) continue;
      let val = match[1].trim();
      if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
        val = val.slice(1, -1).trim();
      }
      if (!val || val.toLowerCase() === "unknown" || val.startsWith("_")) {
        continue;
      }
      if (val.startsWith("[")) {
        const endBracket = val.indexOf("]");
        if (endBracket === -1) continue;
        val = val.slice(1, endBracket);
      } else {
        // Strip optional :port on IPv4 (do not strip colons on bare IPv6)
        const colonCount = (val.match(/:/g) || []).length;
        if (colonCount === 1) {
          val = val.slice(0, val.indexOf(":"));
        }
      }
      if (isIP(val) !== 0) {
        ips.push(val);
      }
    }
  }
  return ips;
}

/**
 * Resolves the effective client IP for rate limiting strictly honoring the
 * Express `trust proxy` numeric hop count:
 * - When hops === 0 (or disabled): ignores both `X-Forwarded-For` and RFC 7239 `Forwarded`,
 *   returning the direct socket address so clients cannot spoof headers.
 * - When hops is 1..5: prefers Express's hop-counted `req.ip` when `X-Forwarded-For` is
 *   present, or counts `hops` from the right of RFC 7239 `Forwarded` `for=` entries when
 *   only `Forwarded` is present, falling back to `req.ip` / socket address.
 */
export function resolveRateLimitClientIp(req: Request): string {
  const trustProxy = req.app?.get?.("trust proxy");
  const hops =
    typeof trustProxy === "number" && Number.isInteger(trustProxy) && trustProxy >= 0
      ? trustProxy
      : 0;
  const socketIp = req.socket?.remoteAddress || req.ip || "127.0.0.1";

  if (hops <= 0) {
    return socketIp;
  }

  if (req.headers["x-forwarded-for"] && req.ip) {
    return req.ip;
  }

  if (req.headers.forwarded) {
    const forwardedIps = parseForwardedForIps(req.headers.forwarded);
    if (forwardedIps.length > 0) {
      const idx = Math.max(0, forwardedIps.length - hops);
      return forwardedIps[idx];
    }
  }

  return req.ip || socketIp;
}

/**
 * Shared `express-rate-limit` keyGenerator that normalizes IPv4/IPv6 addresses via
 * `ipKeyGenerator` and handles both `X-Forwarded-For` and RFC 7239 `Forwarded`
 * strictly according to `TRUST_PROXY_HOPS` without suppressing rate-limit validations.
 */
export function rateLimitClientKey(req: Request): string {
  return ipKeyGenerator(resolveRateLimitClientIp(req));
}
