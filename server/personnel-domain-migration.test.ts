import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";

describe("Personnel classification migration", () => {
  it("preserves every legacy identity and amount without guessing its department", async () => {
    const pg = new PGlite();
    try {
      const root = path.join(process.cwd(), "prisma/migrations");
      const migrations = fs.readdirSync(root).filter(n => fs.existsSync(path.join(root, n, "migration.sql"))).sort();
      const forward = "20261201000000_personnel_domain_hr_review";
      for (const migration of migrations.filter(n => n < forward)) {
        await pg.exec(fs.readFileSync(path.join(root, migration, "migration.sql"), "utf8"));
      }
      await pg.exec(`INSERT INTO "Worker" (id, code, first_name, last_name, full_name, "updatedAt", "employmentType", hourly_rate, base_salary)
        VALUES ('legacy-hourly', 'L1', 'Hourly', 'Worker', 'Hourly Worker', NOW(), 'FREELANCER', 35, 0),
               ('legacy-salaried', 'L2', 'Company', 'Engineer', 'Company Engineer', NOW(), 'EMPLOYEE', 0, 9000);`);
      await pg.exec(fs.readFileSync(path.join(root, forward, "migration.sql"), "utf8"));
      const result = await pg.query<{ id: string; personnelDomain: string | null; amount: string }>(
        `SELECT id, "personnelDomain", (hourly_rate + base_salary)::text AS amount FROM "Worker" ORDER BY id`);
      expect(result.rows.map(r => [r.id, r.personnelDomain, Number(r.amount)])).toEqual([
        ["legacy-hourly", null, 35], ["legacy-salaried", null, 9000],
      ]);
      await expect(pg.exec(`UPDATE "Worker" SET "personnelDomain" = 'AUTO' WHERE id='legacy-hourly'`)).rejects.toThrow();
      await pg.exec(`UPDATE "Worker" SET "personnelDomain" = 'MANPOWER_WORKER' WHERE id='legacy-hourly';
        UPDATE "Worker" SET "personnelDomain" = 'COMPANY_EMPLOYEE' WHERE id='legacy-salaried';`);
      const reviewed = await pg.query(`SELECT id FROM "Worker" WHERE "personnelDomain" IS NULL`);
      expect(reviewed.rows).toHaveLength(0);
    } finally {
      await pg.close();
    }
  }, 60000);
});
