import { describe, it, expect } from "vitest";
import childProcess from "child_process";
import path from "path";

describe("JWT_SECRET fail-closed behavior", () => {
  const rootDir = process.cwd();

  it("throws on import if JWT_SECRET is not set", () => {
    const res = childProcess.spawnSync(
      process.execPath,
      [
        "--import",
        "tsx/esm",
        "-e",
        "process.env.NODE_ENV = 'test'; delete process.env.JWT_SECRET; import('./server/utils.ts')",
      ],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          NODE_ENV: "test",
          JWT_SECRET: "",
        },
        encoding: "utf-8",
        timeout: 10000,
      }
    );

    expect(res.status).not.toBe(0);
    const combinedOutput = (res.stderr || "") + (res.stdout || "");
    expect(combinedOutput).toMatch(/JWT_SECRET/);
  });

  it("does NOT fall back to any hardcoded default value", () => {
    const res = childProcess.spawnSync(
      process.execPath,
      [
        "--import",
        "tsx/esm",
        "-e",
        "process.env.NODE_ENV = 'test'; delete process.env.JWT_SECRET; import('./server/utils.ts')",
      ],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          NODE_ENV: "test",
          JWT_SECRET: "",
        },
        encoding: "utf-8",
        timeout: 10000,
      }
    );

    expect(res.status).not.toBe(0);
    const combinedOutput = (res.stderr || "") + (res.stdout || "");
    expect(combinedOutput).toMatch(/JWT_SECRET/);
    expect(combinedOutput).not.toMatch(/development_secret|super-secure|fallback/i);
  });

  it("succeeds when a real JWT_SECRET is set", () => {
    const res = childProcess.spawnSync(
      process.execPath,
      [
        "--import",
        "tsx/esm",
        "-e",
        "process.env.NODE_ENV = 'test'; process.env.JWT_SECRET = 'test-secret-for-this-test-only'; import('./server/utils.ts').then(() => console.log('OK'))",
      ],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          NODE_ENV: "test",
          JWT_SECRET: "test-secret-for-this-test-only",
        },
        encoding: "utf-8",
        timeout: 10000,
      }
    );

    expect(res.status).toBe(0);
    expect(res.stdout).toContain("OK");
  });
});
