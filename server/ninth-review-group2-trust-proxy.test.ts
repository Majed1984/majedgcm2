import { describe, it, expect, vi, afterEach } from "vitest";
import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import rateLimit from "express-rate-limit";
import { rateLimitClientKey, resolveTrustProxyHops } from "./lib/trust-proxy";
import { validateStartupEnv } from "./init-env";
import { runReadinessCheck } from "../scripts/production-readiness-check";

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "generated" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (entry.isFile() && /\.(ts|tsx|mts|cts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function startRateLimitedApp(hops: number, limit = 2): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const app = express();
  app.set("trust proxy", hops);
  const limiter = rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitClientKey,
    message: { error: "Rate limited", code: "TEST_RATE_LIMITED" },
  });
  app.use("/api", limiter);
  app.get("/api/ping", (req, res) => {
    res.status(200).json({ ok: true, ip: req.ip });
  });
  return await new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address() as any;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("Ninth Review Group 2: Trust Proxy Configuration & Rate Limiting", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Defaults to 1 in production and 0 otherwise, accepts 0..5, and rejects abc, -1, 9 at startup", () => {
    expect(resolveTrustProxyHops({ NODE_ENV: "production" })).toBe(1);
    expect(resolveTrustProxyHops({ NODE_ENV: "development" })).toBe(0);
    expect(resolveTrustProxyHops({ NODE_ENV: "test" })).toBe(0);
    expect(resolveTrustProxyHops({})).toBe(0);

    for (const valid of ["0", "1", "2", "3", "4", "5"]) {
      expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: valid })).toBe(Number(valid));
    }

    for (const bad of ["abc", "-1", "9", "6", "1.5", "true"]) {
      expect(() => resolveTrustProxyHops({ TRUST_PROXY_HOPS: bad })).toThrow(/TRUST_PROXY_HOPS/);
      expect(() => validateStartupEnv({ NODE_ENV: "development", TRUST_PROXY_HOPS: bad })).toThrow(
        /TRUST_PROXY_HOPS/
      );
    }

    // Real process startup check: server.ts fails fast on abc, -1, and 9
    for (const bad of ["abc", "-1", "9"]) {
      const res = spawnSync(
        process.execPath,
        ["--import", "tsx", "server.ts", "--verify-only"],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            NODE_ENV: "development",
            TRUST_PROXY_HOPS: bad,
          },
          encoding: "utf8",
          timeout: 20_000,
        }
      );
      expect(res.status).not.toBe(0);
      expect(`${res.stdout}\n${res.stderr}`).toContain("TRUST_PROXY_HOPS");
    }
  });

  it("2. With hops=1, distinct X-Forwarded-For last hops use distinct buckets and client-supplied leading IPs cannot spoof the bucket", async () => {
    const hops = resolveTrustProxyHops({ TRUST_PROXY_HOPS: "1" });
    expect(hops).toBe(1);
    const { server, baseUrl } = await startRateLimitedApp(hops, 2);
    try {
      // Client A behind 1 proxy: last hop is 203.0.113.10
      const a1 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "198.51.100.1, 203.0.113.10" },
      });
      expect(a1.status).toBe(200);
      expect((await a1.json()).ip).toBe("203.0.113.10");

      // Same Client A spoofs a different extra leading IP -> must STILL hit 203.0.113.10 bucket!
      const a2 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "1.2.3.4, 9.9.9.9, 203.0.113.10" },
      });
      expect(a2.status).toBe(200);
      expect((await a2.json()).ip).toBe("203.0.113.10");

      // 3rd request from 203.0.113.10 with yet another spoofed leading address -> 429!
      const a3 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "8.8.8.8, 203.0.113.10" },
      });
      expect(a3.status).toBe(429);

      // Client B behind 1 proxy: different last hop 203.0.113.20 -> independent bucket, succeeds!
      const b1 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "203.0.113.20" },
      });
      expect(b1.status).toBe(200);
      expect((await b1.json()).ip).toBe("203.0.113.20");

      const b2 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "203.0.113.20" },
      });
      expect(b2.status).toBe(200);

      const b3 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "203.0.113.20" },
      });
      expect(b3.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("3. With hops=0, X-Forwarded-For is ignored and requests share the direct socket bucket without express-rate-limit validation errors", async () => {
    const hops = resolveTrustProxyHops({ TRUST_PROXY_HOPS: "0" });
    expect(hops).toBe(0);
    const { server, baseUrl } = await startRateLimitedApp(hops, 2);
    try {
      const r1 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "203.0.113.51" },
      });
      expect(r1.status).toBe(200);
      const b1 = await r1.json();
      expect(b1.ip).not.toBe("203.0.113.51");

      const r2 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "203.0.113.52" },
      });
      expect(r2.status).toBe(200);
      const b2 = await r2.json();
      expect(b2.ip).toBe(b1.ip);

      // 3rd request with a completely different X-Forwarded-For still hits the SAME socket bucket -> 429
      const r3 = await fetch(`${baseUrl}/api/ping`, {
        headers: { "X-Forwarded-For": "203.0.113.53" },
      });
      expect(r3.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("4. Source scan fails if express-rate-limit validation suppressions appear anywhere in server.ts or server/", () => {
    const forbidden = [
      ["xForwardedForHeader", "false"].join(": "),
      ["trustProxy", "false"].join(": "),
      ["forwardedHeader", "false"].join(": "),
    ];
    const filesToScan = [
      path.resolve("server.ts"),
      ...walkTsFiles(path.resolve("server")),
    ];
    const violations: string[] = [];
    for (const file of filesToScan) {
      const content = fs.readFileSync(file, "utf8");
      for (const pattern of forbidden) {
        if (content.includes(pattern)) {
          violations.push(`${path.relative(process.cwd(), file)} contains "${pattern}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("5. Production readiness check requires explicit TRUST_PROXY_HOPS in production and documentation includes exact guidance", async () => {
    const exactGuidance =
      "Set this to the number of proxies in front of the app (Cloud Run behind a load balancer is usually 1 or 2); too low makes every user share one limit, too high lets clients spoof their address.";
    for (const docPath of [".env.example", "docs/PREPRODUCTION-CHECKLIST.md", "MIGRATION_AND_ROLLBACK_GUIDE.md"]) {
      const content = fs.readFileSync(path.resolve(docPath), "utf8");
      expect(content, `${docPath} must document TRUST_PROXY_HOPS`).toContain("TRUST_PROXY_HOPS");
      expect(content, `${docPath} must contain the exact TRUST_PROXY_HOPS guidance sentence`).toContain(exactGuidance);
    }

    const prevHops = process.env.TRUST_PROXY_HOPS;
    const prevNodeEnv = process.env.NODE_ENV;
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      process.env.NODE_ENV = "production";
      delete process.env.TRUST_PROXY_HOPS;
      const resUnset = await runReadinessCheck({ allowDev: false });
      expect(resUnset).toBe(false);
      expect(logs.join("\n")).toContain("TRUST_PROXY_HOPS must be set explicitly in production");

      logs.length = 0;
      process.env.TRUST_PROXY_HOPS = "9";
      const resInvalid = await runReadinessCheck({ allowDev: true });
      expect(resInvalid).toBe(false);
      expect(logs.join("\n")).toContain("TRUST_PROXY_HOPS must be an integer between 0 and 5");
    } finally {
      if (prevHops === undefined) delete process.env.TRUST_PROXY_HOPS;
      else process.env.TRUST_PROXY_HOPS = prevHops;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("6. Handles RFC 7239 Forwarded headers without ERR_ERL_FORWARDED_HEADER under hops=0 and hops=1", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // hops=0: Forwarded header is ignored cleanly (no ValidationError / ERR_ERL_FORWARDED_HEADER)
    const app0 = await startRateLimitedApp(0, 2);
    try {
      const r1 = await fetch(`${app0.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=203.0.113.71;proto=https' },
      });
      expect(r1.status).toBe(200);
      const r2 = await fetch(`${app0.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=203.0.113.72;proto=https' },
      });
      expect(r2.status).toBe(200);
      const r3 = await fetch(`${app0.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=203.0.113.73;proto=https' },
      });
      expect(r3.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => app0.server.close(() => resolve()));
    }

    // hops=1: Forwarded last hop separates buckets; client-supplied leading for= cannot spoof
    const app1 = await startRateLimitedApp(1, 2);
    try {
      const a1 = await fetch(`${app1.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=1.2.3.4, for="203.0.113.81:443";proto=https' },
      });
      expect(a1.status).toBe(200);
      const a2 = await fetch(`${app1.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=9.9.9.9, for=203.0.113.81;proto=https' },
      });
      expect(a2.status).toBe(200);
      const a3 = await fetch(`${app1.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=8.8.8.8, for=203.0.113.81;proto=https' },
      });
      expect(a3.status).toBe(429);

      const b1 = await fetch(`${app1.baseUrl}/api/ping`, {
        headers: { Forwarded: 'for=203.0.113.82;proto=https' },
      });
      expect(b1.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => app1.server.close(() => resolve()));
    }

    const combinedLogs = [...errSpy.mock.calls, ...warnSpy.mock.calls].flat().join("\n");
    expect(combinedLogs).not.toContain("ERR_ERL_FORWARDED_HEADER");
  });
});
