import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "./db";
import { runAutoHealAndReconcile } from "../scripts/auto-heal-and-reconcile";

describe("R12: Journal Equivalence Ordering & Discrepancy Regressions", () => {
  beforeEach(async () => {
    await prisma.journalEntryLine.deleteMany({
      where: {
        journalEntry: {
          referenceType: { in: ["TEST_EQ_ORDER", "QUARANTINE_TEST_EQ_ORDER", "DISCREPANCY_TEST_EQ_ORDER"] }
        }
      },
    });
    await prisma.journalEntry.deleteMany({
      where: { referenceType: { in: ["TEST_EQ_ORDER", "QUARANTINE_TEST_EQ_ORDER", "DISCREPANCY_TEST_EQ_ORDER"] } },
    });
    await prisma.auditLog.deleteMany({
      where: { entity: "JournalEntry", action: { in: ["DISCREPANCY_FLAGGED", "DEDUPLICATE_ARCHIVE"] } },
    });
    await prisma.account.deleteMany({
      where: { code: { in: ["EQ-ACC-101", "EQ-ACC-102", "EQ-ACC-201"] } },
    });
    try {
      await prisma.$executeRawUnsafe('DROP INDEX IF EXISTS "JournalEntry_referenceType_referenceId_key";');
    } catch {}
  });

  afterEach(async () => {
    await prisma.journalEntryLine.deleteMany({
      where: {
        journalEntry: {
          referenceType: { in: ["TEST_EQ_ORDER", "QUARANTINE_TEST_EQ_ORDER", "DISCREPANCY_TEST_EQ_ORDER"] }
        }
      },
    });
    await prisma.journalEntry.deleteMany({
      where: { referenceType: { in: ["TEST_EQ_ORDER", "QUARANTINE_TEST_EQ_ORDER", "DISCREPANCY_TEST_EQ_ORDER"] } },
    });
    await prisma.account.deleteMany({
      where: { code: { in: ["EQ-ACC-101", "EQ-ACC-102", "EQ-ACC-201"] } },
    });
    try {
      await prisma.$executeRawUnsafe(
        'CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_referenceType_referenceId_key" ON "JournalEntry"("referenceType", "referenceId");'
      );
    } catch {}
  });

  it("preserves POSTED entry and deletes DRAFT when DRAFT is created earlier than POSTED", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Equiv Cash",
        nameAr: "نقدية",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 100.0,
      },
    });

    const acc2 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Equiv Revenue",
        nameAr: "إيرادات",
        type: "REVENUE",
        category: "OPERATING_REVENUE",
        balance: 100.0,
      },
    });

    // Earlier entry: DRAFT
    const earlierDraft = await prisma.journalEntry.create({
      data: {
        code: "JV-EARLIER-DRAFT",
        description: "Draft Entry",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "ORDER-PAIR-001",
        status: "DRAFT",
        createdAt: new Date("2026-01-01T10:00:00Z"),
        totalDebit: 100.0,
        totalCredit: 100.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 100.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 100.0 },
          ],
        },
      },
    });

    // Later entry: POSTED with identical lines
    const laterPosted = await prisma.journalEntry.create({
      data: {
        code: "JV-LATER-POSTED",
        description: "Authoritative Posted Entry",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "ORDER-PAIR-001",
        status: "POSTED",
        createdAt: new Date("2026-01-02T10:00:00Z"),
        totalDebit: 100.0,
        totalCredit: 100.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 100.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 100.0 },
          ],
        },
      },
    });

    // Run reconciliation in EXECUTE mode
    const result = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(result.counts.deduplicatedJournalsCount).toBe(1);

    // Verify POSTED entry was PRESERVED
    const preservedPosted = await prisma.journalEntry.findUnique({
      where: { id: laterPosted.id },
    });
    expect(preservedPosted).not.toBeNull();
    expect(preservedPosted?.status).toBe("POSTED");

    // Verify DRAFT entry was deleted
    const deletedDraft = await prisma.journalEntry.findUnique({
      where: { id: earlierDraft.id },
    });
    expect(deletedDraft).toBeNull();

    // Verify accounts retain balance 100
    const refreshedAcc1 = await prisma.account.findUnique({ where: { id: acc1.id } });
    const refreshedAcc2 = await prisma.account.findUnique({ where: { id: acc2.id } });
    expect(refreshedAcc1?.balance).toBe(100.0);
    expect(refreshedAcc2?.balance).toBe(100.0);
  });

  it("quarantines duplicate POSTED entry and preserves lines without deletion when both are POSTED", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Equiv Cash",
        nameAr: "نقدية",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 200.0,
      },
    });

    const acc2 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Equiv Revenue",
        nameAr: "إيرادات",
        type: "REVENUE",
        category: "OPERATING_REVENUE",
        balance: 200.0,
      },
    });

    const posted1 = await prisma.journalEntry.create({
      data: {
        code: "JV-POSTED-1",
        description: "Primary Posted Entry",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "ORDER-PAIR-002",
        status: "POSTED",
        createdAt: new Date("2026-01-01T12:00:00Z"),
        totalDebit: 100.0,
        totalCredit: 100.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 100.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 100.0 },
          ],
        },
      },
    });

    const posted2 = await prisma.journalEntry.create({
      data: {
        code: "JV-POSTED-2",
        description: "Duplicate Posted Entry",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "ORDER-PAIR-002",
        status: "POSTED",
        createdAt: new Date("2026-01-01T12:00:00Z"), // Equal timestamp
        totalDebit: 100.0,
        totalCredit: 100.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 100.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 100.0 },
          ],
        },
      },
    });

    const result = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(result.counts.deduplicatedJournalsCount).toBe(1);

    // Assert that the candidate was NOT deleted but quarantined
    const remainingCandidate = await prisma.journalEntry.findFirst({
      where: {
        referenceType: "QUARANTINE_TEST_EQ_ORDER",
        referenceId: "ORDER-PAIR-002",
      },
      include: { lines: true },
    });
    expect(remainingCandidate).not.toBeNull();
    expect(remainingCandidate?.status).toBe("QUARANTINE_REVIEW");
    expect(remainingCandidate?.lines).toHaveLength(2); // Full lines preserved
  });

  it("preserves both 25-unit DRAFT and 70,000-unit POSTED entries sharing reference (Part 1 core regression)", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Test Direct Cost",
        nameAr: "تكلفة مباشرة",
        type: "EXPENSE",
        category: "COGS",
        balance: 70000.0,
      },
    });

    const acc2 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Test Accounts Payable",
        nameAr: "ذمم دائنة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 70000.0,
      },
    });

    // 1. Authoritative POSTED journal for 70,000 SAR
    const posted70k = await prisma.journalEntry.create({
      data: {
        code: "JV-POSTED-70K",
        description: "Authoritative Bill Liability 70,000 SAR",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-25-70K",
        status: "POSTED",
        createdAt: new Date("2026-01-01T08:00:00Z"),
        totalDebit: 70000.0,
        totalCredit: 70000.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 70000.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 70000.0 },
          ],
        },
      },
    });

    // 2. Conflicting DRAFT journal for 25 SAR sharing the SAME reference
    const draft25 = await prisma.journalEntry.create({
      data: {
        code: "JV-DRAFT-25",
        description: "Minor Draft Adjustment 25 SAR",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-25-70K",
        status: "DRAFT",
        createdAt: new Date("2026-01-01T09:00:00Z"),
        totalDebit: 25.0,
        totalCredit: 25.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 25.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 25.0 },
          ],
        },
      },
    });

    // Execute auto-heal reconciliation
    const result = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(result.counts.flaggedDiscrepantJournalsCount).toBeGreaterThanOrEqual(1);

    // Verify BOTH journals survive with full lines
    const survivingPosted = await prisma.journalEntry.findUnique({
      where: { id: posted70k.id },
      include: { lines: true },
    });
    const survivingDraft = await prisma.journalEntry.findUnique({
      where: { id: draft25.id },
      include: { lines: true },
    });

    expect(survivingPosted).not.toBeNull();
    expect(survivingDraft).not.toBeNull();
    expect(survivingPosted?.lines).toHaveLength(2);
    expect(survivingDraft?.lines).toHaveLength(2);
    expect(survivingPosted?.totalDebit).toBe(70000.0);
    expect(survivingDraft?.totalDebit).toBe(25.0);

    // Draft is preserved under DISCREPANCY_REVIEW with referenceType DISCREPANCY_...
    expect(survivingDraft?.status).toBe("DISCREPANCY_REVIEW");
    expect(survivingDraft?.referenceType).toBe("DISCREPANCY_TEST_EQ_ORDER");

    // Verify posted account balances are preserved without modification
    const finalAcc1 = await prisma.account.findUnique({ where: { id: acc1.id } });
    const finalAcc2 = await prisma.account.findUnique({ where: { id: acc2.id } });
    expect(finalAcc1?.balance).toBe(70000.0);
    expect(finalAcc2?.balance).toBe(70000.0);

    // Verify discrepancy audit log
    const audit = await prisma.auditLog.findFirst({
      where: {
        entity: "JournalEntry",
        action: "DISCREPANCY_FLAGGED",
        entityId: draft25.id,
      },
    });
    expect(audit).not.toBeNull();
  });

  it("handles DRAFT-first order where 25-unit DRAFT precedes 70,000-unit POSTED journal", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Test Direct Cost",
        nameAr: "تكلفة مباشرة",
        type: "EXPENSE",
        category: "COGS",
        balance: 70000.0,
      },
    });

    const acc2 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Test Accounts Payable",
        nameAr: "ذمم دائنة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 70000.0,
      },
    });

    // Earlier entry: DRAFT 25
    const draft25 = await prisma.journalEntry.create({
      data: {
        code: "JV-EARLIER-DRAFT-25",
        description: "Earlier Draft 25 SAR",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-EARLY-DRAFT",
        status: "DRAFT",
        createdAt: new Date("2026-01-01T07:00:00Z"),
        totalDebit: 25.0,
        totalCredit: 25.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 25.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 25.0 },
          ],
        },
      },
    });

    // Later entry: POSTED 70,000
    const posted70k = await prisma.journalEntry.create({
      data: {
        code: "JV-LATER-POSTED-70K",
        description: "Authoritative Bill 70,000 SAR",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-EARLY-DRAFT",
        status: "POSTED",
        createdAt: new Date("2026-01-01T09:00:00Z"),
        totalDebit: 70000.0,
        totalCredit: 70000.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 70000.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 70000.0 },
          ],
        },
      },
    });

    await runAutoHealAndReconcile({ execute: true, prisma });

    // Both survive!
    const checkPosted = await prisma.journalEntry.findUnique({
      where: { id: posted70k.id },
      include: { lines: true },
    });
    const checkDraft = await prisma.journalEntry.findUnique({
      where: { id: draft25.id },
      include: { lines: true },
    });
    expect(checkPosted).not.toBeNull();
    expect(checkDraft).not.toBeNull();
    expect(checkPosted?.lines).toHaveLength(2);
    expect(checkDraft?.lines).toHaveLength(2);
    expect(checkPosted?.totalDebit).toBe(70000.0);
    expect(checkDraft?.totalDebit).toBe(25.0);
  });

  it("rolls back atomically if audit log insertion fails during discrepancy resolution", async () => {
    const acc1 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Test Cost",
        nameAr: "تكلفة",
        type: "EXPENSE",
        category: "COGS",
        balance: 1000.0,
      },
    });

    const acc2 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Test Payable",
        nameAr: "ذمم",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 1000.0,
      },
    });

    const jv1 = await prisma.journalEntry.create({
      data: {
        code: "JV-TX-ROLLBACK-1",
        description: "Primary Entry",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-ROLLBACK-001",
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
        code: "JV-TX-ROLLBACK-2",
        description: "Conflicting Entry",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-ROLLBACK-001",
        status: "POSTED",
        totalDebit: 500.0,
        totalCredit: 500.0,
        lines: {
          create: [
            { accountId: acc1.id, debit: 500.0, credit: 0.0 },
            { accountId: acc2.id, debit: 0.0, credit: 500.0 },
          ],
        },
      },
    });

    // Mock prismaClient.$transaction to simulate audit failure mid-transaction
    const originalTx = prisma.$transaction.bind(prisma);
    const mockPrisma: any = new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop === "$transaction") {
          return async (fn: any) => {
            return originalTx(async (tx: any) => {
              const txProxy = new Proxy(tx, {
                get(tTarget, tProp) {
                  if (tProp === "auditLog") {
                    return {
                      create: () => Promise.reject(new Error("Simulated audit disk I/O failure")),
                    };
                  }
                  return (tTarget as any)[tProp];
                },
              });
              return fn(txProxy);
            });
          };
        }
        return (target as any)[prop];
      },
    });

    let caughtError: any = null;
    try {
      await runAutoHealAndReconcile({ execute: true, prisma: mockPrisma });
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).not.toBeNull();
    expect(caughtError.message).toContain("Simulated audit disk I/O failure");

    // Verify candidate jv2 was rolled back: status remains POSTED and referenceType remains TEST_EQ_ORDER
    const rolledBackJv2 = await prisma.journalEntry.findUnique({
      where: { id: jv2.id },
    });
    expect(rolledBackJv2?.status).toBe("POSTED");
    expect(rolledBackJv2?.referenceType).toBe("TEST_EQ_ORDER");
  });

  it("preserves both entries when total amounts match (70,000 SAR) but debit accounts differ (Part 1 probe defect)", async () => {
    const acc101 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Direct Cost Account",
        nameAr: "تكلفة مباشرة",
        type: "EXPENSE",
        category: "COGS",
        balance: 70000.0,
      },
    });

    const acc102 = await prisma.account.create({
      data: {
        code: "EQ-ACC-102",
        name: "Subcontractor Cost Account",
        nameAr: "تكلفة مقاولي باطن",
        type: "EXPENSE",
        category: "COGS",
        balance: 0.0,
      },
    });

    const acc201 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Accounts Payable",
        nameAr: "ذمم دائنة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 70000.0,
      },
    });

    // 1. Authoritative POSTED entry allocating 70,000 SAR to acc101 (Direct Cost)
    const posted70k = await prisma.journalEntry.create({
      data: {
        code: "JV-EQ-POSTED-70K",
        description: "Authoritative Bill 70k to Direct Cost",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-DIFF-ACC",
        status: "POSTED",
        createdAt: new Date("2026-01-01T08:00:00Z"),
        totalDebit: 70000.0,
        totalCredit: 70000.0,
        lines: {
          create: [
            { accountId: acc101.id, debit: 70000.0, credit: 0.0 },
            { accountId: acc201.id, debit: 0.0, credit: 70000.0 },
          ],
        },
      },
    });

    // 2. Conflicting DRAFT entry allocating 70,000 SAR to acc102 (Subcontractor Cost) sharing same reference
    const draft70k = await prisma.journalEntry.create({
      data: {
        code: "JV-EQ-DRAFT-70K",
        description: "Draft Bill 70k to Subcontractor Cost",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-DIFF-ACC",
        status: "DRAFT",
        createdAt: new Date("2026-01-01T09:00:00Z"),
        totalDebit: 70000.0,
        totalCredit: 70000.0,
        lines: {
          create: [
            { accountId: acc102.id, debit: 70000.0, credit: 0.0 },
            { accountId: acc201.id, debit: 0.0, credit: 70000.0 },
          ],
        },
      },
    });

    // Run reconciliation in EXECUTE mode
    const result = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(result.counts.flaggedDiscrepantJournalsCount).toBeGreaterThanOrEqual(1);

    // Verify BOTH journals survive with full lines intact
    const survivingPosted = await prisma.journalEntry.findUnique({
      where: { id: posted70k.id },
      include: { lines: true },
    });
    const survivingDraft = await prisma.journalEntry.findUnique({
      where: { id: draft70k.id },
      include: { lines: true },
    });

    expect(survivingPosted).not.toBeNull();
    expect(survivingDraft).not.toBeNull();
    expect(survivingPosted?.lines).toHaveLength(2);
    expect(survivingDraft?.lines).toHaveLength(2);

    // Verify draft was NOT deleted, but quarantined under DISCREPANCY_REVIEW
    expect(survivingDraft?.status).toBe("DISCREPANCY_REVIEW");
    expect(survivingDraft?.referenceType).toBe("DISCREPANCY_TEST_EQ_ORDER");

    // Verify accounts retain correct balances: acc101 has 70,000, acc102 remains 0, acc201 has 70,000
    const final101 = await prisma.account.findUnique({ where: { id: acc101.id } });
    const final102 = await prisma.account.findUnique({ where: { id: acc102.id } });
    const final201 = await prisma.account.findUnique({ where: { id: acc201.id } });

    expect(final101?.balance).toBe(70000.0);
    expect(final102?.balance).toBe(0.0);
    expect(final201?.balance).toBe(70000.0);

    // Verify audit log exists
    const audit = await prisma.auditLog.findFirst({
      where: {
        entity: "JournalEntry",
        action: "DISCREPANCY_FLAGGED",
        entityId: draft70k.id,
      },
    });
    expect(audit).not.toBeNull();
  });

  it("preserves both entries when total amounts match (70,000 SAR) and account matches (acc101) but lines are split (two 35,000 SAR lines vs one 70,000 SAR line) (R12 split-line multiset defect)", async () => {
    const acc101 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Direct Cost Account",
        nameAr: "تكلفة مباشرة",
        type: "EXPENSE",
        category: "COGS",
        balance: 70000.0,
      },
    });

    const acc201 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Accounts Payable",
        nameAr: "ذمم دائنة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
        balance: 70000.0,
      },
    });

    // 1. Authoritative POSTED entry with ONE 70,000 SAR debit line on acc101 and ONE 70,000 SAR credit line on acc201
    const postedSingleLine = await prisma.journalEntry.create({
      data: {
        code: "JV-EQ-POSTED-SINGLE-70K",
        description: "Authoritative Bill Single 70k Line",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-SPLIT-35K",
        status: "POSTED",
        createdAt: new Date("2026-01-01T08:00:00Z"),
        totalDebit: 70000.0,
        totalCredit: 70000.0,
        lines: {
          create: [
            { accountId: acc101.id, debit: 70000.0, credit: 0.0, description: "Single 70k direct cost" },
            { accountId: acc201.id, debit: 0.0, credit: 70000.0, description: "Accounts payable" },
          ],
        },
      },
    });

    // 2. Conflicting DRAFT entry with TWO 35,000 SAR debit lines on acc101 and ONE 70,000 SAR credit line on acc201
    // Sharing the exact same reference
    const draftSplitLines = await prisma.journalEntry.create({
      data: {
        code: "JV-EQ-DRAFT-SPLIT-35K",
        description: "Draft Bill with two 35k split debit lines",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-SHARED-SPLIT-35K",
        status: "DRAFT",
        createdAt: new Date("2026-01-01T09:00:00Z"),
        totalDebit: 70000.0,
        totalCredit: 70000.0,
        lines: {
          create: [
            { accountId: acc101.id, debit: 35000.0, credit: 0.0, description: "Phase 1 batch 35k cost" },
            { accountId: acc101.id, debit: 35000.0, credit: 0.0, description: "Phase 2 batch 35k cost" },
            { accountId: acc201.id, debit: 0.0, credit: 70000.0, description: "Accounts payable" },
          ],
        },
      },
    });

    // Run reconciliation in EXECUTE mode
    const result = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(result.counts.flaggedDiscrepantJournalsCount).toBeGreaterThanOrEqual(1);

    // Verify BOTH journals survive with all original lines
    const survivingPosted = await prisma.journalEntry.findUnique({
      where: { id: postedSingleLine.id },
      include: { lines: true },
    });
    const survivingDraft = await prisma.journalEntry.findUnique({
      where: { id: draftSplitLines.id },
      include: { lines: true },
    });

    expect(survivingPosted).not.toBeNull();
    expect(survivingDraft).not.toBeNull();

    // The POSTED entry must have 2 lines, and the DRAFT entry must have 3 lines
    expect(survivingPosted?.lines).toHaveLength(2);
    expect(survivingDraft?.lines).toHaveLength(3);

    // Verify DRAFT was NOT deleted, but preserved under DISCREPANCY_REVIEW
    expect(survivingDraft?.status).toBe("DISCREPANCY_REVIEW");
    expect(survivingDraft?.referenceType).toBe("DISCREPANCY_TEST_EQ_ORDER");

    // Verify account balances remain unchanged based on authoritative POSTED journal
    const final101 = await prisma.account.findUnique({ where: { id: acc101.id } });
    const final201 = await prisma.account.findUnique({ where: { id: acc201.id } });
    expect(final101?.balance).toBe(70000.0);
    expect(final201?.balance).toBe(70000.0);

    // Verify audit log exists
    const audit = await prisma.auditLog.findFirst({
      where: {
        entity: "JournalEntry",
        action: "DISCREPANCY_FLAGGED",
        entityId: draftSplitLines.id,
      },
    });
    expect(audit).not.toBeNull();
  });

  it("re-runs the SAR 100 / SAR 250 conflicting POSTED journal fixture in auto-heal reconciler and reports statuses, retained lines, posted totals, and stored balances", async () => {
    const acc101 = await prisma.account.create({
      data: {
        code: "EQ-ACC-101",
        name: "Accounts Receivable",
        nameAr: "حسابات المدينين",
        type: "ASSET",
        category: "CURRENT_ASSETS",
        balance: 350.0,
      },
    });

    const acc201 = await prisma.account.create({
      data: {
        code: "EQ-ACC-201",
        name: "Contracting Revenue",
        nameAr: "إيرادات المقاولات",
        type: "REVENUE",
        category: "OPERATING_REVENUE",
        balance: 350.0,
      },
    });

    const posted100 = await prisma.journalEntry.create({
      data: {
        code: "JV-CONF-POSTED-100",
        description: "Posted Invoice 100 SAR",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-CONFLICT-100-250",
        status: "POSTED",
        createdAt: new Date("2026-05-01T10:00:00Z"),
        totalDebit: 100.0,
        totalCredit: 100.0,
        lines: {
          create: [
            { accountId: acc101.id, debit: 100.0, credit: 0.0, description: "AR 100 SAR" },
            { accountId: acc201.id, debit: 0.0, credit: 100.0, description: "Revenue 100 SAR" },
          ],
        },
      },
    });

    const posted250 = await prisma.journalEntry.create({
      data: {
        code: "JV-CONF-POSTED-250",
        description: "Conflicting Posted Invoice 250 SAR",
        referenceType: "TEST_EQ_ORDER",
        referenceId: "REF-CONFLICT-100-250",
        status: "POSTED",
        createdAt: new Date("2026-05-01T11:00:00Z"),
        totalDebit: 250.0,
        totalCredit: 250.0,
        lines: {
          create: [
            { accountId: acc101.id, debit: 250.0, credit: 0.0, description: "AR 250 SAR" },
            { accountId: acc201.id, debit: 0.0, credit: 250.0, description: "Revenue 250 SAR" },
          ],
        },
      },
    });

    // BEFORE reconciliation checks: statuses, retained lines (4), active posted totals (350.00), stored balances (350.00)
    const beforePostedAgg = await prisma.journalEntryLine.aggregate({
      where: {
        accountId: { in: [acc101.id, acc201.id] },
        journalEntry: { status: "POSTED" },
      },
      _sum: { debit: true, credit: true },
    });
    expect(beforePostedAgg._sum.debit).toBe(350.0);
    expect(beforePostedAgg._sum.credit).toBe(350.0);

    const result = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(result.counts.flaggedDiscrepantJournalsCount).toBeGreaterThanOrEqual(1);

    const after100 = await prisma.journalEntry.findUnique({
      where: { id: posted100.id },
      include: { lines: true },
    });
    const after250 = await prisma.journalEntry.findUnique({
      where: { id: posted250.id },
      include: { lines: true },
    });

    expect(after100?.status).toBe("POSTED");
    expect(after100?.referenceType).toBe("TEST_EQ_ORDER");
    expect(after100?.lines).toHaveLength(2);
    expect(after100?.totalDebit).toBe(100.0);

    expect(after250?.status).toBe("DISCREPANCY_REVIEW");
    expect(after250?.referenceType).toBe("DISCREPANCY_TEST_EQ_ORDER");
    expect(after250?.lines).toHaveLength(2);
    expect(after250?.totalDebit).toBe(250.0);

    // Active POSTED totals after reconciliation = 100.00 SAR, while all 4 lines (350.00 SAR) are retained
    const afterPostedAgg = await prisma.journalEntryLine.aggregate({
      where: {
        accountId: { in: [acc101.id, acc201.id] },
        journalEntry: { status: "POSTED" },
      },
      _sum: { debit: true, credit: true },
    });
    expect(afterPostedAgg._sum.debit).toBe(100.0);
    expect(afterPostedAgg._sum.credit).toBe(100.0);

    // Reconciler freezes stored Account.balance at 350.00 SAR when a POSTED journal discrepancy is detected
    const final101 = await prisma.account.findUnique({ where: { id: acc101.id } });
    const final201 = await prisma.account.findUnique({ where: { id: acc201.id } });
    expect(final101?.balance).toBe(350.0);
    expect(final201?.balance).toBe(350.0);

    // RERUN reconciliation: verify idempotency across statuses, 4 retained lines, active posted totals (100.00), and stored balances (350.00)
    const rerunResult = await runAutoHealAndReconcile({ execute: true, prisma });
    expect(rerunResult.counts.flaggedDiscrepantJournalsCount).toBe(0);

    const rerun100 = await prisma.journalEntry.findUnique({
      where: { id: posted100.id },
      include: { lines: true },
    });
    const rerun250 = await prisma.journalEntry.findUnique({
      where: { id: posted250.id },
      include: { lines: true },
    });
    expect(rerun100?.status).toBe("POSTED");
    expect(rerun100?.lines).toHaveLength(2);
    expect(rerun250?.status).toBe("DISCREPANCY_REVIEW");
    expect(rerun250?.lines).toHaveLength(2);

    const rerunPostedAgg = await prisma.journalEntryLine.aggregate({
      where: {
        accountId: { in: [acc101.id, acc201.id] },
        journalEntry: { status: "POSTED" },
      },
      _sum: { debit: true, credit: true },
    });
    expect(rerunPostedAgg._sum.debit).toBe(100.0);
    expect(rerunPostedAgg._sum.credit).toBe(100.0);

    const rerunAcc101 = await prisma.account.findUnique({ where: { id: acc101.id } });
    const rerunAcc201 = await prisma.account.findUnique({ where: { id: acc201.id } });
    expect(rerunAcc101?.balance).toBe(350.0);
    expect(rerunAcc201?.balance).toBe(350.0);
  });
});
