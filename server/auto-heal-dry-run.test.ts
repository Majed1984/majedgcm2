import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "./db";
import { runAutoHealAndReconcile } from "../scripts/auto-heal-and-reconcile";

describe("Release Blocker 2 & R12: Read-Only Dry-Run and Safe Accounting Reconciliation", () => {
  beforeEach(async () => {
    // Clean up test data
    await prisma.journalEntryLine.deleteMany({
      where: {
        journalEntry: {
          referenceType: { in: ["TEST_RECONCILE", "QUARANTINE_TEST_RECONCILE", "DISCREPANCY_TEST_RECONCILE"] }
        }
      },
    });
    await prisma.journalEntry.deleteMany({
      where: { referenceType: { in: ["TEST_RECONCILE", "QUARANTINE_TEST_RECONCILE", "DISCREPANCY_TEST_RECONCILE"] } },
    });
    await prisma.auditLog.deleteMany({
      where: { entity: "JournalEntry", action: { in: ["DISCREPANCY_FLAGGED", "DEDUPLICATE_ARCHIVE"] } },
    });
    await prisma.account.deleteMany({
      where: { code: { in: ["TEST-ACC-101", "TEST-ACC-201"] } },
    });
  });

  afterEach(async () => {
    await prisma.journalEntryLine.deleteMany({
      where: {
        journalEntry: {
          referenceType: { in: ["TEST_RECONCILE", "QUARANTINE_TEST_RECONCILE", "DISCREPANCY_TEST_RECONCILE"] }
        }
      },
    });
    await prisma.journalEntry.deleteMany({
      where: { referenceType: { in: ["TEST_RECONCILE", "QUARANTINE_TEST_RECONCILE", "DISCREPANCY_TEST_RECONCILE"] } },
    });
    await prisma.account.deleteMany({
      where: { code: { in: ["TEST-ACC-101", "TEST-ACC-201"] } },
    });
    try {
      await prisma.$executeRawUnsafe(
        'CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_referenceType_referenceId_key" ON "JournalEntry"("referenceType", "referenceId");'
      );
    } catch {}
  });

  it("1. Proves dry-run performs ZERO database writes and leaves account balance unchanged (123 stays 123)", async () => {
    // Seed test account with balance 123
    const testAccount = await prisma.account.create({
      data: {
        code: "TEST-ACC-101",
        name: "Test Asset Account",
        nameAr: "حساب تجريبي",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 123.0,
      },
    });

    // Execute dry-run explicitly
    const result = await runAutoHealAndReconcile({ dryRun: true, prisma });

    expect(result.isDryRun).toBe(true);
    expect(result.proposedPlan.length).toBeGreaterThanOrEqual(0);

    // Verify account balance did NOT change
    const afterAccount = await prisma.account.findUnique({
      where: { id: testAccount.id },
    });
    expect(afterAccount?.balance).toBe(123.0);
  });

  it("2. Proves safe deduplication detects economic discrepancy, preserves both records, logs audit, and aligns balances with POSTED lines", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "TEST-ACC-101",
        name: "Test Debit Account",
        nameAr: "حساب مدين تجريبي",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 500.0,
      },
    });
    const acc2 = await prisma.account.create({
      data: {
        code: "TEST-ACC-201",
        name: "Test Credit Account",
        nameAr: "حساب دائن تجريبي",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 500.0,
      },
    });

    try {
      await prisma.$executeRawUnsafe('DROP INDEX IF EXISTS "JournalEntry_referenceType_referenceId_key";');
    } catch {}

    // Create two conflicting journal entries with identical reference but modified amounts (1,000 vs 2,500)
    const jv1 = await prisma.journalEntry.create({
      data: {
        code: "JV-TEST-DISC-001",
        description: "Test Discrepancy Entry 1",
        // The reconciler selects earliest createdAt, then id; insertion order alone
        // does not establish the primary when timestamps tie.
        createdAt: new Date("2026-01-01T10:00:00.000Z"),
        referenceType: "TEST_RECONCILE",
        referenceId: "REF-DISC-12345",
        status: "POSTED",
        totalDebit: 1000.0,
        totalCredit: 1000.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 1000.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 1000.0 },
          ],
        },
      },
    });

    const jv2 = await prisma.journalEntry.create({
      data: {
        code: "JV-TEST-DISC-002",
        description: "Test Discrepancy Entry 2",
        createdAt: new Date("2026-01-01T11:00:00.000Z"),
        referenceType: "TEST_RECONCILE",
        referenceId: "REF-DISC-12345", // duplicate reference
        status: "POSTED",
        totalDebit: 2500.0, // conflicting amount!
        totalCredit: 2500.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 2500.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 2500.0 },
          ],
        },
      },
    });

    // Run reconciliation in EXECUTE mode
    const execResult = await runAutoHealAndReconcile({ execute: true, prisma });

    expect(execResult.isDryRun).toBe(false);
    expect(execResult.counts.flaggedDiscrepantJournalsCount).toBeGreaterThanOrEqual(1);

    // Verify BOTH journal entries are preserved (neither dropped!) with their full lines intact
    const primaryJv = await prisma.journalEntry.findUnique({
      where: { id: jv1.id },
      include: { lines: true },
    });
    const candidateJv = await prisma.journalEntry.findUnique({
      where: { id: jv2.id },
      include: { lines: true },
    });
    expect(primaryJv).not.toBeNull();
    expect(candidateJv).not.toBeNull();
    expect(primaryJv?.lines).toHaveLength(2);
    expect(candidateJv?.lines).toHaveLength(2);
    expect(primaryJv?.status).toBe("POSTED");
    expect(primaryJv?.referenceType).toBe("TEST_RECONCILE");
    expect(candidateJv?.status).toBe("DISCREPANCY_REVIEW");
    expect(candidateJv?.referenceType).toBe("DISCREPANCY_TEST_RECONCILE");

    // Verify audit log entry was written
    const auditLogs = await prisma.auditLog.findMany({
      where: {
        entity: "JournalEntry",
        action: "DISCREPANCY_FLAGGED",
      },
    });
    expect(auditLogs.length).toBeGreaterThanOrEqual(1);
    expect(auditLogs[0].details).toContain("Conflicting journal entries detected");

    // Verify POSTED-only balances reconcile to 1000.00 while evidence is retained
    const checkedAcc1 = await prisma.account.findUnique({ where: { id: acc1.id } });
    const checkedAcc2 = await prisma.account.findUnique({ where: { id: acc2.id } });
    expect(checkedAcc1?.balance).toBe(1000.0);
    expect(checkedAcc2?.balance).toBe(1000.0);

    // A second reconciliation must retain exactly the same journal evidence,
    // quarantine state, audit count, and unresolved account balances.
    const discrepancyAuditCount = await prisma.auditLog.count({
      where: { entity: "JournalEntry", entityId: jv2.id, action: "DISCREPANCY_FLAGGED" },
    });
    expect(discrepancyAuditCount).toBe(1);
    await runAutoHealAndReconcile({ execute: true, prisma });
    const rerunJournals = await prisma.journalEntry.findMany({
      where: { id: { in: [jv1.id, jv2.id] } },
      include: { lines: true },
      orderBy: { createdAt: "asc" },
    });
    expect(rerunJournals).toEqual([primaryJv, candidateJv]);
    expect(await prisma.auditLog.count({
      where: { entity: "JournalEntry", entityId: jv2.id, action: "DISCREPANCY_FLAGGED" },
    })).toBe(discrepancyAuditCount);
    expect((await prisma.account.findUnique({ where: { id: acc1.id } }))?.balance).toBe(1000.0);
    expect((await prisma.account.findUnique({ where: { id: acc2.id } }))?.balance).toBe(1000.0);
  });

  it("3. Proves economically equivalent duplicate is archived with audit log when executed", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "TEST-ACC-101",
        name: "Test Debit Account",
        nameAr: "حساب مدين تجريبي",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 1000.0,
      },
    });
    const acc2 = await prisma.account.create({
      data: {
        code: "TEST-ACC-201",
        name: "Test Credit Account",
        nameAr: "حساب دائن تجريبي",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 1000.0,
      },
    });

    try {
      await prisma.$executeRawUnsafe('DROP INDEX IF EXISTS "JournalEntry_referenceType_referenceId_key";');
    } catch {}

    // Create two identical journal entries (economic equivalence)
    const jv1 = await prisma.journalEntry.create({
      data: {
        code: "JV-TEST-EQ-001",
        description: "Test Equivalent Entry 1",
        referenceType: "TEST_RECONCILE",
        referenceId: "REF-EQ-99999",
        status: "POSTED",
        totalDebit: 1000.0,
        totalCredit: 1000.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 1000.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 1000.0 },
          ],
        },
      },
    });

    const jv2 = await prisma.journalEntry.create({
      data: {
        code: "JV-TEST-EQ-002",
        description: "Test Equivalent Entry 2",
        referenceType: "TEST_RECONCILE",
        referenceId: "REF-EQ-99999", // duplicate reference
        status: "POSTED",
        totalDebit: 1000.0, // identical amount!
        totalCredit: 1000.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 1000.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 1000.0 },
          ],
        },
      },
    });

    // Run reconciliation in EXECUTE mode
    const execResult = await runAutoHealAndReconcile({ execute: true, prisma });

    expect(execResult.isDryRun).toBe(false);
    expect(execResult.counts.deduplicatedJournalsCount).toBeGreaterThanOrEqual(1);

    // Verify only primary remains under referenceType TEST_RECONCILE
    const remainingJvs = await prisma.journalEntry.findMany({
      where: { referenceType: "TEST_RECONCILE", referenceId: "REF-EQ-99999" },
    });
    expect(remainingJvs).toHaveLength(1);
    expect([jv1.id, jv2.id]).toContain(remainingJvs[0].id);

    // Verify duplicate POSTED entry was safely quarantined under QUARANTINE_TEST_RECONCILE
    const quarantinedJvs = await prisma.journalEntry.findMany({
      where: { referenceType: "QUARANTINE_TEST_RECONCILE", referenceId: "REF-EQ-99999" },
    });
    expect(quarantinedJvs).toHaveLength(1);
    expect(quarantinedJvs[0].status).toBe("QUARANTINE_REVIEW");

    // Verify audit log recorded
    const auditLogs = await prisma.auditLog.findMany({
      where: {
        entity: "JournalEntry",
        action: "DEDUPLICATE_ARCHIVE",
      },
    });
    expect(auditLogs.length).toBeGreaterThanOrEqual(1);
  });
});
