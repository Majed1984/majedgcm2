import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const dependencies = { "@google-cloud/storage": "^9.0.0", express: "^5.0.0" };
const platformEntries = {
  "node_modules/@esbuild/linux-x64": { version: "0.25.0", optional: true },
  "node_modules/@rollup/rollup-linux-x64-gnu": { version: "4.40.0", optional: true },
  "node_modules/@rollup/rollup-darwin-arm64": { version: "4.40.0", optional: true },
  "node_modules/@rollup/rollup-win32-x64-msvc": { version: "4.40.0", optional: true },
};
const entries = {
  "node_modules/express": { version: "5.1.0" },
  "node_modules/@google-cloud/storage": { version: "9.1.0" },
  ...platformEntries,
};

function check(
  packages: Record<string, unknown>,
  devDependencies?: Record<string, string>,
  extraEnv?: Record<string, string>
) {
  const cwd = mkdtempSync(join(tmpdir(), "erp-lockfile-"));
  try {
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ dependencies, devDependencies }));
    writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages }));
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", resolve("scripts/check-lockfile-sync.ts")],
      { cwd, encoding: "utf8", env: { ...process.env, LOCKFILE_BASE_REF: "", ...extraEnv } }
    );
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
  const result = check({
    "": { dependencies },
    "node_modules/express": entries["node_modules/express"],
    ...platformEntries,
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("missing node_modules/@google-cloud/storage");
});

it("rejects a missing root declaration even when the package is present transitively", () => {
  const result = check({ "": { dependencies: { express: dependencies.express } }, ...entries });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("root does not match dependencies.@google-cloud/storage");
});

it("rejects the stale Vitest pin even if every package is present", () => {
  const result = check(
    {
      "": { dependencies, devDependencies: { vitest: "4.1.10" } },
      ...entries,
      "node_modules/vitest": { version: "4.1.10" },
    },
    { vitest: "4.1.12" }
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("root does not match devDependencies.vitest (4.1.12)");
});

it("rejects a lockfile missing a required cross-platform native binary package", () => {
  const { "node_modules/@rollup/rollup-darwin-arm64": _omitted, ...incompletePlatforms } = platformEntries;
  const result = check({
    "": { dependencies },
    "node_modules/express": entries["node_modules/express"],
    "node_modules/@google-cloud/storage": entries["node_modules/@google-cloud/storage"],
    ...incompletePlatforms,
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("missing required platform package node_modules/@rollup/rollup-darwin-arm64");
});

it("rejects a >10% lockfile package drop against LOCKFILE_BASE_REF and prints removed package names", () => {
  const cwd = mkdtempSync(join(tmpdir(), "erp-lockfile-drop-"));
  try {
    const basePackages: Record<string, unknown> = { "": { dependencies }, ...entries };
    for (let i = 1; i <= 14; i++) {
      basePackages[`node_modules/dep-${i}`] = { version: "1.0.0" };
    }
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ dependencies }));
    writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: basePackages }));

    const runGit = (args: string[]) => {
      const r = spawnSync("git", args, {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    };
    runGit(["init", "-q"]);
    runGit(["add", "package.json", "package-lock.json"]);
    runGit(["commit", "-q", "-m", "base lockfile"]);

    // Drop 4 of 20 packages (20% drop > 10% threshold)
    const shrunkPackages = { ...basePackages };
    delete shrunkPackages["node_modules/dep-1"];
    delete shrunkPackages["node_modules/dep-2"];
    delete shrunkPackages["node_modules/dep-3"];
    delete shrunkPackages["node_modules/dep-4"];
    writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: shrunkPackages }));

    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", resolve("scripts/check-lockfile-sync.ts")],
      { cwd, encoding: "utf8", env: { ...process.env, LOCKFILE_BASE_REF: "HEAD" } }
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dropped by");
    expect(result.stderr).toContain("node_modules/dep-1");
    expect(result.stderr).toContain("node_modules/dep-4");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
