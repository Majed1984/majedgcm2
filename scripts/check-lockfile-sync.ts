// Runs before npm ci, so only Node built-ins are available.
import { readFileSync } from "node:fs";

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
