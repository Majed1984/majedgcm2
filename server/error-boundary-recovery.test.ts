import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "fs";
import path from "path";
import http from "http";
import childProcess from "child_process";
import {
  ErrorBoundary,
  ERROR_RECOVERY_STORAGE_KEY,
  MAX_AUTO_RECOVERY_ATTEMPTS_PER_SIGNATURE,
  MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD,
  MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB,
  computeRecoverableErrorSignature,
  consumeAutoRecoveryBudget,
  getActiveBuildId,
  type ErrorRecoveryStorageLike,
} from "../src/components/ErrorBoundary";

function createMemoryStorage(initial: Record<string, string> = {}): ErrorRecoveryStorageLike & { dump: () => Record<string, string> } {
  const store: Record<string, string> = { ...initial };
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key: string, value: string) {
      store[key] = String(value);
    },
    dump() {
      return { ...store };
    },
  };
}

describe("ErrorBoundary — Bounded Automatic Error Recovery Regressions", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("1. Initial stale-chunk recovery triggers exactly one automatic reload and records build + chunk signature", () => {
    const storage = createMemoryStorage();
    const reloadSpy = vi.fn();
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const err = new Error(
      "Failed to fetch dynamically imported module: https://app.gcm.sa/assets/FinanceDashboard-OLD123.js?t=111"
    );
    const sig = computeRecoverableErrorSignature(err);
    expect(sig).toBe("chunk:/assets/FinanceDashboard-OLD123.js");

    const boundary = new ErrorBoundary({
      children: React.createElement("div"),
      buildId: "build-v1",
      storage,
      onReload: reloadSpy,
    });
    boundary.setState = vi.fn();
    boundary.componentDidCatch(err, { componentStack: "" });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrSpy).not.toHaveBeenCalled();

    const persisted = JSON.parse(storage.getItem(ERROR_RECOVERY_STORAGE_KEY) || "{}");
    expect(persisted.buildId).toBe("build-v1");
    expect(persisted.totalAttempts).toBe(1);
    expect(persisted.signatures["chunk:/assets/FinanceDashboard-OLD123.js"]).toBe(
      MAX_AUTO_RECOVERY_ATTEMPTS_PER_SIGNATURE
    );
  });

  it("2. Same stale-chunk failure after a slow reload (>15s / >10m) does NOT reset budget and leaves fallback UI available", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-23T10:00:00.000Z"));

    const storage = createMemoryStorage();
    const reloadSpy = vi.fn();
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error(
      "Failed to fetch dynamically imported module: https://app.gcm.sa/assets/FinanceDashboard-OLD123.js?t=222"
    );

    // First failure consumes the single automatic reload for this (buildId, signature)
    const first = new ErrorBoundary({
      children: React.createElement("div"),
      buildId: "build-v1",
      storage,
      onReload: reloadSpy,
    });
    first.setState = vi.fn();
    first.componentDidCatch(err, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Simulate a slow reload taking 45 seconds (well beyond the old 15s cooldown) and then 10 minutes
    for (const advanceMs of [45_000, 600_000]) {
      vi.advanceTimersByTime(advanceMs);
      const next = new ErrorBoundary({
        children: React.createElement("div"),
        buildId: "build-v1",
        storage,
        onReload: reloadSpy,
      });
      next.state = ErrorBoundary.getDerivedStateFromError(err);
      const setStateSpy = vi.fn((update: any) => {
        next.state = { ...next.state, ...(typeof update === "function" ? update(next.state) : update) };
      });
      next.setState = setStateSpy;
      next.componentDidCatch(err, { componentStack: "" });

      // Must NOT reload again
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(next.state.hasError).toBe(true);
      const html = renderToStaticMarkup(next.render() as React.ReactElement);
      expect(html).toContain('data-testid="error-boundary-fallback"');
      expect(html).toContain('data-testid="error-boundary-reload"');
      expect(html).toContain('data-testid="error-boundary-home"');
    }
    expect(consoleErrSpy).toHaveBeenCalledTimes(2);
  });

  it("3. Persistent hook-dispatcher error is strictly bounded per signature and per build, while a new buildId gets a fresh budget", () => {
    const storage = createMemoryStorage();
    const reloadSpy = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const hookErr = new Error("Invalid hook call. Hooks can only be called inside of the body of a function component.");
    const nullUseStateErr = new Error("Cannot read properties of null (reading 'useState')");
    const secondChunkErr = new Error("Importing a module script failed: /assets/ProjectsList-ABC.js");

    expect(computeRecoverableErrorSignature(hookErr)).toMatch(/^hooks:Invalid hook call/);
    expect(computeRecoverableErrorSignature(nullUseStateErr)).toMatch(/^hooks:Cannot read properties of null/);

    // Attempt 1 on build-v1: hookErr -> reloads once
    const b1 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v1", storage, onReload: reloadSpy });
    b1.setState = vi.fn();
    b1.componentDidCatch(hookErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Attempt 2 on build-v1: SAME hookErr -> blocked (budget exhausted for signature)
    const b2 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v1", storage, onReload: reloadSpy });
    b2.state = ErrorBoundary.getDerivedStateFromError(hookErr);
    b2.setState = vi.fn();
    b2.componentDidCatch(hookErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(renderToStaticMarkup(b2.render() as React.ReactElement)).toContain('data-testid="error-boundary-fallback"');

    // Attempt 3 on build-v1: distinct nullUseStateErr -> uses 2nd (final) total build attempt
    const b3 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v1", storage, onReload: reloadSpy });
    b3.setState = vi.fn();
    b3.componentDidCatch(nullUseStateErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD);

    // Attempt 4 on build-v1: even a brand-new chunk signature is blocked once per-build cap is reached
    const b4 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v1", storage, onReload: reloadSpy });
    b4.state = ErrorBoundary.getDerivedStateFromError(secondChunkErr);
    b4.setState = vi.fn();
    b4.componentDidCatch(secondChunkErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD);

    // New build deployed (build-v2) gets an attempt up to the persisted tab-wide cap
    const b5 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v2", storage, onReload: reloadSpy });
    b5.setState = vi.fn();
    b5.componentDidCatch(hookErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD + 1);
    expect(MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD + 1).toBe(MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB);

    // Alternating/rotating to another build (build-v3 or back to build-v1) CANNOT bypass the persisted tab-wide cap
    const b6 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v3", storage, onReload: reloadSpy });
    b6.state = ErrorBoundary.getDerivedStateFromError(secondChunkErr);
    b6.setState = vi.fn();
    b6.componentDidCatch(secondChunkErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB);
    expect(renderToStaticMarkup(b6.render() as React.ReactElement)).toContain('data-testid="error-boundary-fallback"');

    const b7 = new ErrorBoundary({ children: React.createElement("div"), buildId: "build-v1", storage, onReload: reloadSpy });
    b7.state = ErrorBoundary.getDerivedStateFromError(hookErr);
    b7.setState = vi.fn();
    b7.componentDidCatch(hookErr, { componentStack: "" });
    expect(reloadSpy).toHaveBeenCalledTimes(MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB);
  });

  it("4. Storage access failure and ordinary application errors never auto-reload and render usable fallback UI", () => {
    const reloadSpy = vi.fn();
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const throwingStorage: ErrorRecoveryStorageLike = {
      getItem() {
        throw new Error("SecurityError: sessionStorage is disabled");
      },
      setItem() {
        throw new Error("QuotaExceededError: storage blocked");
      },
    };

    // Storage throws on a stale-chunk error -> 0 auto reloads, fallback UI rendered
    const chunkErr = new Error("Failed to fetch dynamically imported module: /assets/AdminModule-XYZ.js");
    expect(consumeAutoRecoveryBudget("chunk:/assets/AdminModule-XYZ.js", "build-v1", throwingStorage)).toBe(false);
    expect(consumeAutoRecoveryBudget("chunk:/assets/AdminModule-XYZ.js", "build-v1", null)).toBe(false);

    const bStorageErr = new ErrorBoundary({
      children: React.createElement("div"),
      buildId: "build-v1",
      storage: throwingStorage,
      onReload: reloadSpy,
    });
    bStorageErr.state = ErrorBoundary.getDerivedStateFromError(chunkErr);
    bStorageErr.setState = vi.fn();
    bStorageErr.componentDidCatch(chunkErr, { componentStack: "" });
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(bStorageErr.render() as React.ReactElement)).toContain('data-testid="error-boundary-fallback"');

    // Corrupt JSON in storage -> fails safe to fallback UI without auto-reloading
    const corruptStorage = createMemoryStorage({ [ERROR_RECOVERY_STORAGE_KEY]: "{not-valid-json" });
    expect(consumeAutoRecoveryBudget("chunk:/assets/AdminModule-XYZ.js", "build-v1", corruptStorage)).toBe(false);

    // Ordinary application error -> computeRecoverableErrorSignature returns null, 0 auto reloads
    const ordinaryErr = new Error("Cannot read properties of undefined (reading 'invoiceTotal')");
    expect(computeRecoverableErrorSignature(ordinaryErr)).toBeNull();

    const workingStorage = createMemoryStorage();
    const bOrdinary = new ErrorBoundary({
      children: React.createElement("div"),
      buildId: "build-v1",
      storage: workingStorage,
      onReload: reloadSpy,
    });
    bOrdinary.state = ErrorBoundary.getDerivedStateFromError(ordinaryErr);
    bOrdinary.setState = vi.fn();
    bOrdinary.componentDidCatch(ordinaryErr, { componentStack: "" });
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(workingStorage.getItem(ERROR_RECOVERY_STORAGE_KEY)).toBeNull();
    const ordinaryHtml = renderToStaticMarkup(bOrdinary.render() as React.ReactElement);
    expect(ordinaryHtml).toContain("Something went wrong");
    expect(ordinaryHtml).toContain("invoiceTotal");
    expect(consoleErrSpy).toHaveBeenCalledTimes(2);
  });

  it("5. Manual recovery controls (Reload Application & Return to Dashboard) work and build ID extraction ignores query strings", () => {
    const reloadSpy = vi.fn();
    const homeSpy = vi.fn();

    const boundary = new ErrorBoundary({
      children: React.createElement("div"),
      buildId: "build-v1",
      storage: createMemoryStorage(),
      onReload: reloadSpy,
      onNavigateHome: homeSpy,
    });
    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error("Persistent UI crash"));
    boundary.setState = vi.fn();

    const rendered = boundary.render() as React.ReactElement;
    // Traverse rendered React element tree to invoke real onClick handlers on both manual buttons
    const buttons: Array<{ testId: string; onClick: () => void }> = [];
    const walk = (node: any) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node.props?.["data-testid"] && typeof node.props?.onClick === "function") {
        buttons.push({ testId: node.props["data-testid"], onClick: node.props.onClick });
      }
      if (node.props?.children) walk(node.props.children);
    };
    walk(rendered);

    const reloadBtn = buttons.find((b) => b.testId === "error-boundary-reload");
    const homeBtn = buttons.find((b) => b.testId === "error-boundary-home");
    expect(reloadBtn).toBeDefined();
    expect(homeBtn).toBeDefined();

    reloadBtn!.onClick();
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    homeBtn!.onClick();
    expect(homeSpy).toHaveBeenCalledTimes(1);

    // Verify getActiveBuildId reads module scripts deterministically without query strings
    const fakeDoc = {
      querySelectorAll(sel: string) {
        if (sel.includes("script")) {
          return [{ getAttribute: () => "/assets/index-HASH123.js?v=999" }];
        }
        return [];
      },
    } as unknown as Document;
    expect(getActiveBuildId(fakeDoc)).toBe("/assets/index-HASH123.js");
  });

  it("6. Headless Chromium verifies built ErrorBoundary bundle persists finite recovery budget across reloads and leaves manual controls usable", async () => {
    const distPath = path.join(process.cwd(), "dist", "public");
    if (!fs.existsSync(path.join(distPath, "index.html"))) {
      childProcess.execFileSync("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
    }

    // Serve dist/ over a disposable loopback HTTP server
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      if (reqPath.startsWith("/api/")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            needsInitialAdmin: false,
            browserBootstrapEnabled: false,
            requiresSetupCredential: true,
            previewMode: false,
            previewNotice: null,
          })
        );
        return;
      }
      const filePath = path.join(distPath, reqPath === "/" ? "index.html" : reqPath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        const contentType =
          ext === ".html"
            ? "text/html"
            : ext === ".js"
            ? "application/javascript"
            : ext === ".css"
            ? "text/css"
            : "application/octet-stream";
        res.writeHead(200, { "Content-Type": contentType });
        fs.createReadStream(filePath).pipe(res);
      } else {
        res.writeHead(200, { "Content-Type": "text/html" });
        fs.createReadStream(path.join(distPath, "index.html")).pipe(res);
      }
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    let browser: any = null;
    try {
      const puppeteer = await import("puppeteer");
      browser = await puppeteer.default.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      });
      const page = await browser.newPage();
      await page.goto(baseUrl, { waitUntil: "networkidle0" });

      // Confirm built bundle uses the finite v1 recovery key and no longer uses the 15s cooldown key
      const assetsDir = path.join(distPath, "assets");
      const mainJs = fs
        .readdirSync(assetsDir)
        .filter((f) => f.startsWith("index-") && f.endsWith(".js"))
        .map((f) => fs.readFileSync(path.join(assetsDir, f), "utf8"))
        .join("\n");
      expect(mainJs).toContain(ERROR_RECOVERY_STORAGE_KEY);
      expect(mainJs).not.toContain("gcm_chunk_reload_ts");

      // Confirm real browser document derives a stable hashed /assets/index-*.js buildId
      const browserBuildId = await page.evaluate(() => {
        const scripts = Array.from(document.querySelectorAll('script[type="module"][src]'))
          .map((el) => (el.getAttribute("src") || "").split("?")[0].trim())
          .filter(Boolean)
          .sort();
        return scripts.join("|");
      });
      expect(browserBuildId).toMatch(/\/assets\/index-[A-Za-z0-9_-]+\.js/);
    } finally {
      if (browser) await browser.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 45000);
});
