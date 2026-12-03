/** Fresh, suite-owned SQLite fixtures. No production/development seed data is reused. */
import {gosiFixture,seedPayrollPolicyFixtures} from "./test-payroll-policy";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export function createIsolatedTestDatabase(label: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `gcm-${label}-`));
  const previousUrl = process.env.DATABASE_URL;
  const schema = fs.readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");
  if (!/provider\s*=\s*"sqlite"/.test(schema)) throw new Error("Isolated fixture requires the development SQLite schema");
  const schemaPath = path.join(dir, "schema.prisma");
  fs.writeFileSync(schemaPath, schema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, 'url = env("DATABASE_URL")'));
  process.env.DATABASE_URL = `file:${path.join(dir, "fixture.db")}`;
  try {
    execFileSync(path.join(process.cwd(), "node_modules/.bin/prisma"), ["db", "push", "--skip-generate", "--schema", schemaPath], { env: process.env, stdio: "pipe" });
  } catch (error) {
    if (previousUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousUrl;
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return { cleanup() {
    if (previousUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousUrl;
    fs.rmSync(dir, { recursive: true, force: true });
  }};
}

export async function seedOwnedWorkflowFixtures(db: any, label: string, personnelDomain = "MANPOWER_WORKER") {
  await seedPayrollPolicyFixtures(db);
  for (const role of ["Admin", "HR / Payroll", "Viewer", "Finance Manager"]) {
    await db.user.create({ data: { email: `${label}.${role.replace(/\W/g, "").toLowerCase()}@fixture.invalid`, name: `${label} ${role}`, role, passwordHash: "fixture-not-for-login", isActive: true } });
  }
  const client = await db.client.create({ data: { code: `${label}-BASE-CLI`, name: `${label} fixture client`, status: "ACTIVE" } });
  const contract = await db.contract.create({ data: { code: `${label}-BASE-CON`, title: `${label} fixture contract`, clientId: client.id, value: 100000, status: "ACTIVE" } });
  await db.manpowerRequirement.create({ data: { code: `${label}-BASE-REQ`, client_id: client.id, contract_id: contract.id, request_title: "Fixture workforce requirement", request_date: new Date(), required_start_date: new Date(), requested_by: "Admin", status: "ACTIVE" } });
  await db.worker.create({ data: { ...gosiFixture(), code: `${label}-BASE-WRK`, personnelDomain, first_name: "Fixture", last_name: label, full_name: `Fixture ${label}`, status: "ACTIVE" } });
}
