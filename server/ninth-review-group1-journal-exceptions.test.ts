import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import path from "path";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { spawnSync } from "child_process";
import { PGlite } from "@electric-sql/pglite";

const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("ninth-review-group1-journal-exceptions");
});

import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import { prisma, authenticateToken } from "./utils";
import financeRouter from "./routes/finance";
import cronRouter from "./routes/cron";
import { loadMigrationManifest } from "../scripts/verify-native-postgres-helpers";

describe("Ninth Review Group 1: Resolve/Reopen Quarantined Journal Entries, M57 Trigger, Aging Report & Cron", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const cronSecret = "test-cron-secret-ninth-review-group1-32chars";
  let prevCronSecret: string | undefined;

  let adminUser: { id: string; email: string; name: string; role: string };
  let financeApproverA: { id: string; email: string; name: string; role: string };
  let financeApproverB: { id: string; email: string; name: string; role: string };
  let collectorUser: { id: string; email: string; name: string; role: string };

  let adminAuth = "";
  let approverAAuth = "";
  let approverBAuth = "";
  let noApproveAuth = "";

  let debitAccId = "";
  let creditAccId = "";

  async function apiReq(
    method: string,
    urlPath: string,
    options: { auth?: string; body?: unknown; headers?: Record<string, string> } = {}
  ) {
    const headers: Record<string, string> = {
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.auth ? { Authorization: options.auth } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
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
    prevCronSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = cronSecret;

    await seedOwnedWorkflowFixtures(prisma, "ninth-review-group1-journal-exceptions");

    const seededAdmin = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    adminUser = { id: seededAdmin.id, email: seededAdmin.email, name: seededAdmin.name, role: "Admin" };
    adminAuth = `Bearer ${jwt.sign(adminUser, secret, { expiresIn: "1h" })}`;

    const suffix = Date.now().toString().slice(-6);
    const fmA = await prisma.user.create({
      data: {
        email: `fm-a-${suffix}@test.local`,
        name: "Finance Approver A",
        passwordHash: "hash",
        role: "Finance Manager",
        isActive: true,
      },
    });
    financeApproverA = { id: fmA.id, email: fmA.email, name: fmA.name, role: fmA.role };
    approverAAuth = `Bearer ${jwt.sign(financeApproverA, secret, { expiresIn: "1h" })}`;

    const fmB = await prisma.user.create({
      data: {
        email: `fm-b-${suffix}@test.local`,
        name: "Finance Approver B",
        passwordHash: "hash",
        role: "Finance Manager",
        isActive: true,
      },
    });
    financeApproverB = { id: fmB.id, email: fmB.email, name: fmB.name, role: fmB.role };
    approverBAuth = `Bearer ${jwt.sign(financeApproverB, secret, { expiresIn: "1h" })}`;

    const col = await prisma.user.create({
      data: {
        email: `collector-${suffix}@test.local`,
        name: "Collector Without Approve",
        passwordHash: "hash",
        role: "Collector",
        isActive: true,
      },
    });
    collectorUser = { id: col.id, email: col.email, name: col.name, role: col.role };
    noApproveAuth = `Bearer ${jwt.sign(collectorUser, secret, { expiresIn: "1h" })}`;

    const acc1 = await prisma.account.create({
      data: {
        code: `6951-${suffix}`,
        name: "M57 Test Expense",
        nameAr: "مصروف 57",
        type: "EXPENSE",
        category: "OPEX",
        balance: 0,
        isActive: true,
      },
    });
    const acc2 = await prisma.account.create({
      data: {
        code: `2951-${suffix}`,
        name: "M57 Test Payable",
        nameAr: "ذمم 57",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 0,
        isActive: true,
      },
    });
    debitAccId = acc1.id;
    creditAccId = acc2.id;

    const app = express();
    app.use(express.json());
    app.use("/api/cron", cronRouter);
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
    if (prevCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = prevCronSecret;
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("1. [EMBEDDED POSTGRESQL — PGlite] M57 enforces balance once resolvedAt IS NOT NULL, keeps unresolved exempt, and restores exemption on reopen", async () => {
    const manifest = loadMigrationManifest();
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const m55Idx = manifest.migrations.findIndex((m) => m.id === "M55");
    const m57Idx = manifest.migrations.findIndex((m) => m.id === "M57");
    expect(m55Idx).toBeGreaterThan(0);
    expect(m57Idx).toBeGreaterThan(m55Idx);

    const pg = new PGlite();
    try {
      // Apply M1..M54
      for (const m of manifest.migrations.slice(0, m55Idx)) {
        const sql = fs.readFileSync(path.join(migrationsRoot, m.name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Seed accounts + one pre-existing unbalanced POSTED entry before M55..M57
      await pg.exec(`
        INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "balance", "isActive")
        VALUES
          ('m57-acc-1', '6107', 'M57 Expense', 'مصروف 57', 'EXPENSE', 'OPEX', 0, true),
          ('m57-acc-2', '2107', 'M57 Payable', 'ذمم 57', 'LIABILITY', 'CURRENT_LIABILITIES', 0, true);

        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('m57-legacy-unbal', 'JV-M57-LEGACY', NOW(), 'Historical unbalanced entry', 'MANUAL', 'POSTED', 500, 300, NOW());

        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit")
        VALUES
          ('m57-ln-1', 'm57-legacy-unbal', 'm57-acc-1', 500, 0),
          ('m57-ln-2', 'm57-legacy-unbal', 'm57-acc-2', 0, 300);
      `);

      // Apply M55..M57
      for (const m of manifest.migrations.slice(m55Idx)) {
        const sql = fs.readFileSync(path.join(migrationsRoot, m.name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Verify existing triggers were NOT dropped by M57
      const triggers = await pg.query<{ tgname: string }>(
        `SELECT tgname FROM pg_trigger WHERE tgname IN (
          'trg_enforce_posted_journal_balance',
          'trg_enforce_posted_journal_status_balance',
          'trg_enforce_posted_journal_insert_balance'
        ) ORDER BY tgname;`
      );
      expect(triggers.rows.map((r) => r.tgname)).toEqual([
        "trg_enforce_posted_journal_balance",
        "trg_enforce_posted_journal_insert_balance",
        "trg_enforce_posted_journal_status_balance",
      ]);

      // (a) While unresolved (resolvedAt IS NULL), the quarantined entry remains exempt from the trigger
      await pg.exec(`
        BEGIN;
        UPDATE "JournalEntryLine" SET "credit" = 350 WHERE "id" = 'm57-ln-2';
        COMMIT;
      `);
      const stillUnbal = await pg.query<{ credit: number }>(
        `SELECT "credit" FROM "JournalEntryLine" WHERE "id" = 'm57-ln-2';`
      );
      expect(stillUnbal.rows[0].credit).toBe(350);

      // (b) Balance the entry and mark the exception resolved (resolvedAt IS NOT NULL)
      await pg.exec(`
        BEGIN;
        UPDATE "JournalEntryLine" SET "credit" = 500 WHERE "id" = 'm57-ln-2';
        UPDATE "JournalBalanceException"
        SET "resolvedAt" = NOW(), "resolvedById" = 'approver-1', "resolutionNote" = 'Corrected line credit to 500'
        WHERE "journalEntryId" = 'm57-legacy-unbal';
        COMMIT;
      `);

      // (c) After resolution, an unbalanced edit to the lines of that entry MUST be rejected at COMMIT
      let rejectedAfterResolve: any = null;
      try {
        await pg.exec(`
          BEGIN;
          UPDATE "JournalEntryLine" SET "credit" = 400 WHERE "id" = 'm57-ln-2';
          COMMIT;
        `);
      } catch (err) {
        rejectedAfterResolve = err;
        await pg.exec("ROLLBACK;").catch(() => {});
      }
      expect(rejectedAfterResolve).not.toBeNull();
      expect(String(rejectedAfterResolve?.message || rejectedAfterResolve)).toMatch(
        /Unbalanced POSTED JournalEntry/i
      );

      // Verify line stayed balanced at 500
      const afterReject = await pg.query<{ credit: number }>(
        `SELECT "credit" FROM "JournalEntryLine" WHERE "id" = 'm57-ln-2';`
      );
      expect(afterReject.rows[0].credit).toBe(500);

      // (d) Reopening (clearing resolvedAt to NULL) restores the exemption
      await pg.exec(`
        BEGIN;
        UPDATE "JournalBalanceException"
        SET "resolvedAt" = NULL, "resolvedById" = NULL, "resolutionNote" = NULL
        WHERE "journalEntryId" = 'm57-legacy-unbal';
        UPDATE "JournalEntryLine" SET "credit" = 450 WHERE "id" = 'm57-ln-2';
        COMMIT;
      `);
      const afterReopen = await pg.query<{ credit: number }>(
        `SELECT "credit" FROM "JournalEntryLine" WHERE "id" = 'm57-ln-2';`
      );
      expect(afterReopen.rows[0].credit).toBe(450);
    } finally {
      await pg.close();
    }
  }, 90000);

  it("2. POST /resolve enforces finance:approve, SoD, unknown-creator Admin rule, strict Zod note, 409 on unbalanced/duplicate, and writes AuditLog", async () => {
    const suffix = Date.now().toString().slice(-6);

    // Seed Case A: still-unbalanced POSTED entry created by financeApproverA
    const jeUnbal = await prisma.journalEntry.create({
      data: {
        code: `JV-N9-UNBAL-${suffix}`,
        entryDate: new Date("2026-01-10T00:00:00.000Z"),
        description: "Still unbalanced quarantined entry",
        referenceType: "LEGACY_IMPORT",
        referenceId: `n9-unbal-${suffix}`,
        status: "POSTED",
        totalDebit: 500,
        totalCredit: 400,
        lines: {
          create: [
            { accountId: debitAccId, debit: 500, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 400 },
          ],
        },
      },
    });
    await prisma.auditLog.create({
      data: {
        code: `AUD-N9-CREATE-A-${suffix}`,
        actorId: financeApproverA.id,
        action: "CREATE",
        entity: "JournalEntry",
        entityId: jeUnbal.id,
        details: "Created journal entry",
      },
    });
    await prisma.journalBalanceException.create({
      data: {
        journalEntryId: jeUnbal.id,
        code: jeUnbal.code,
        totalDebit: 500,
        totalCredit: 400,
        lineCount: 2,
        detectedAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000),
      },
    });

    // Seed Case B: reversed entry created by financeApproverA
    const jeReversed = await prisma.journalEntry.create({
      data: {
        code: `JV-N9-REV-${suffix}`,
        entryDate: new Date("2026-01-11T00:00:00.000Z"),
        description: "Reversed quarantined entry",
        referenceType: "LEGACY_IMPORT",
        referenceId: `n9-rev-${suffix}`,
        status: "REVERSED",
        totalDebit: 200,
        totalCredit: 100,
        lines: {
          create: [
            { accountId: debitAccId, debit: 200, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 100 },
          ],
        },
      },
    });
    await prisma.auditLog.create({
      data: {
        code: `AUD-N9-CREATE-B-${suffix}`,
        actorId: financeApproverA.id,
        action: "CREATE",
        entity: "JournalEntry",
        entityId: jeReversed.id,
        details: "Created reversed journal entry",
      },
    });
    await prisma.journalBalanceException.create({
      data: {
        journalEntryId: jeReversed.id,
        code: jeReversed.code,
        totalDebit: 200,
        totalCredit: 100,
        lineCount: 2,
        detectedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      },
    });

    // Seed Case C: now-balanced POSTED entry with UNKNOWN creator
    const jeUnknownCreator = await prisma.journalEntry.create({
      data: {
        code: `JV-N9-UNK-${suffix}`,
        entryDate: new Date("2026-01-12T00:00:00.000Z"),
        description: "Balanced entry with unknown creator",
        referenceType: "LEGACY_IMPORT",
        referenceId: `n9-unk-${suffix}`,
        status: "POSTED",
        totalDebit: 300,
        totalCredit: 300,
        lines: {
          create: [
            { accountId: debitAccId, debit: 300, credit: 0 },
            { accountId: creditAccId, debit: 0, credit: 300 },
          ],
        },
      },
    });
    await prisma.journalBalanceException.create({
      data: {
        journalEntryId: jeUnknownCreator.id,
        code: jeUnknownCreator.code,
        totalDebit: 300,
        totalCredit: 250,
        lineCount: 2,
        detectedAt: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000),
      },
    });

    // 1. User without finance:approve gets 403
    const forbiddenRes = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: noApproveAuth,
      body: { note: "Attempting resolve without permission" },
    });
    expect(forbiddenRes.status).toBe(403);

    // 2. Strict Zod validation: short note, whitespace-only, >1000 chars, and extra keys all get 400
    const shortNote = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: approverBAuth,
      body: { note: "too short" },
    });
    expect(shortNote.status).toBe(400);

    const extraKey = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: approverBAuth,
      body: { note: "Valid resolution note for audit", extraField: true },
    });
    expect(extraKey.status).toBe(400);

    const longNote = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: approverBAuth,
      body: { note: "x".repeat(1001) },
    });
    expect(longNote.status).toBe(400);

    // 3. Creator (who HAS finance:approve) cannot resolve their own entry -> 403
    const selfResolve = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: approverAAuth,
      body: { note: "Creator attempting to resolve own journal entry" },
    });
    expect(selfResolve.status).toBe(403);
    expect(selfResolve.json.code).toBe("SOD_SELF_RESOLUTION_FORBIDDEN");

    // 4. Another finance:approve user trying to resolve still-unbalanced POSTED entry -> 409 with totals & message
    const stillUnbalRes = await apiReq("POST", `/finance/journal-balance-exceptions/${jeUnbal.id}/resolve`, {
      auth: approverBAuth,
      body: { note: "Trying to resolve before correcting lines" },
    });
    expect(stillUnbalRes.status).toBe(409);
    expect(stillUnbalRes.json.error).toBe("Correct or reverse the entry first.");
    expect(stillUnbalRes.json.totalDebit).toBe(500);
    expect(stillUnbalRes.json.totalCredit).toBe(400);
    expect(stillUnbalRes.json.difference).toBe(100);

    // 5. Resolving a REVERSED entry by another finance:approve user succeeds (200)
    const noteText = "Verified full reversal posted under JV-REV-2026";
    const resolvedRev = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: approverBAuth,
      body: { note: `  ${noteText}  ` },
    });
    expect(resolvedRev.status).toBe(200);
    expect(resolvedRev.json.resolvedAt).toBeTruthy();
    expect(resolvedRev.json.resolvedById).toBe(financeApproverB.id);
    expect(resolvedRev.json.resolutionNote).toBe(noteText);

    const resolveAudit = await prisma.auditLog.findFirst({
      where: {
        action: "RESOLVE_JOURNAL_BALANCE_EXCEPTION",
        entity: "JournalBalanceException",
        entityId: jeReversed.id,
      },
    });
    expect(resolveAudit).not.toBeNull();
    expect(resolveAudit?.actorId).toBe(financeApproverB.id);
    expect(resolveAudit?.details).toContain(jeReversed.code);
    expect(resolveAudit?.details).toContain(noteText);

    // 6. Second resolve call on already resolved row returns 409 and changes nothing
    const beforeDup = await prisma.journalBalanceException.findUniqueOrThrow({
      where: { journalEntryId: jeReversed.id },
    });
    const dupResolve = await apiReq("POST", `/finance/journal-balance-exceptions/${jeReversed.id}/resolve`, {
      auth: adminAuth,
      body: { note: "Attempting duplicate resolution should be rejected" },
    });
    expect(dupResolve.status).toBe(409);
    const afterDup = await prisma.journalBalanceException.findUniqueOrThrow({
      where: { journalEntryId: jeReversed.id },
    });
    expect(afterDup.resolvedAt?.toISOString()).toBe(beforeDup.resolvedAt?.toISOString());
    expect(afterDup.resolvedById).toBe(beforeDup.resolvedById);
    expect(afterDup.resolutionNote).toBe(beforeDup.resolutionNote);

    // 7. Unknown creator: Finance Manager gets 403, Admin succeeds (200) on now-balanced POSTED entry
    const unknownFm = await apiReq("POST", `/finance/journal-balance-exceptions/${jeUnknownCreator.id}/resolve`, {
      auth: approverBAuth,
      body: { note: "Non-admin attempting unknown creator resolution" },
    });
    expect(unknownFm.status).toBe(403);
    expect(unknownFm.json.code).toBe("ADMIN_REQUIRED_UNKNOWN_CREATOR");

    const unknownAdmin = await apiReq("POST", `/finance/journal-balance-exceptions/${jeUnknownCreator.id}/resolve`, {
      auth: adminAuth,
      body: { note: "Admin confirmed balanced lines after legacy import fix" },
    });
    expect(unknownAdmin.status).toBe(200);
    expect(unknownAdmin.json.resolvedById).toBe(adminUser.id);

    // 8. Reopen: non-Admin Finance Manager gets 403; Admin succeeds (200), clears 3 columns, writes AuditLog
    const reopenFm = await apiReq("POST", `/finance/journal-balance-exceptions/${jeUnknownCreator.id}/reopen`, {
      auth: approverBAuth,
      body: { note: "Non-admin trying to reopen resolved exception" },
    });
    expect(reopenFm.status).toBe(403);

    const reopenNote = "Reopened for auditor review of supporting voucher";
    const reopenAdmin = await apiReq("POST", `/finance/journal-balance-exceptions/${jeUnknownCreator.id}/reopen`, {
      auth: adminAuth,
      body: { note: reopenNote },
    });
    expect(reopenAdmin.status).toBe(200);
    expect(reopenAdmin.json.resolvedAt).toBeNull();
    expect(reopenAdmin.json.resolvedById).toBeNull();
    expect(reopenAdmin.json.resolutionNote).toBeNull();

    const reopenAudit = await prisma.auditLog.findFirst({
      where: {
        action: "REOPEN_JOURNAL_BALANCE_EXCEPTION",
        entity: "JournalBalanceException",
        entityId: jeUnknownCreator.id,
      },
    });
    expect(reopenAudit).not.toBeNull();
    expect(reopenAudit?.actorId).toBe(adminUser.id);
    expect(reopenAudit?.details).toContain(jeUnknownCreator.code);
    expect(reopenAudit?.details).toContain(reopenNote);

    // 9. GET list endpoint returns ageDays for every row and keeps status filter + masking
    const listRes = await apiReq("GET", "/finance/journal-balance-exceptions?status=unresolved", {
      auth: approverBAuth,
    });
    expect(listRes.status).toBe(200);
    const oldItem = listRes.json.find((r: any) => r.journalEntryId === jeUnbal.id);
    expect(oldItem).toBeDefined();
    expect(typeof oldItem.ageDays).toBe("number");
    expect(oldItem.ageDays).toBeGreaterThanOrEqual(44);
  });

  it("3. Aging CLI report (--unresolved-older-than=30) exits 1 with an old unresolved row and 0 without; cron check deduplicates notifications", async () => {
    // At this point jeUnbal (45 days old, unresolved) exists in isolatedFixture DB
    const runWithOld = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/report-journal-balance-exceptions.ts", "--unresolved-older-than=30"],
      {
        cwd: process.cwd(),
        env: { ...process.env },
        encoding: "utf8",
      }
    );
    expect(runWithOld.status).toBe(1);
    expect(runWithOld.stdout).toContain("JV-N9-UNBAL-");

    // Cron endpoint requires CRON_SECRET
    const unauthCron = await apiReq("POST", "/cron/journal-exceptions-check");
    expect(unauthCron.status).toBe(401);

    // First cron call creates 1 notification for finance approvers
    const cron1 = await apiReq("POST", "/cron/journal-exceptions-check", {
      headers: { "x-cron-secret": cronSecret },
    });
    expect(cron1.status).toBe(200);
    expect(cron1.json.unresolvedCount).toBeGreaterThanOrEqual(1);
    expect(cron1.json.notificationCreated).toBe(true);

    // Second cron call with the same unresolved count must NOT create a duplicate unread notification
    const cron2 = await apiReq("POST", "/cron/journal-exceptions-check", {
      headers: { "x-cron-secret": cronSecret },
    });
    expect(cron2.status).toBe(200);
    expect(cron2.json.unresolvedCount).toBe(cron1.json.unresolvedCount);
    expect(cron2.json.notificationCreated).toBe(false);

    const matchingNotifs = await prisma.notification.findMany({
      where: {
        role: "Finance Manager",
        title: `Quarantined Journal Exceptions Pending (${cron1.json.unresolvedCount})`,
        isRead: false,
      },
    });
    expect(matchingNotifs).toHaveLength(1);

    // Mark all old unresolved exceptions resolved and verify CLI exits 0
    await prisma.journalBalanceException.updateMany({
      where: { resolvedAt: null },
      data: {
        resolvedAt: new Date(),
        resolvedById: adminUser.id,
        resolutionNote: "Cleared for aging exit-0 test",
      },
    });

    const runWithoutOld = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/report-journal-balance-exceptions.ts", "--unresolved-older-than=30"],
      {
        cwd: process.cwd(),
        env: { ...process.env },
        encoding: "utf8",
      }
    );
    expect(runWithoutOld.status).toBe(0);
    expect(runWithoutOld.stdout.trim().split("\n")).toHaveLength(1); // CSV header only
  });
});
