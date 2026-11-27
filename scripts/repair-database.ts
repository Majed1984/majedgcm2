#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 - Automated Database Repair & Mathematical Reconciliation
// Target: PostgreSQL 15+ Cluster (Production) & SQLite (Local / CI)
// Purpose: Auto-heal missing links, orphan records, and rounding discrepancies
// ==============================================================================

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

interface RepairReport {
  smrHealedCount: number;
  smrItemsHealedCount: number;
  vendorBillsHealedCount: number;
  vendorBillItemsHealedCount: number;
  invoicesHealedCount: number;
}

const roundToTwoDecimals = (val: number): number => {
  return Math.round((val + Number.EPSILON) * 100) / 100;
};

async function main() {
  console.log("===========================================================");
  console.log("🚀 Starting Database Repair & Mathematical Reconciliation");
  console.log(`⏰ Executed at: ${new Date().toISOString()}`);
  console.log("===========================================================\n");

  const report: RepairReport = {
    smrHealedCount: 0,
    smrItemsHealedCount: 0,
    vendorBillsHealedCount: 0,
    vendorBillItemsHealedCount: 0,
    invoicesHealedCount: 0,
  };

  const isPostgres = Boolean(
    process.env.DATABASE_URL &&
      (process.env.DATABASE_URL.startsWith("postgres://") ||
        process.env.DATABASE_URL.startsWith("postgresql://"))
  );

  try {
    await prisma.$transaction(async (tx) => {
      // ----------------------------------------------------------------------
      // Step 1: Reconcile PurchaseOrders missing SiteMaterialRequisition link
      // ----------------------------------------------------------------------
      console.log("🔍 [1/5] Checking Purchase Orders lacking valid SMR linkages...");

      const unlinkedPOs = await tx.$queryRaw<
        Array<{ id: string; code: string; projectId: string; status: string; createdAt: Date }>
      >`
        SELECT po."id", po."code", po."projectId", po."status", po."createdAt"
        FROM "PurchaseOrder" po
        LEFT JOIN "SiteMaterialRequisition" smr ON po."requisitionId" = smr."id"
        WHERE (po."requisitionId" IS NULL OR smr."id" IS NULL)
          AND po."projectId" IS NOT NULL
      `;

      if (unlinkedPOs.length > 0) {
        console.log(`   ⚡ Found ${unlinkedPOs.length} Purchase Order(s) without valid SMR. Healing...`);

        for (const po of unlinkedPOs) {
          const healedSmrId = `smr-auto-healed-${po.id}`;
          const smrCode = `SMR-HEALED-${po.code}`;
          const targetStatus = ["FULLY_RECEIVED", "ORDERED"].includes(po.status)
            ? "PO_CREATED"
            : po.status === "APPROVED"
            ? "APPROVED"
            : "DRAFT";

          const now = new Date();
          const notes = `Automated reconciliation to restore missing SMR linkage for PO ${po.code}`;

          if (isPostgres) {
            await tx.$executeRaw`
              INSERT INTO "SiteMaterialRequisition" (
                "id", "code", "projectId", "status", "requestedBy", "requiredDate", "notes", "createdAt", "updatedAt"
              )
              VALUES (
                ${healedSmrId},
                ${smrCode},
                ${po.projectId},
                ${targetStatus},
                'SYSTEM_REPAIR_JOB',
                ${po.createdAt},
                ${notes},
                ${po.createdAt},
                NOW()
              )
              ON CONFLICT ("id") DO NOTHING
            `;
          } else {
            await tx.$executeRaw`
              INSERT OR IGNORE INTO "SiteMaterialRequisition" (
                "id", "code", "projectId", "status", "requestedBy", "requiredDate", "notes", "createdAt", "updatedAt"
              )
              VALUES (
                ${healedSmrId},
                ${smrCode},
                ${po.projectId},
                ${targetStatus},
                'SYSTEM_REPAIR_JOB',
                ${po.createdAt},
                ${notes},
                ${po.createdAt},
                ${now}
              )
            `;
          }

          await tx.$executeRaw`
            UPDATE "PurchaseOrder"
            SET "requisitionId" = ${healedSmrId}
            WHERE "id" = ${po.id}
          `;

          report.smrHealedCount++;
        }
        console.log(`   ✅ Restored ${report.smrHealedCount} SMR header linkages.`);
      } else {
        console.log("   ✅ All Purchase Orders have valid SMR references.");
      }

      // ----------------------------------------------------------------------
      // Step 2: Reconcile PoItems missing SiteMaterialRequisitionItem link
      // ----------------------------------------------------------------------
      console.log("\n🔍 [2/5] Checking PoItems lacking SiteMaterialRequisitionItem linkages...");

      const unlinkedPoItems = await tx.$queryRaw<
        Array<{
          id: string;
          poId: string;
          requisitionId: string;
          description: string;
          quantity: number;
          unitPrice: number;
        }>
      >`
        SELECT 
          poi."id",
          poi."poId",
          po."requisitionId",
          poi."description",
          poi."quantity",
          poi."unitPrice"
        FROM "PoItem" poi
        JOIN "PurchaseOrder" po ON poi."poId" = po."id"
        LEFT JOIN "SiteMaterialRequisitionItem" smri ON poi."requisitionItemId" = smri."id"
        WHERE (poi."requisitionItemId" IS NULL OR smri."id" IS NULL)
          AND po."requisitionId" IS NOT NULL
      `;

      if (unlinkedPoItems.length > 0) {
        console.log(`   ⚡ Found ${unlinkedPoItems.length} PoItem(s) lacking SMR item link. Healing...`);

        for (const item of unlinkedPoItems) {
          const healedSmriId = `smri-auto-healed-${item.id}`;
          const estimatedCost = roundToTwoDecimals(item.quantity * item.unitPrice);

          if (isPostgres) {
            await tx.$executeRaw`
              INSERT INTO "SiteMaterialRequisitionItem" (
                "id", "requisitionId", "description", "quantity", "unit", "estimatedCost"
              )
              VALUES (
                ${healedSmriId},
                ${item.requisitionId},
                ${item.description},
                ${item.quantity},
                'PCS',
                ${estimatedCost}
              )
              ON CONFLICT ("id") DO NOTHING
            `;
          } else {
            await tx.$executeRaw`
              INSERT OR IGNORE INTO "SiteMaterialRequisitionItem" (
                "id", "requisitionId", "description", "quantity", "unit", "estimatedCost"
              )
              VALUES (
                ${healedSmriId},
                ${item.requisitionId},
                ${item.description},
                ${item.quantity},
                'PCS',
                ${estimatedCost}
              )
            `;
          }

          await tx.$executeRaw`
            UPDATE "PoItem"
            SET "requisitionItemId" = ${healedSmriId}
            WHERE "id" = ${item.id}
          `;

          report.smrItemsHealedCount++;
        }
        console.log(`   ✅ Restored ${report.smrItemsHealedCount} SMR item references.`);
      } else {
        console.log("   ✅ All PoItems have valid SMR item references.");
      }

      // ----------------------------------------------------------------------
      // Step 3: Repair VendorBillItem rounding discrepancies
      // ----------------------------------------------------------------------
      console.log("\n🔍 [3/5] Verifying VendorBill line math & decimal precision...");

      const billItemsToFix = isPostgres
        ? await tx.$queryRaw<
            Array<{ id: string; quantityBilled: number; unitPrice: number; totalExVat: number }>
          >`
            SELECT "id", "quantityBilled", "unitPrice", "totalExVat"
            FROM "VendorBillItem"
            WHERE ABS("totalExVat" - ROUND(("quantityBilled" * "unitPrice")::numeric, 2)) > 0.001
          `
        : await tx.$queryRaw<
            Array<{ id: string; quantityBilled: number; unitPrice: number; totalExVat: number }>
          >`
            SELECT "id", "quantityBilled", "unitPrice", "totalExVat"
            FROM "VendorBillItem"
            WHERE ABS("totalExVat" - ROUND("quantityBilled" * "unitPrice", 2)) > 0.001
          `;

      if (billItemsToFix.length > 0) {
        console.log(`   ⚡ Correcting ${billItemsToFix.length} VendorBillItem total calculation(s)...`);
        for (const line of billItemsToFix) {
          const correctedTotal = roundToTwoDecimals(line.quantityBilled * line.unitPrice);
          await tx.$executeRaw`
            UPDATE "VendorBillItem"
            SET "totalExVat" = ${correctedTotal}
            WHERE "id" = ${line.id}
          `;
          report.vendorBillItemsHealedCount++;
        }
        console.log(`   ✅ Corrected ${report.vendorBillItemsHealedCount} bill item total calculations.`);
      } else {
        console.log("   ✅ All VendorBill line totals are mathematically consistent.");
      }

      // ----------------------------------------------------------------------
      // Step 4: Repair VendorBill Header subtotals & 15% VAT
      // ----------------------------------------------------------------------
      console.log("\n🔍 [4/5] Reconciling VendorBill header aggregates & 15% VAT...");

      const billsToReconcile = isPostgres
        ? await tx.$queryRaw<
            Array<{
              id: string;
              subtotal: number;
              vatAmount: number;
              totalAmount: number;
              linesSum: number;
            }>
          >`
            SELECT 
              vb."id",
              vb."subtotal",
              vb."vatAmount",
              vb."totalAmount",
              COALESCE(ROUND(SUM(vbi."totalExVat")::numeric, 2), 0) AS "linesSum"
            FROM "VendorBill" vb
            JOIN "VendorBillItem" vbi ON vb."id" = vbi."billId"
            GROUP BY vb."id", vb."subtotal", vb."vatAmount", vb."totalAmount"
            HAVING ABS(vb."subtotal" - ROUND(SUM(vbi."totalExVat")::numeric, 2)) > 0.01
               OR ABS(vb."totalAmount" - (ROUND(SUM(vbi."totalExVat")::numeric, 2) + ROUND((ROUND(SUM(vbi."totalExVat")::numeric, 2) * 0.15)::numeric, 2))) > 0.01
          `
        : await tx.$queryRaw<
            Array<{
              id: string;
              subtotal: number;
              vatAmount: number;
              totalAmount: number;
              linesSum: number;
            }>
          >`
            SELECT 
              vb."id",
              vb."subtotal",
              vb."vatAmount",
              vb."totalAmount",
              COALESCE(ROUND(SUM(vbi."totalExVat"), 2), 0) AS "linesSum"
            FROM "VendorBill" vb
            JOIN "VendorBillItem" vbi ON vb."id" = vbi."billId"
            GROUP BY vb."id", vb."subtotal", vb."vatAmount", vb."totalAmount"
            HAVING ABS(vb."subtotal" - ROUND(SUM(vbi."totalExVat"), 2)) > 0.01
               OR ABS(vb."totalAmount" - (ROUND(SUM(vbi."totalExVat"), 2) + ROUND(ROUND(SUM(vbi."totalExVat"), 2) * 0.15, 2))) > 0.01
          `;

      if (billsToReconcile.length > 0) {
        console.log(`   ⚡ Reconciling header math for ${billsToReconcile.length} VendorBill(s)...`);
        for (const bill of billsToReconcile) {
          const subtotal = roundToTwoDecimals(bill.linesSum);
          const vatAmount = roundToTwoDecimals(subtotal * 0.15);
          const totalAmount = roundToTwoDecimals(subtotal + vatAmount);

          if (isPostgres) {
            await tx.$executeRaw`
              UPDATE "VendorBill"
              SET 
                "subtotal" = ${subtotal},
                "vatAmount" = ${vatAmount},
                "totalAmount" = ${totalAmount},
                "updatedAt" = NOW()
              WHERE "id" = ${bill.id}
            `;
          } else {
            await tx.$executeRaw`
              UPDATE "VendorBill"
              SET 
                "subtotal" = ${subtotal},
                "vatAmount" = ${vatAmount},
                "totalAmount" = ${totalAmount},
                "updatedAt" = ${new Date()}
              WHERE "id" = ${bill.id}
            `;
          }
          report.vendorBillsHealedCount++;
        }
        console.log(`   ✅ Reconciled ${report.vendorBillsHealedCount} VendorBill header aggregates.`);
      } else {
        console.log("   ✅ All VendorBill headers match line sums and 15% VAT.");
      }

      // ----------------------------------------------------------------------
      // Step 5: Repair InvoiceRequest cumulative IPC mathematics
      // ----------------------------------------------------------------------
      console.log("\n🔍 [5/5] Reconciling InvoiceRequest Cumulative Progress Claims...");

      const faultyInvoices = isPostgres
        ? await tx.$queryRaw<
            Array<{
              id: string;
              code: string;
              cumulativeWorkVal: number;
              previousWorkVal: number;
              currentWorkVal: number;
              retentionRate: number;
              retentionDeducted: number;
              advanceDeducted: number;
              netPayable: number;
            }>
          >`
            SELECT 
              "id", "code", "cumulativeWorkVal", "previousWorkVal", 
              "currentWorkVal", "retentionRate", "retentionDeducted", 
              "advanceDeducted", "netPayable"
            FROM "InvoiceRequest"
            WHERE "cumulativeWorkVal" > 0
              AND (
                ABS("currentWorkVal" - ("cumulativeWorkVal" - "previousWorkVal")) > 0.01
                OR ABS("retentionDeducted" - ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2)) > 0.01
                OR ABS("netPayable" - ROUND(("currentWorkVal" - ROUND(("currentWorkVal" * ("retentionRate" / 100.0))::numeric, 2) - "advanceDeducted")::numeric, 2)) > 0.01
              )
          `
        : await tx.$queryRaw<
            Array<{
              id: string;
              code: string;
              cumulativeWorkVal: number;
              previousWorkVal: number;
              currentWorkVal: number;
              retentionRate: number;
              retentionDeducted: number;
              advanceDeducted: number;
              netPayable: number;
            }>
          >`
            SELECT 
              "id", "code", "cumulativeWorkVal", "previousWorkVal", 
              "currentWorkVal", "retentionRate", "retentionDeducted", 
              "advanceDeducted", "netPayable"
            FROM "InvoiceRequest"
            WHERE "cumulativeWorkVal" > 0
              AND (
                ABS("currentWorkVal" - ("cumulativeWorkVal" - "previousWorkVal")) > 0.01
                OR ABS("retentionDeducted" - ROUND("currentWorkVal" * ("retentionRate" / 100.0), 2)) > 0.01
                OR ABS("netPayable" - ROUND("currentWorkVal" - ROUND("currentWorkVal" * ("retentionRate" / 100.0), 2) - "advanceDeducted", 2)) > 0.01
              )
          `;

      if (faultyInvoices.length > 0) {
        console.log(`   ⚡ Recalculating ${faultyInvoices.length} InvoiceRequest progress record(s)...`);

        for (const inv of faultyInvoices) {
          const expectedCurrent = roundToTwoDecimals(inv.cumulativeWorkVal - inv.previousWorkVal);
          const expectedRetention = roundToTwoDecimals(expectedCurrent * (inv.retentionRate / 100.0));
          const expectedNet = roundToTwoDecimals(expectedCurrent - expectedRetention - inv.advanceDeducted);

          if (isPostgres) {
            await tx.$executeRaw`
              UPDATE "InvoiceRequest"
              SET 
                "currentWorkVal" = ${expectedCurrent},
                "retentionDeducted" = ${expectedRetention},
                "netPayable" = ${expectedNet},
                "amount" = ${expectedNet},
                "updatedAt" = NOW()
              WHERE "id" = ${inv.id}
            `;
          } else {
            await tx.$executeRaw`
              UPDATE "InvoiceRequest"
              SET 
                "currentWorkVal" = ${expectedCurrent},
                "retentionDeducted" = ${expectedRetention},
                "netPayable" = ${expectedNet},
                "amount" = ${expectedNet},
                "updatedAt" = ${new Date()}
              WHERE "id" = ${inv.id}
            `;
          }
          report.invoicesHealedCount++;
        }
        console.log(`   ✅ Corrected calculations on ${report.invoicesHealedCount} InvoiceRequests.`);
      } else {
        console.log("   ✅ All InvoiceRequest IPC calculations are accurate.");
      }
    });

    console.log("\n===========================================================");
    console.log("🎉 Database Repair Summary:");
    console.log(`   • SMR Headers Synthesized:       ${report.smrHealedCount}`);
    console.log(`   • SMR Items Synthesized:         ${report.smrItemsHealedCount}`);
    console.log(`   • VendorBill Line Items Fixed:   ${report.vendorBillItemsHealedCount}`);
    console.log(`   • VendorBill Headers Balanced:   ${report.vendorBillsHealedCount}`);
    console.log(`   • IPC Claims Re-calculated:      ${report.invoicesHealedCount}`);
    console.log("===========================================================");
  } catch (error) {
    console.error("\n❌ Transaction failed. All changes rolled back cleanly:", error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
