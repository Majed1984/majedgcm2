import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { PGlite } from "@electric-sql/pglite";
import { prisma, withSerializableTransaction } from "./utils";
import { postJournalEntry, JournalPostingError } from "./services/journal-posting";
import { loadMigrationManifest } from "../scripts/verify-native-postgres-helpers";

function collectServerTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "generated" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectServerTsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("Seventh Review Group 3: Unified Journal Posting & M55 PostgreSQL Balance Trigger", () => {
  const tag = `G3JP-${Date.now()}`;
  let actorId = "";
  let debitAccId = "";
  let creditAccId = "";
  let inactiveAccId = "";
  let controlAccId = "";
  let lockedFyId = "";

  beforeAll(async () => {
    const actor = await prisma.user.create({
      data: {
        email: `${tag.toLowerCase()}@erp.local`,
        passwordHash: "not-a-login-hash",
        name: "Group3 Posting Tester",
        role: "Finance Manager",
        isActive: true,
      },
    });
    actorId = actor.id;

    const debitAcc = await prisma.account.create({
      data: {
        code: `6901-${tag.slice(-4)}`,
        name: "Group3 Test Expense",
        nameAr: "مصروف اختبار المجموعة ٣",
        type: "EXPENSE",
        category: "OPEX",
        balance: 0,
        isActive: true,
      },
    });
    debitAccId = debitAcc.id;

    const creditAcc = await prisma.account.create({
      data: {
        code: `2901-${tag.slice(-4)}`,
        name: "Group3 Test Liability",
        nameAr: "التزام اختبار المجموعة ٣",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 0,
        isActive: true,
      },
    });
    creditAccId = creditAcc.id;

    const inactiveAcc = await prisma.account.create({
      data: {
        code: `6902-${tag.slice(-4)}`,
        name: "Group3 Inactive Expense",
        nameAr: "مصروف غير نشط",
        type: "EXPENSE",
        category: "OPEX",
        balance: 0,
        isActive: false,
      },
    });
    inactiveAccId = inactiveAcc.id;

    const controlAcc = await prisma.account.create({
      data: {
        code: `1299-${tag.slice(-4)}`,
        name: "Group3 Test Control",
        nameAr: "حساب مراقبة اختباري",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 0,
        isActive: true,
        isControl: true,
      },
    });
    controlAccId = controlAcc.id;

    // Create a locked fiscal period in 2019 to test closed-period enforcement
    const fy = await prisma.fiscalYear.create({
      data: {
        code: `FY2019-${tag.slice(-5)}`,
        name: "Locked Historical Test Year 2019",
        startDate: new Date("2019-01-01T00:00:00.000Z"),
        endDate: new Date("2019-12-31T23:59:59.999Z"),
        status: "OPEN",
        periods: {
          create: [
            {
              periodNumber: 1,
              name: "2019-01",
              startDate: new Date("2019-01-01T00:00:00.000Z"),
              endDate: new Date("2019-01-31T23:59:59.999Z"),
              isLocked: true,
              lockedBy: "Test Harness",
              lockedAt: new Date(),
            },
          ],
        },
      },
    });
    lockedFyId = fy.id;
  });

  afterAll(async () => {
    await prisma.journalEntryLine.deleteMany({
      where: { journalEntry: { code: { startsWith: `JV-${tag}` } } },
    });
    await prisma.journalEntry.deleteMany({
      where: { code: { startsWith: `JV-${tag}` } },
    });
    await prisma.auditLog.deleteMany({
      where: { actorId },
    });
    if (lockedFyId) {
      await prisma.accountingPeriod.deleteMany({ where: { fiscalYearId: lockedFyId } });
      await prisma.fiscalYear.delete({ where: { id: lockedFyId } }).catch(() => {});
    }
    for (const id of [debitAccId, creditAccId, inactiveAccId, controlAccId]) {
      if (id) await prisma.account.delete({ where: { id } }).catch(() => {});
    }
    if (actorId) await prisma.user.delete({ where: { id: actorId } }).catch(() => {});
  });

  it("1. Source-scan guard: only server/services/journal-posting.ts calls journalEntry.create", () => {
    const serverRoot = path.join(process.cwd(), "server");
    const files = collectServerTsFiles(serverRoot);
    const offenders: string[] = [];

    for (const file of files) {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
      const content = fs.readFileSync(file, "utf8");
      if (/journalEntry\.create\s*\(/.test(content) && rel !== "server/services/journal-posting.ts") {
        offenders.push(rel);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("2. Posts balanced journal entry, derives header totals, updates Account.balance, and writes AuditLog with actorId", async () => {
    const code = `JV-${tag}-BAL`;
    const entry = await withSerializableTransaction(async (tx) => {
      return postJournalEntry(tx, {
        code,
        entryDate: new Date("2026-06-15T12:00:00.000Z"),
        description: "Balanced accrual test",
        referenceType: "TEST_BALANCED",
        referenceId: `${tag}-1`,
        lines: [
          { accountId: debitAccId, debit: 123.454, credit: 0, description: "Debit expense" },
          { accountId: creditAccId, debit: 0, credit: 123.454, description: "Credit liability" },
        ],
        actor: { id: actorId, email: `${tag.toLowerCase()}@erp.local`, role: "Finance Manager" },
      });
    });

    expect(entry.code).toBe(code);
    expect(entry.totalDebit).toBe(123.45);
    expect(entry.totalCredit).toBe(123.45);
    expect(entry.lines).toHaveLength(2);

    const [afterDebit, afterCredit, audit] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: debitAccId } }),
      prisma.account.findUniqueOrThrow({ where: { id: creditAccId } }),
      prisma.auditLog.findFirst({ where: { entity: "JournalEntry", entityId: entry.id } }),
    ]);

    expect(afterDebit.balance).toBe(123.45);
    expect(afterCredit.balance).toBe(123.45);
    expect(audit).not.toBeNull();
    expect(audit?.actorId).toBe(actorId);
  });

  it("3. Rejects unbalanced journal entries with HTTP 409 and rolls back atomically", async () => {
    const beforeDebit = (await prisma.account.findUniqueOrThrow({ where: { id: debitAccId } })).balance;
    let caught: any = null;
    try {
      await withSerializableTransaction(async (tx) => {
        await postJournalEntry(tx, {
          code: `JV-${tag}-UNBAL`,
          entryDate: new Date("2026-06-15T12:00:00.000Z"),
          description: "Unbalanced entry must fail",
          referenceType: "TEST_UNBALANCED",
          referenceId: `${tag}-2`,
          lines: [
            { accountId: debitAccId, debit: 500, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 499.9 },
          ],
          actor: { id: actorId },
        });
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(JournalPostingError);
    expect(caught.httpStatus).toBe(409);
    expect(caught.code).toBe("UNBALANCED_JOURNAL_ENTRY");
    expect(await prisma.journalEntry.findUnique({ where: { code: `JV-${tag}-UNBAL` } })).toBeNull();
    expect((await prisma.account.findUniqueOrThrow({ where: { id: debitAccId } })).balance).toBe(beforeDebit);
  });

  it("4. Rejects negative lines, zero-only lines, dual-sided lines, unknown/inactive/control accounts, and locked periods", async () => {
    // Negative amount
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-NEG`,
          description: "Negative line",
          referenceType: "TEST_VALIDATION",
          lines: [
            { accountId: debitAccId, debit: -10, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: -10 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "NEGATIVE_JOURNAL_LINE" });

    // Zero-only line
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-ZERO`,
          description: "Zero line",
          referenceType: "TEST_VALIDATION",
          lines: [
            { accountId: debitAccId, debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
            { accountId: debitAccId, debit: 0, credit: 0 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "ZERO_JOURNAL_LINE" });

    // Dual-sided line
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-DUAL`,
          description: "Dual-sided line",
          referenceType: "TEST_VALIDATION",
          lines: [
            { accountId: debitAccId, debit: 100, credit: 50 },
            { accountId: creditAccId, debit: 0, credit: 50 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "DUAL_SIDED_JOURNAL_LINE" });

    // Unknown account
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-UNK`,
          description: "Unknown account",
          referenceType: "TEST_VALIDATION",
          lines: [
            { accountId: "non-existent-account-id", debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "ACCOUNT_NOT_FOUND" });

    // Inactive account
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-INACT`,
          description: "Inactive account",
          referenceType: "TEST_VALIDATION",
          lines: [
            { accountId: inactiveAccId, debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "ACCOUNT_INACTIVE" });

    // Control account with forbidControlAccounts
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-CTRL`,
          description: "Control account blocked",
          referenceType: "TEST_VALIDATION",
          forbidControlAccounts: true,
          lines: [
            { accountId: controlAccId, debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "CONTROL_ACCOUNT_MANUAL_POSTING_BLOCKED" });

    // Locked accounting period
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-LOCK`,
          entryDate: new Date("2019-01-15T12:00:00.000Z"),
          description: "Closed period posting",
          referenceType: "TEST_VALIDATION",
          lines: [
            { accountId: debitAccId, debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 423 });
  });

  it("5. [EMBEDDED POSTGRESQL — PGlite] M55 deferred constraint trigger rejects unbalanced POSTED commits, allows balanced POSTED & unbalanced DRAFT, and quarantines legacy unbalanced rows", async () => {
    const manifest = loadMigrationManifest();
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const pg = new PGlite();

    try {
      // Apply M1..M54 first
      const m55Idx = manifest.migrations.findIndex((m) => m.id === "M55");
      expect(m55Idx).toBeGreaterThan(0);
      const m1ToM54 = manifest.migrations.slice(0, m55Idx);
      const m55AndLater = manifest.migrations.slice(m55Idx);

      for (const m of m1ToM54) {
        const sql = fs.readFileSync(path.join(migrationsRoot, m.name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Seed accounts + one legacy pre-existing unbalanced POSTED entry BEFORE M55 runs
      await pg.exec(`
        INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "balance", "isActive")
        VALUES
          ('pg-acc-1', '6100', 'Test Expense', 'مصروف اختباري', 'EXPENSE', 'OPEX', 0, true),
          ('pg-acc-2', '2100', 'Test Payable', 'ذمم اختبارية', 'LIABILITY', 'CURRENT_LIABILITIES', 0, true);

        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('legacy-unbal-1', 'JV-LEGACY-UNBAL', NOW(), 'Historical pre-M55 unbalanced row', 'MANUAL', 'POSTED', 100, 90, NOW());

        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
        VALUES
          ('legacy-ln-1', 'legacy-unbal-1', 'pg-acc-1', 100, 0),
          ('legacy-ln-2', 'legacy-unbal-1', 'pg-acc-2', 0, 90);
      `);

      // Apply M55..M56 — must succeed without failing on the pre-existing unbalanced row
      for (const m of m55AndLater) {
        const sql = fs.readFileSync(path.join(migrationsRoot, m.name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Verify pre-existing row was recorded in JournalBalanceException
      const excRes = await pg.query<{ journalEntryId: string; totalDebit: number; totalCredit: number }>(
        `SELECT "journalEntryId", "totalDebit", "totalCredit" FROM "JournalBalanceException" WHERE "journalEntryId" = 'legacy-unbal-1';`
      );
      expect(excRes.rows).toHaveLength(1);
      expect(excRes.rows[0].totalDebit).toBe(100);
      expect(excRes.rows[0].totalCredit).toBe(90);

      // (a) Unbalanced POSTED entry via raw SQL MUST fail on COMMIT (ERRCODE 23514)
      let unbalancedError: any = null;
      try {
        await pg.exec(`
          BEGIN;
          INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
          VALUES ('bad-posted-1', 'JV-BAD-001', NOW(), 'Unbalanced raw SQL entry', 'MANUAL', 'POSTED', 250, 200, NOW());
          INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
          VALUES
            ('bad-ln-1', 'bad-posted-1', 'pg-acc-1', 250, 0),
            ('bad-ln-2', 'bad-posted-1', 'pg-acc-2', 0, 200);
          COMMIT;
        `);
      } catch (err) {
        unbalancedError = err;
        await pg.exec("ROLLBACK;").catch(() => {});
      }
      expect(unbalancedError).not.toBeNull();
      expect(String(unbalancedError?.message || unbalancedError)).toMatch(/Unbalanced POSTED JournalEntry/i);
      const badRow = await pg.query(`SELECT id FROM "JournalEntry" WHERE id = 'bad-posted-1';`);
      expect(badRow.rows).toHaveLength(0);

      // (b) Balanced POSTED entry inside a transaction MUST commit cleanly (deferred until commit)
      await pg.exec(`
        BEGIN;
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('good-posted-1', 'JV-GOOD-001', NOW(), 'Balanced raw SQL entry', 'MANUAL', 'POSTED', 500, 500, NOW());
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
        VALUES ('good-ln-1', 'good-posted-1', 'pg-acc-1', 500, 0);
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
        VALUES ('good-ln-2', 'good-posted-1', 'pg-acc-2', 0, 500);
        COMMIT;
      `);
      const goodRow = await pg.query(`SELECT id FROM "JournalEntry" WHERE id = 'good-posted-1';`);
      expect(goodRow.rows).toHaveLength(1);

      // (c) Deleting one line of a POSTED entry MUST fail on COMMIT
      let deleteError: any = null;
      try {
        await pg.exec(`
          BEGIN;
          DELETE FROM "JournalEntryLine" WHERE id = 'good-ln-2';
          COMMIT;
        `);
      } catch (err) {
        deleteError = err;
        await pg.exec("ROLLBACK;").catch(() => {});
      }
      expect(deleteError).not.toBeNull();
      expect(String(deleteError?.message || deleteError)).toMatch(/Unbalanced POSTED JournalEntry/i);

      // (d) Unbalanced DRAFT entry MUST succeed (non-POSTED skipped),
      //     but promoting it to POSTED without balancing MUST fail on COMMIT
      await pg.exec(`
        BEGIN;
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('draft-unbal-1', 'JV-DRAFT-UNBAL', NOW(), 'Unbalanced draft entry', 'MANUAL', 'DRAFT', 300, 100, NOW());
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
        VALUES
          ('draft-ln-1', 'draft-unbal-1', 'pg-acc-1', 300, 0),
          ('draft-ln-2', 'draft-unbal-1', 'pg-acc-2', 0, 100);
        COMMIT;
      `);
      let promoteError: any = null;
      try {
        await pg.exec(`
          BEGIN;
          UPDATE "JournalEntry" SET "status" = 'POSTED' WHERE id = 'draft-unbal-1';
          COMMIT;
        `);
      } catch (err) {
        promoteError = err;
        await pg.exec("ROLLBACK;").catch(() => {});
      }
      expect(promoteError).not.toBeNull();
      expect(String(promoteError?.message || promoteError)).toMatch(/Unbalanced POSTED JournalEntry/i);
    } finally {
      await pg.close();
    }
  }, 90000);

  it("6. Eighth Review Group 3: requires referenceType at compile-time and runtime, and removes unused applyAccountDelta helpers", async () => {
    // Compile-time check: omitting referenceType MUST fail typechecking (`npm run lint` / `tsc --noEmit`)
    await expect(
      withSerializableTransaction((tx) =>
        // @ts-expect-error referenceType is required in PostJournalEntryInput
        postJournalEntry(tx, {
          code: `JV-${tag}-NOREF`,
          description: "Missing referenceType must fail",
          lines: [
            { accountId: debitAccId, debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "MISSING_REFERENCE_TYPE" });

    // Runtime check: blank whitespace referenceType is rejected
    await expect(
      withSerializableTransaction((tx) =>
        postJournalEntry(tx, {
          code: `JV-${tag}-BLANKREF`,
          description: "Blank referenceType must fail",
          referenceType: "   ",
          lines: [
            { accountId: debitAccId, debit: 100, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        })
      )
    ).rejects.toMatchObject({ httpStatus: 400, code: "MISSING_REFERENCE_TYPE" });

    // Dead-code removal guard: unused applyAccountDelta helpers must stay removed
    const manpowerSvc = fs.readFileSync(
      path.join(process.cwd(), "server/modules/manpower/manpower-enterprise.service.ts"),
      "utf8"
    );
    const fleetSvc = fs.readFileSync(
      path.join(process.cwd(), "server/modules/fleet/fleet-accounting.service.ts"),
      "utf8"
    );
    expect(manpowerSvc).not.toMatch(/\bapplyAccountDelta\b/);
    expect(fleetSvc).not.toMatch(/\bapplyAccountDelta\b/);
  });
});
