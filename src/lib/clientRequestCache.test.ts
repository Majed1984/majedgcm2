import { describe, it, expect, vi, beforeEach } from "vitest";
import axios from "axios";
import {
  fetchSetupStatusCached,
  fetchApprovalsCountCached,
  invalidateApprovalsCountCache,
  isRateLimited,
  markRateLimited,
  resetClientRequestCaches,
  runWithConcurrency,
} from "./clientRequestCache";

describe("clientRequestCache", () => {
  beforeEach(() => {
    resetClientRequestCaches();
    vi.restoreAllMocks();
  });

  it("deduplicates concurrent and sequential /api/auth/setup-status calls within TTL", async () => {
    const spy = vi.spyOn(axios, "get").mockResolvedValue({
      data: { needsInitialAdmin: false, previewMode: false, demoAccountsEnabled: true },
    } as any);

    const [first, second] = await Promise.all([
      fetchSetupStatusCached(),
      fetchSetupStatusCached(),
    ]);
    const third = await fetchSetupStatusCached();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(third).toEqual(first);
  });

  it("deduplicates concurrent /api/dashboard/approvals-count calls and respects invalidation", async () => {
    const spy = vi.spyOn(axios, "get").mockResolvedValue({
      data: { actionRequiredCount: 4, overdueCount: 1, atRiskCount: 2 },
    } as any);

    const [a, b] = await Promise.all([
      fetchApprovalsCountCached("Admin"),
      fetchApprovalsCountCached("Admin"),
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(a.actionRequiredCount).toBe(4);
    expect(b.actionRequiredCount).toBe(4);

    invalidateApprovalsCountCache();
    await fetchApprovalsCountCached("Admin");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("tracks global 429 rate-limit cooldown", () => {
    expect(isRateLimited()).toBe(false);
    markRateLimited("20");
    expect(isRateLimited()).toBe(true);
    resetClientRequestCaches();
    expect(isRateLimited()).toBe(false);
  });

  it("caps concurrent requests via runWithConcurrency while preserving result order", async () => {
    let active = 0;
    let maxActive = 0;
    const tasks = Array.from({ length: 9 }, (_, index) => async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return index * 10;
    });

    const results = await runWithConcurrency(tasks, 3);
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(results).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80]);
  });
});
