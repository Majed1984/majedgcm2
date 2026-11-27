import { describe, it, expect, beforeEach, vi } from "vitest";

describe("JWT_SECRET fail-closed behavior", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("throws on import if JWT_SECRET is not set", async () => {
    const original = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;
    await expect(import("./utils")).rejects.toThrow(/JWT_SECRET/);
    if (original !== undefined) process.env.JWT_SECRET = original;
  });

  it("does NOT fall back to any hardcoded default value", async () => {
    const original = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;
    try {
      await import("./utils");
      throw new Error("Expected import to throw, but it succeeded — a hardcoded fallback may have been reintroduced.");
    } catch (e: any) {
      expect(e.message).toMatch(/JWT_SECRET/);
      expect(e.message).not.toMatch(/development_secret|super-secure|fallback/i);
    }
    if (original !== undefined) process.env.JWT_SECRET = original;
  });

  it("succeeds when a real JWT_SECRET is set", async () => {
    const original = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-secret-for-this-test-only";
    await expect(import("./utils")).resolves.toBeDefined();
    if (original !== undefined) process.env.JWT_SECRET = original; else delete process.env.JWT_SECRET;
  });
});
