import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const dependencies = { "@google-cloud/storage": "^9.0.0", express: "^5.0.0" };
const entries = {
  "node_modules/express": { version: "5.1.0" },
  "node_modules/@google-cloud/storage": { version: "9.1.0" },
};

function check(packages: Record<string, unknown>, devDependencies?: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), "erp-lockfile-"));
  try {
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ dependencies, devDependencies }));
    writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages }));
    const result = spawnSync(process.execPath,
      ["--experimental-strip-types", resolve("scripts/check-lockfile-sync.ts")],
      { cwd, encoding: "utf8" });
    if (result.error) throw result.error;
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it("accepts a complete lockfile before dependencies are installed", () => {
  expect(check({ "": { dependencies }, ...entries }).status).toBe(0);
});

it("rejects a missing storage package even when the lock root declares it", () => {
  const result = check({ "": { dependencies }, "node_modules/express": entries["node_modules/express"] });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("missing node_modules/@google-cloud/storage");
});

it("rejects a missing root declaration even when the package is present transitively", () => {
  const result = check({ "": { dependencies: { express: dependencies.express } }, ...entries });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("root does not match dependencies.@google-cloud/storage");
});

it("rejects the stale Vitest pin even if every package is present", () => {
  const result = check({
    "": { dependencies, devDependencies: { vitest: "4.1.10" } },
    ...entries,
    "node_modules/vitest": { version: "4.1.10" },
  }, { vitest: "4.1.12" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("root does not match devDependencies.vitest (4.1.12)");
});
