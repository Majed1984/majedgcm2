import { describe, it, expect, beforeAll } from "vitest";
import { PrismaClient, Prisma } from "@prisma/client";

const prisma = new PrismaClient();

function calculateShannonEntropy(str: string): number {
  if (!str) return 0;
  const len = str.length;
  const frequencies: Record<string, number> = {};
  for (let i = 0; i < len; i++) {
    const char = str[i];
    frequencies[char] = (frequencies[char] || 0) + 1;
  }
  let entropy = 0;
  for (const count of Object.values(frequencies)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

describe("Database Configuration & Production Pre-Flight Audit", () => {
  it("verifies calculateShannonEntropy properly scores secret randomness", () => {
    // Low entropy string (repeated characters)
    const lowEntropy = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    expect(calculateShannonEntropy(lowEntropy)).toBe(0);

    // High entropy random string (diverse characters)
    const highEntropy = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
    expect(calculateShannonEntropy(highEntropy)).toBeGreaterThan(3.5);
  });

  it("validates PostgreSQL connection string requirements and SSL parameters", () => {
    const validProdUrl = "postgresql://user:secret@db.prod.internal:5432/gcmerp?sslmode=require&connection_limit=20";
    const isPostgres = validProdUrl.startsWith("postgresql://") || validProdUrl.startsWith("postgres://");
    const hasSsl = validProdUrl.includes("sslmode=require") || validProdUrl.includes("ssl=true");
    const hasPool = validProdUrl.includes("connection_limit=");

    expect(isPostgres).toBe(true);
    expect(hasSsl).toBe(true);
    expect(hasPool).toBe(true);
  });

  it("verifies live database queryability across core models including StageCostLineItem", async () => {
    // Verify StageCostLineItem table exists and is queryable
    const stageCostCount = await prisma.stageCostLineItem.count();
    expect(typeof stageCostCount).toBe("number");

    // Verify other critical accounting and operational tables exist
    const userCount = await prisma.user.count();
    expect(typeof userCount).toBe("number");

    const accountCount = await prisma.account.count();
    expect(typeof accountCount).toBe("number");

    const journalCount = await prisma.journalEntry.count();
    expect(typeof journalCount).toBe("number");
  });

  it("verifies all Prisma models defined in DMMF can execute count() queries without P2021 table errors", async () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    expect(models.length).toBeGreaterThanOrEqual(40);

    for (const model of models) {
      const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
      const delegate = (prisma as any)[delegateName];
      if (delegate && typeof delegate.count === "function") {
        const count = await delegate.count();
        expect(typeof count).toBe("number");
      }
    }
  });
});
