import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { PGlite } from "@electric-sql/pglite";
import { Prisma } from "@prisma/client";
import { loadMigrationManifest } from "../scripts/verify-native-postgres-helpers";

const repoRoot = process.cwd();

describe("Trading Workflow Group 0 — Complete Point of Sale (POS) Removal", () => {
  it("1. Removes PosSession, PosSale, PosSaleItem, PosPayment models and all POS back-relations from Prisma schema & DMMF", () => {
    const schema = fs.readFileSync(path.join(repoRoot, "prisma", "schema.prisma"), "utf8");
    const dmmfModels = Prisma.dmmf.datamodel.models.map((m) => m.name);

    for (const removed of ["PosSession", "PosSale", "PosSaleItem", "PosPayment"]) {
      expect(schema).not.toMatch(new RegExp(`\\bmodel\\s+${removed}\\b`));
      expect(dmmfModels).not.toContain(removed);
    }

    expect(schema).not.toContain("posRefundSales");
    expect(schema).not.toContain("posSales");
    expect(schema).not.toContain("posSaleItems");
    expect(schema).not.toContain("posSessions");

    const invoiceModel = Prisma.dmmf.datamodel.models.find((m) => m.name === "FinanceInvoice")!;
    const invoiceFieldNames = invoiceModel.fields.map((f) => f.name);
    expect(invoiceFieldNames).not.toContain("posSales");
    expect(invoiceFieldNames).not.toContain("posRefundSales");
  });

  it("2. Removes POS references from zatca-queue, fiscal-documents, audit, money-field-access, seed, and reseed-role-sandbox", () => {
    const filesToCheck = [
      "server/services/zatca-queue.ts",
      "server/services/fiscal-documents.ts",
      "server/routes/audit.ts",
      "server/services/money-field-access.ts",
      "prisma/seed.ts",
      "scripts/reseed-role-sandbox.ts",
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      expect(content, rel).not.toMatch(/\b(PosSession|PosSale|PosSaleItem|PosPayment|posSession|posSale|posPayment)\b/);
    }
  });

  it("3. Retains account 1025 as an inactive control account in prisma/seed.ts and documents POS removal on 2026-12-30", () => {
    const seedSrc = fs.readFileSync(path.join(repoRoot, "prisma", "seed.ts"), "utf8");
    expect(seedSrc).toMatch(/code:\s*"1025"[\s\S]*isActive:\s*false[\s\S]*isControl:\s*true/);

    for (const docPath of [
      "README.md",
      "MIGRATION_AND_ROLLBACK_GUIDE.md",
      "docs/ERP-REVIEW-REMEDIATION.md",
      "docs/PREPRODUCTION-CHECKLIST.md",
      "docs/adr/ADR-0004-money-decimal.md",
    ]) {
      const doc = fs.readFileSync(path.join(repoRoot, docPath), "utf8");
      expect(doc, docPath).toContain("removed on purpose on 2026-12-30");
    }
  });

  it("4. [EMBEDDED POSTGRESQL — NOT NATIVE] Migration M61 refuses to drop POS tables when any table has rows and succeeds once empty", async () => {
    const manifest = loadMigrationManifest(repoRoot);
    const m61 = manifest.migrations.find((m) => m.id === "M61");
    expect(m61?.name).toBe("20270113000000_remove_pos_tables");

    const preM61 = manifest.migrations.filter((m) => m.id !== "M61");
    const m61Sql = fs.readFileSync(
      path.join(repoRoot, "prisma", "migrations", m61!.name, "migration.sql"),
      "utf8"
    );

    const pg = new PGlite();
    try {
      // Apply M1..M60 so the four POS tables exist as in a real pre-M61 database
      for (const mig of preM61) {
        const sql = fs.readFileSync(
          path.join(repoRoot, "prisma", "migrations", mig.name, "migration.sql"),
          "utf8"
        );
        await pg.exec(sql);
      }

      // Insert a warehouse + one PosSession + one PosSale row
      await pg.exec(`
        INSERT INTO "Warehouse" (id, code, name, "createdAt", "updatedAt")
        VALUES ('wh-pos-guard', 'WH-POS-GUARD', 'Guard Warehouse', NOW(), NOW());

        INSERT INTO "PosSession" (id, code, "warehouseId", "cashierName", "createdAt", "updatedAt")
        VALUES ('pos-sess-1', 'POS-S-001', 'wh-pos-guard', 'Test Cashier', NOW(), NOW());

        INSERT INTO "PosSale" (id, code, "sessionId", "warehouseId", "cashierName", subtotal, "grossTotal", "totalPaid", "createdAt", "updatedAt")
        VALUES ('pos-sale-1', 'POS-SALE-001', 'pos-sess-1', 'wh-pos-guard', 'Test Cashier', 100, 115, 115, NOW(), NOW());
      `);

      // M61 MUST refuse and report exact per-table row counts
      await expect(pg.exec(m61Sql)).rejects.toThrow(
        /PosSession=1,\s*PosSale=1,\s*PosSaleItem=0,\s*PosPayment=0/
      );

      // All four tables must still exist untouched after refusal
      const tablesAfterRefusal = await pg.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('PosSession', 'PosSale', 'PosSaleItem', 'PosPayment') ORDER BY tablename;`
      );
      expect(tablesAfterRefusal.rows.map((r) => r.tablename)).toEqual([
        "PosPayment",
        "PosSale",
        "PosSaleItem",
        "PosSession",
      ]);

      // Clear the rows -> M61 now succeeds and drops all four tables
      await pg.exec(`DELETE FROM "PosSale"; DELETE FROM "PosSession";`);
      await pg.exec(m61Sql);

      const tablesAfterDrop = await pg.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('PosSession', 'PosSale', 'PosSaleItem', 'PosPayment');`
      );
      expect(tablesAfterDrop.rows).toEqual([]);

      // Idempotent re-run succeeds without error
      await expect(pg.exec(m61Sql)).resolves.toBeDefined();
    } finally {
      await pg.close();
    }
  }, 60000);
});
