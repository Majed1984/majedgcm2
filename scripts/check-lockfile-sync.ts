// Runs before npm ci, so only Node built-ins are available.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const REQUIRED_PLATFORM_PACKAGES = [
  "node_modules/@esbuild/linux-x64",
  "node_modules/@rollup/rollup-linux-x64-gnu",
  "node_modules/@rollup/rollup-darwin-arm64",
  "node_modules/@rollup/rollup-win32-x64-msvc",
] as const;

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
if (!packages?.[""]) throw new Error("Missing package-lock.json root package");

for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
  for (const [name, spec] of Object.entries(manifest[group] ?? {})) {
    if (packages[""][group]?.[name] !== spec) {
      console.error(`package-lock.json root does not match ${group}.${name} (${spec})`);
      process.exitCode = 1;
    }
    if (!packages[`node_modules/${name}`]) {
      console.error(`package-lock.json is missing node_modules/${name}`);
      process.exitCode = 1;
    }
  }
}

for (const pkgPath of REQUIRED_PLATFORM_PACKAGES) {
  if (!packages[pkgPath]) {
    console.error(`package-lock.json is missing required platform package ${pkgPath}`);
    process.exitCode = 1;
  }
}

const baseRef = process.env.LOCKFILE_BASE_REF?.trim();
if (baseRef) {
  let baseRaw: string;
  try {
    baseRaw = execFileSync("git", ["show", `${baseRef}:package-lock.json`], {
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });
  } catch (err: any) {
    console.error(`Failed to read base lockfile from git ref ${baseRef}: ${err?.message || err}`);
    process.exitCode = 1;
    baseRaw = "";
  }

  if (baseRaw) {
    const baseLock = JSON.parse(baseRaw);
    const basePackages: Record<string, unknown> = baseLock?.packages ?? {};
    const baseKeys = Object.keys(basePackages).filter((k) => k !== "");
    const currentKeys = new Set(Object.keys(packages).filter((k) => k !== ""));
    const dropRatio = baseKeys.length > 0 ? (baseKeys.length - currentKeys.size) / baseKeys.length : 0;

    if (dropRatio > 0.1) {
      const removed = baseKeys.filter((k) => !currentKeys.has(k)).sort();
      console.error(
        `package-lock.json package count dropped by ${(dropRatio * 100).toFixed(1)}% ` +
          `(${baseKeys.length} -> ${currentKeys.size}) against ${baseRef}. Removed packages (${removed.length}):\n` +
          removed.join("\n")
      );
      process.exitCode = 1;
    }
  }
}
