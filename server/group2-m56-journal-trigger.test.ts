import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import path from "path";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { PGlite } from "@electric-sql/pglite";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group2-m56-journal-trigger");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import { prisma, authenticateToken } from "./utils";
import financeRouter from "./routes/finance";
import { loadMigrationManifest } from "../scripts/verify-native-postgres-helpers";
import {
  reportJournalBalanceExceptions,
  formatJournalBalanceExceptionsCsv,
} from "../scripts/report-journal-balance-exceptions";

describe("Eighth Review Group 2: M56 AFTER INSERT Trigger & Quarantine Review", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  let financeAuth = "";
  let unauthorizedAuth = "";
  const seededExceptionIds: string[] = [];

  async function apiGet(urlPath: string, auth = financeAuth) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      headers: { Authorization: auth },
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, json };
  }

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group2-m56-journal-trigger");
    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    financeAuth = `Bearer ${jwt.sign(
      { id: adminUser.id, email: adminUser.email, name: adminUser.name, role: "Finance Manager" },
      secret,
      { expiresIn: "1h" }
    )}`;
    const fleetUser = await prisma.user.create({
      data: {
        email: `m56-no-finance-${Date.now()}@test.local`,
        name: "M56 Restricted User",
        passwordHash: "hash",
        role: "Site Engineer",
        isActive: true,
      },
    });
    unauthorizedAuth = `Bearer ${jwt.sign(
      { id: fleetUser.id, email: fleetUser.email, name: fleetUser.name, role: fleetUser.role },
      secret,
      { expiresIn: "1h" }
    )}`;

    const suffix = Date.now().toString().slice(-6);
    for (let i = 1; i <= 3; i++) {
      const je = await prisma.journalEntry.create({
        data: {
          code: `JV-M56-EXC-${suffix}-${i}`,
          entryDate: new Date(`2026-01-0${i}T00:00:00.000Z`),
          description: `Quarantined legacy entry ${i}`,
          referenceType: "LEGACY_IMPORT",
          referenceId: `leg-${suffix}-${i}`,
          status: "POSTED",
          totalDebit: 100 * i,
          totalCredit: 80 * i,
        },
      });
      await prisma.journalBalanceException.create({
        data: {
          journalEntryId: je.id,
          code: je.code,
          totalDebit: 100 * i,
          totalCredit: 80 * i,
          lineCount: i === 1 ? 0 : 2,
          detectedAt: new Date(`2026-02-0${i}T00:00:00.000Z`),
          ...(i === 3
            ? {
                resolvedAt: new Date("2026-03-01T00:00:00.000Z"),
                resolvedById: adminUser.id,
                resolutionNote: "Adjusted via correcting entry JV-FIX-3",
              }
            : {}),
        },
      });
      seededExceptionIds.push(je.id);
    }

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/finance", financeRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. [EMBEDDED POSTGRESQL — PGlite] M56 rejects POSTED insert with no lines, rejects unbalanced POSTED, commits balanced POSTED & DRAFT, and preserves exception-table exemption", async () => {
    const manifest = loadMigrationManifest();
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const m56Idx = manifest.migrations.findIndex((m) => m.id === "M56");
    expect(m56Idx).toBeGreaterThan(0);

    const pg = new PGlite();
    try {
      // Apply M1..M55 first
      for (const m of manifest.migrations.slice(0, m56Idx)) {
        const sql = fs.readFileSync(path.join(migrationsRoot, m.name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Seed accounts + one pre-M56 zero-line POSTED row (would have slipped past M55!)
      await pg.exec(`
        INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "balance", "isActive")
        VALUES
          ('m56-acc-1', '6101', 'M56 Expense', 'مصروف 56', 'EXPENSE', 'OPEX', 0, true),
          ('m56-acc-2', '2101', 'M56 Payable', 'ذمم 56', 'LIABILITY', 'CURRENT_LIABILITIES', 0, true);

        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('pre-m56-empty', 'JV-PRE-M56-EMPTY', NOW(), 'Zero-line POSTED entry before M56', 'MANUAL', 'POSTED', 0, 0, NOW());
      `);

      // Apply M56
      const m56Sql = fs.readFileSync(
        path.join(migrationsRoot, manifest.migrations[m56Idx].name, "migration.sql"),
        "utf8"
      );
      await pg.exec(m56Sql);

      // Verify M56 quarantined the pre-existing zero-line entry and added nullable resolution columns without deleting rows
      const quarantined = await pg.query<{
        journalEntryId: string;
        lineCount: number;
        resolvedAt: string | null;
        resolvedById: string | null;
        resolutionNote: string | null;
      }>(
        `SELECT "journalEntryId", "lineCount", "resolvedAt", "resolvedById", "resolutionNote"
         FROM "JournalBalanceException"
         WHERE "journalEntryId" = 'pre-m56-empty';`
      );
      expect(quarantined.rows).toHaveLength(1);
      expect(quarantined.rows[0].lineCount).toBe(0);
      expect(quarantined.rows[0].resolvedAt).toBeNull();
      expect(quarantined.rows[0].resolvedById).toBeNull();
      expect(quarantined.rows[0].resolutionNote).toBeNull();

      // (a) POSTED entry inserted with NO lines MUST be rejected at COMMIT
      let emptyPostedErr: any = null;
      try {
        await pg.exec(`
          BEGIN;
          INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
          VALUES ('m56-empty-posted', 'JV-M56-EMPTY', NOW(), 'Posted header with zero lines', 'MANUAL', 'POSTED', 0, 0, NOW());
          COMMIT;
        `);
      } catch (err) {
        emptyPostedErr = err;
        await pg.exec("ROLLBACK;").catch(() => {});
      }
      expect(emptyPostedErr).not.toBeNull();
      expect(String(emptyPostedErr?.message || emptyPostedErr)).toMatch(/Unbalanced POSTED JournalEntry/i);
      const emptyCheck = await pg.query(`SELECT id FROM "JournalEntry" WHERE id = 'm56-empty-posted';`);
      expect(emptyCheck.rows).toHaveLength(0);

      // (b) POSTED entry inserted with UNBALANCED lines MUST be rejected at COMMIT
      let unbalPostedErr: any = null;
      try {
        await pg.exec(`
          BEGIN;
          INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
          VALUES ('m56-unbal-posted', 'JV-M56-UNBAL', NOW(), 'Unbalanced posted entry', 'MANUAL', 'POSTED', 100, 40, NOW());
          INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
          VALUES
            ('m56-ul-1', 'm56-unbal-posted', 'm56-acc-1', 100, 0),
            ('m56-ul-2', 'm56-unbal-posted', 'm56-acc-2', 0, 40);
          COMMIT;
        `);
      } catch (err) {
        unbalPostedErr = err;
        await pg.exec("ROLLBACK;").catch(() => {});
      }
      expect(unbalPostedErr).not.toBeNull();
      expect(String(unbalPostedErr?.message || unbalPostedErr)).toMatch(/Unbalanced POSTED JournalEntry/i);

      // (c) Balanced POSTED entry inside a transaction MUST commit cleanly
      await pg.exec(`
        BEGIN;
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('m56-bal-posted', 'JV-M56-BAL', NOW(), 'Balanced posted entry', 'MANUAL', 'POSTED', 750, 750, NOW());
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
        VALUES
          ('m56-bl-1', 'm56-bal-posted', 'm56-acc-1', 750, 0),
          ('m56-bl-2', 'm56-bal-posted', 'm56-acc-2', 0, 750);
        COMMIT;
      `);
      expect((await pg.query(`SELECT id FROM "JournalEntry" WHERE id = 'm56-bal-posted';`)).rows).toHaveLength(1);

      // (d) DRAFT entry (with no lines) MUST commit cleanly
      await pg.exec(`
        BEGIN;
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('m56-draft-empty', 'JV-M56-DRAFT', NOW(), 'Empty draft entry', 'MANUAL', 'DRAFT', 0, 0, NOW());
        COMMIT;
      `);
      expect((await pg.query(`SELECT id FROM "JournalEntry" WHERE id = 'm56-draft-empty';`)).rows).toHaveLength(1);

      // (e) An ID already present in JournalBalanceException MUST remain exempt on POSTED insert/update
      await pg.exec(`
        BEGIN;
        INSERT INTO "JournalBalanceException" ("journalEntryId", "code", "totalDebit", "totalCredit", "lineCount", "resolutionNote")
        VALUES ('m56-exempt-id', 'JV-M56-EXEMPT', 0, 0, 0, 'Pre-approved legacy import exception');
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('m56-exempt-id', 'JV-M56-EXEMPT', NOW(), 'Exempted entry', 'MANUAL', 'POSTED', 0, 0, NOW());
        COMMIT;
      `);
      expect((await pg.query(`SELECT id FROM "JournalEntry" WHERE id = 'm56-exempt-id';`)).rows).toHaveLength(1);
    } finally {
      await pg.close();
    }
  }, 90000);

  it("2. scripts/report-journal-balance-exceptions.ts exports CSV with entry code, date, totals, difference, line count and never deletes rows", async () => {
    const beforeCount = await prisma.journalBalanceException.count();
    const rows = await reportJournalBalanceExceptions(prisma);
    const csv = formatJournalBalanceExceptionsCsv(rows);
    const afterCount = await prisma.journalBalanceException.count();

    expect(afterCount).toBe(beforeCount);
    expect(rows.length).toBeGreaterThanOrEqual(3);

    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe(
      "journalEntryId,code,entryDate,totalDebit,totalCredit,difference,lineCount,detectedAt,resolvedAt,resolvedById,resolutionNote"
    );
    const row1 = rows.find((r) => r.journalEntryId === seededExceptionIds[0])!;
    expect(row1).toBeDefined();
    expect(row1.code).toContain("JV-M56-EXC-");
    expect(row1.entryDate).toContain("2026-01-01");
    expect(row1.totalDebit).toBe(100);
    expect(row1.totalCredit).toBe(80);
    expect(row1.difference).toBe(20);
    expect(row1.lineCount).toBe(0);
    expect(csv).toContain(`${row1.journalEntryId},${row1.code},${row1.entryDate},100.00,80.00,20.00,0,`);
  });

  it("3. GET /api/finance/journal-balance-exceptions enforces finance:view and paginates with parsePagination", async () => {
    const forbidden = await apiGet("/finance/journal-balance-exceptions", unauthorizedAuth);
    expect(forbidden.status).toBe(403);

    const p1 = await apiGet("/finance/journal-balance-exceptions?limit=2");
    expect(p1.status).toBe(200);
    expect(Array.isArray(p1.json)).toBe(true);
    expect(p1.json).toHaveLength(2);
    expect(p1.headers.get("x-page-limit")).toBe("2");
    expect(Number(p1.headers.get("x-total-count"))).toBeGreaterThanOrEqual(3);
    const nextCursor = p1.headers.get("x-next-cursor");
    expect(nextCursor).toBeTruthy();

    const p2 = await apiGet(`/finance/journal-balance-exceptions?limit=2&cursor=${encodeURIComponent(nextCursor!)}`);
    expect(p2.status).toBe(200);
    expect(p2.json.length).toBeGreaterThanOrEqual(1);

    const ids1 = new Set(p1.json.map((r: any) => r.journalEntryId));
    for (const r of p2.json) {
      expect(ids1.has(r.journalEntryId)).toBe(false);
    }

    const unresolved = await apiGet("/finance/journal-balance-exceptions?status=unresolved");
    expect(unresolved.status).toBe(200);
    expect(unresolved.json.every((r: any) => r.resolvedAt === null)).toBe(true);

    const resolved = await apiGet("/finance/journal-balance-exceptions?status=resolved");
    expect(resolved.status).toBe(200);
    expect(resolved.json.length).toBeGreaterThanOrEqual(1);
    expect(resolved.json.every((r: any) => r.resolvedAt !== null && r.resolutionNote)).toBe(true);
  });
});
