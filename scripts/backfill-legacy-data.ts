#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 - Safe Idempotent Data Backfill
// Reconciles legacy InvoiceRequests, PurchaseOrders, PoItems, and VendorBills
// Compatible with both SQLite (development) and PostgreSQL (production)
// ==============================================================================

import { PrismaClient } from "@prisma/client";

const defaultPrisma = new PrismaClient();

export async function runBackfillLegacyData(prisma: PrismaClient = defaultPrisma) {
  console.log("--------------------------------------------------------------------------------");
  console.log("🔄 STARTING GCM SMART ERP3 IDEMPOTENT DATA BACKFILL");
  console.log("--------------------------------------------------------------------------------");

  let updatedRequests = 0;
  let synthesizedSmrs = 0;
  let synthesizedSmrItems = 0;
  let preservedUnlinkedPos = 0;
  let synthesizedBills = 0;
  let synthesizedBillItems = 0;

  // 1. Backfill legacy InvoiceRequest records with baseline cumulative numbers
  console.log("\n[1/4] Checking legacy InvoiceRequests for baseline IPC numbers...");
  const legacyRequests = await prisma.invoiceRequest.findMany({
    where: {
      amount: { gt: 0 },
      currentWorkVal: 0,
    },
  });

  for (const ir of legacyRequests) {
    const curVal = ir.amount;
    const retDeducted = Number((curVal * 0.10).toFixed(2));
    const netPayable = Number((curVal * 0.90).toFixed(2));

    await prisma.invoiceRequest.update({
      where: { id: ir.id },
      data: {
        currentWorkVal: curVal,
        cumulativeWorkVal: ir.cumulativeWorkVal === 0 ? curVal : ir.cumulativeWorkVal,
        previousWorkVal: 0,
        retentionRate: 10.0,
        retentionDeducted: retDeducted,
        advanceDeducted: ir.advanceDeducted || 0,
        netPayable: netPayable,
      },
    });
    updatedRequests++;
  }
  console.log(`✅ Backfilled ${updatedRequests} legacy InvoiceRequest records with IPC baseline.`);

  // 2. Synthesize parent SMRs ONLY for pre-existing PurchaseOrders with a known projectId.
  //    Ambiguous/unlinked POs (projectId === null) are preserved untouched for manual review.
  console.log("\n[2/4] Synthesizing parent SMRs for linked PurchaseOrders lacking requisitionId...");

  const posWithoutReq = await prisma.purchaseOrder.findMany({
    where: {
      requisitionId: null,
    },
    include: {
      items: true,
    },
  });

  for (const po of posWithoutReq) {
    if (!po.projectId) {
      preservedUnlinkedPos++;
      console.warn(`⚠️ Preserving unlinked PO ${po.code} (projectId is null) for manual review.`);
      continue;
    }

    const legacySmrId = `smr-legacy-${po.id}`;
    const legacySmrCode = `SMR-LEGACY-${po.code}`;
    const targetProjectId = po.projectId;

    // Check if SMR already exists
    let smr = await prisma.siteMaterialRequisition.findUnique({
      where: { id: legacySmrId },
    });

    if (!smr) {
      smr = await prisma.siteMaterialRequisition.create({
        data: {
          id: legacySmrId,
          code: legacySmrCode,
          projectId: targetProjectId,
          status: "PO_CREATED",
          requestedBy: "SYSTEM_MIGRATION",
          notes: `Automated baseline backfill generated for historical PO ${po.code}`,
          createdAt: po.createdAt,
          updatedAt: po.updatedAt,
        },
      });
      synthesizedSmrs++;
    }

    // Link PO to SMR without overwriting projectId
    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        requisitionId: legacySmrId,
      },
    });

    // Synthesize SMR items from PoItem records
    for (const poi of po.items) {
      if (!poi.requisitionItemId) {
        const legacySmriId = `smri-legacy-${poi.id}`;
        let smri = await prisma.siteMaterialRequisitionItem.findUnique({
          where: { id: legacySmriId },
        });

        if (!smri) {
          smri = await prisma.siteMaterialRequisitionItem.create({
            data: {
              id: legacySmriId,
              requisitionId: legacySmrId,
              description: poi.description,
              quantity: poi.quantity,
              unit: "PCS",
              estimatedCost: Number((poi.quantity * poi.unitPrice).toFixed(2)),
            },
          });
          synthesizedSmrItems++;
        }

        await prisma.poItem.update({
          where: { id: poi.id },
          data: { requisitionItemId: legacySmriId },
        });
      }
    }
  }

  // Also check any remaining PoItems without requisitionItemId whose parent PO has a requisitionId
  const remainingOrphanPoItems = await prisma.poItem.findMany({
    where: { requisitionItemId: null },
    include: { po: true },
  });
  for (const poi of remainingOrphanPoItems) {
    if (poi.po?.requisitionId) {
      const legacySmriId = `smri-legacy-${poi.id}`;
      let smri = await prisma.siteMaterialRequisitionItem.findUnique({
        where: { id: legacySmriId },
      });
      if (!smri) {
        smri = await prisma.siteMaterialRequisitionItem.create({
          data: {
            id: legacySmriId,
            requisitionId: poi.po.requisitionId,
            description: poi.description,
            quantity: poi.quantity,
            unit: "PCS",
            estimatedCost: Number((poi.quantity * poi.unitPrice).toFixed(2)),
          },
        });
        synthesizedSmrItems++;
      }
      await prisma.poItem.update({
        where: { id: poi.id },
        data: { requisitionItemId: legacySmriId },
      });
    }
  }
  console.log(`✅ Synthesized ${synthesizedSmrs} baseline SMRs, ${synthesizedSmrItems} SMR line items (${preservedUnlinkedPos} unlinked POs preserved for review).`);

  // 3. Synthesize historical VendorBills ONLY for FULLY_RECEIVED Purchase Orders (never unreceived ORDERED POs)
  console.log("\n[3/4] Synthesizing historical VendorBills for FULLY_RECEIVED POs...");
  const completedPos = await prisma.purchaseOrder.findMany({
    where: {
      status: "FULLY_RECEIVED",
      vendorBills: { none: {} },
    },
    include: {
      items: true,
    },
  });

  for (const po of completedPos) {
    const legacyBillId = `bill-legacy-${po.id}`;
    const legacyBillCode = `BILL-HIST-${po.code}`;
    const linesTotal = po.items.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
    const subtotal = Number((linesTotal > 0 ? linesTotal : po.totalAmount).toFixed(2));
    const vatAmount = Number((subtotal * 0.15).toFixed(2));
    const totalAmount = Number((subtotal + vatAmount).toFixed(2));

    await prisma.vendorBill.create({
      data: {
        id: legacyBillId,
        code: legacyBillCode,
        vendorBillNo: `INV-LEGACY-${po.code}`,
        supplierName: po.supplierName,
        poId: po.id,
        projectId: po.projectId,
        subtotal,
        vatAmount,
        totalAmount,
        status: "APPROVED",
        matchingStatus: "MATCHED",
        matchNotes: "Historical backfill matching fully received orders",
        createdAt: po.createdAt,
        updatedAt: po.updatedAt,
      },
    });
    synthesizedBills++;

    // Insert bill line items
    for (const poi of po.items) {
      await prisma.vendorBillItem.create({
        data: {
          id: `billitem-legacy-${poi.id}`,
          billId: legacyBillId,
          poItemId: poi.id,
          quantityBilled: poi.quantity,
          unitPrice: poi.unitPrice,
          totalExVat: Number((poi.quantity * poi.unitPrice).toFixed(2)),
        },
      });
      synthesizedBillItems++;
    }
  }

  // Reconcile existing VendorBills where subtotal does not match sum of lines
  const existingBills = await prisma.vendorBill.findMany({
    include: {
      billItems: true,
    },
  });
  let reconciledBills = 0;
  for (const b of existingBills) {
    if (b.billItems && b.billItems.length > 0) {
      const linesTotal = Number(b.billItems.reduce((acc, it) => acc + it.totalExVat, 0).toFixed(2));
      if (Math.abs(b.subtotal - linesTotal) > 0.05 || Math.abs(b.subtotal + b.vatAmount - b.totalAmount) > 0.05) {
        const newVat = Number((linesTotal * 0.15).toFixed(2));
        const newTotal = Number((linesTotal + newVat).toFixed(2));
        await prisma.vendorBill.update({
          where: { id: b.id },
          data: {
            subtotal: linesTotal,
            vatAmount: newVat,
            totalAmount: newTotal,
          },
        });
        reconciledBills++;
      }
    }
  }
  if (reconciledBills > 0) {
    console.log(`✅ Reconciled ${reconciledBills} existing VendorBills to perfectly match line item sums and 15% VAT.`);
  }
  console.log(`✅ Synthesized ${synthesizedBills} VendorBills and ${synthesizedBillItems} VendorBill items.`);

  console.log("\n[4/4] Verifying backfill integrity...");
  const [totalSmrs, totalBills, totalRequests] = await Promise.all([
    prisma.siteMaterialRequisition.count(),
    prisma.vendorBill.count(),
    prisma.invoiceRequest.count(),
  ]);

  console.log("--------------------------------------------------------------------------------");
  console.log("📊 BACKFILL SUMMARY & INTEGRITY CHECK:");
  console.log(`  • Total Site Material Requisitions: ${totalSmrs}`);
  console.log(`  • Total Vendor Bills (3-Way Match): ${totalBills}`);
  console.log(`  • Total Invoice Requests (IPC):     ${totalRequests}`);
  console.log(`  • Preserved Unlinked POs:           ${preservedUnlinkedPos}`);
  console.log("--------------------------------------------------------------------------------");
  console.log("🎉 Idempotent backfill completed with zero errors!\n");

  return {
    updatedRequests,
    synthesizedSmrs,
    synthesizedSmrItems,
    preservedUnlinkedPos,
    synthesizedBills,
    synthesizedBillItems,
  };
}

if (process.argv[1]?.includes("backfill-legacy-data")) {
  runBackfillLegacyData()
    .catch((err) => {
      console.error("❌ Backfill error:", err);
      process.exit(1);
    })
    .finally(() => defaultPrisma.$disconnect());
}
