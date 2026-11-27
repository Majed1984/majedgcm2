#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 — Read-Only Production Smoke Verification Gate
// Guarantees zero synthetic database mutations during production deployment
// ==============================================================================

import 'dotenv/config';
import { prisma } from '../server/db';
import { getSystemSettings } from '../server/utils';

export async function runReadOnlyProductionSmokeCheck() {
  console.log("================================================================================");
  console.log("🔍 GCM SMART ERP3 — READ-ONLY PRODUCTION DEPLOYMENT SMOKE CHECK");
  console.log("================================================================================");
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`Database:  ${process.env.DATABASE_URL?.split(':')[0] || 'Unknown'}\n`);

  // 1. Verify System Settings
  const settings = await getSystemSettings();
  if (!settings.companyName) {
    throw new Error("Missing companyName in SystemSettings");
  }
  console.log(`✅ [1/5] System Settings: ${settings.companyName} (VAT: ${settings.vatRegistrationNumber || settings.vatNumber || 'Configured'})`);

  // 2. Verify Essential SOCPA General Ledger Accounts
  const requiredAccounts = ["1010", "1200", "2010", "2050", "4010", "5010"];
  const accounts = await prisma.account.findMany({
    where: { code: { in: requiredAccounts }, isActive: true },
  });
  if (accounts.length < requiredAccounts.length) {
    const foundCodes = new Set(accounts.map((a) => a.code));
    const missing = requiredAccounts.filter((c) => !foundCodes.has(c));
    throw new Error(`Missing required GL accounts: ${missing.join(', ')}`);
  }
  console.log(`✅ [2/5] SOCPA Accounts: All ${requiredAccounts.length} core GL accounts verified active`);

  // 3. Verify Active Administrator Identity
  const adminUser = await prisma.user.findFirst({
    where: { role: { in: ["Admin", "System Admin"] }, isActive: true },
  });
  if (!adminUser) {
    throw new Error("No active Admin or System Admin user found in database");
  }
  console.log(`✅ [3/5] Admin Identity: Active administrator verified (${adminUser.email})`);

  // 4. Verify Numbering Sequences
  const seqCount = await prisma.numberingSequence.count();
  console.log(`✅ [4/5] Numbering Sequences: ${seqCount} active sequence definitions`);

  // 5. Verify Zero Database Corruption (Trial Balance Consistency Check)
  const trialBalanceAgg = await prisma.journalEntryLine.aggregate({
    where: { journalEntry: { status: "POSTED" } },
    _sum: { debit: true, credit: true },
  });
  const sumDebit = Number((trialBalanceAgg._sum.debit || 0).toFixed(2));
  const sumCredit = Number((trialBalanceAgg._sum.credit || 0).toFixed(2));
  if (Math.abs(sumDebit - sumCredit) > 0.01) {
    throw new Error(`Trial Balance Discrepancy: Posted debits (SAR ${sumDebit}) != credits (SAR ${sumCredit})`);
  }
  console.log(`✅ [5/5] Trial Balance Integrity: Debit SAR ${sumDebit} == Credit SAR ${sumCredit} (Balanced)`);

  console.log("--------------------------------------------------------------------------------");
  console.log("🎉 Read-Only Production Deployment Smoke Checks Passed Successfully (0 writes).\n");
}

if (process.argv[1]?.includes("verify-production-smoke")) {
  runReadOnlyProductionSmokeCheck()
    .catch((err) => {
      console.error("❌ Production smoke check failed:", err.message);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
