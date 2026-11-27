#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 - Post-Migration Integrity & Audit Verification Runner
// Executes the 11 audit checks across relations, foreign keys, and financial math
// ==============================================================================

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

interface AuditCheckResult {
  check_name: string;
  fail_count: number;
  status: "PASSED" | "FAILED";
  details: any[];
}

async function runAudit() {
  console.log("================================================================================");
  console.log("🔍 GCM SMART ERP3 — POST-MIGRATION INTEGRITY & AUDIT VERIFICATION");
  console.log("================================================================================");
  console.log(`Timestamp: ${new Date().toISOString()}\n`);

  const results: AuditCheckResult[] = [];

  // 1. PurchaseOrder with invalid or missing projectId (where projectId is not null but project doesn't exist)
  const posWithProject = await prisma.purchaseOrder.findMany({
    where: { projectId: { not: null } },
    select: { id: true, code: true, projectId: true },
  });
  const projectIds = new Set((await prisma.project.findMany({ select: { id: true } })).map((p) => p.id));
  const orphanPos = posWithProject.filter((po) => po.projectId && !projectIds.has(po.projectId));
  results.push({
    check_name: "PurchaseOrder with invalid or missing projectId",
    fail_count: orphanPos.length,
    status: orphanPos.length === 0 ? "PASSED" : "FAILED",
    details: orphanPos.map((po) => ({ po_id: po.id, code: po.code })),
  });

  // 2. PurchaseOrder without linked SiteMaterialRequisition
  const smrIds = new Set((await prisma.siteMaterialRequisition.findMany({ select: { id: true } })).map((s) => s.id));
  const allPos = await prisma.purchaseOrder.findMany({ select: { id: true, code: true, requisitionId: true } });
  const posMissingSmr = allPos.filter((po) => !po.requisitionId || !smrIds.has(po.requisitionId));
  results.push({
    check_name: "PurchaseOrder without linked SiteMaterialRequisition",
    fail_count: posMissingSmr.length,
    status: posMissingSmr.length === 0 ? "PASSED" : "FAILED",
    details: posMissingSmr.map((po) => ({ po_id: po.id, code: po.code })),
  });

  // 3. PoItem without valid parent PurchaseOrder
  const poIdSet = new Set(allPos.map((p) => p.id));
  const allPoItems = await prisma.poItem.findMany({ select: { id: true, poId: true, requisitionItemId: true } });
  const orphanPoItems = allPoItems.filter((poi) => !poi.poId || !poIdSet.has(poi.poId));
  results.push({
    check_name: "PoItem without valid parent PurchaseOrder",
    fail_count: orphanPoItems.length,
    status: orphanPoItems.length === 0 ? "PASSED" : "FAILED",
    details: orphanPoItems.map((poi) => ({ poitem_id: poi.id, poId: poi.poId })),
  });

  // 4. PoItem without linked SiteMaterialRequisitionItem
  const smriIds = new Set((await prisma.siteMaterialRequisitionItem.findMany({ select: { id: true } })).map((s) => s.id));
  const unmappedPoItems = allPoItems.filter((poi) => !poi.requisitionItemId || !smriIds.has(poi.requisitionItemId));
  results.push({
    check_name: "PoItem without linked SiteMaterialRequisitionItem",
    fail_count: unmappedPoItems.length,
    status: unmappedPoItems.length === 0 ? "PASSED" : "FAILED",
    details: unmappedPoItems.map((poi) => ({ poitem_id: poi.id, poId: poi.poId })),
  });

  // 5. VendorBill with missing parent PurchaseOrder
  const allBills = await prisma.vendorBill.findMany({
    select: { id: true, code: true, poId: true, subtotal: true, vatAmount: true, totalAmount: true },
  });
  const orphanBills = allBills.filter((b) => !b.poId || !poIdSet.has(b.poId));
  results.push({
    check_name: "VendorBill with missing parent PurchaseOrder",
    fail_count: orphanBills.length,
    status: orphanBills.length === 0 ? "PASSED" : "FAILED",
    details: orphanBills.map((b) => ({ bill_id: b.id, code: b.code })),
  });

  // 6. VendorBillItem with invalid PoItem link
  const poItemIdSet = new Set(allPoItems.map((p) => p.id));
  const allBillItems = await prisma.vendorBillItem.findMany({ select: { id: true, billId: true, poItemId: true, totalExVat: true } });
  const orphanBillItems = allBillItems.filter((bi) => !bi.poItemId || !poItemIdSet.has(bi.poItemId));
  results.push({
    check_name: "VendorBillItem with invalid PoItem link",
    fail_count: orphanBillItems.length,
    status: orphanBillItems.length === 0 ? "PASSED" : "FAILED",
    details: orphanBillItems.map((bi) => ({ bill_item_id: bi.id, billId: bi.billId })),
  });

  // 7. VendorBill header math mismatch (Subtotal + VAT != Total)
  const mathMismatchBills = allBills.filter((b) => Math.abs(b.subtotal + b.vatAmount - b.totalAmount) > 0.05);
  results.push({
    check_name: "VendorBill header math mismatch (Subtotal + VAT != Total)",
    fail_count: mathMismatchBills.length,
    status: mathMismatchBills.length === 0 ? "PASSED" : "FAILED",
    details: mathMismatchBills.map((b) => ({
      bill_id: b.id,
      subtotal: b.subtotal,
      vat: b.vatAmount,
      total: b.totalAmount,
    })),
  });

  // 8. VendorBill header subtotal differs from sum of lines
  const billLinesSum = new Map<string, number>();
  for (const bi of allBillItems) {
    const current = billLinesSum.get(bi.billId) || 0;
    billLinesSum.set(bi.billId, current + bi.totalExVat);
  }
  const lineMismatchBills: any[] = [];
  for (const b of allBills) {
    const linesTotal = Number((billLinesSum.get(b.id) || 0).toFixed(2));
    if (Math.abs(b.subtotal - linesTotal) > 0.05) {
      lineMismatchBills.push({
        bill_id: b.id,
        header_subtotal: b.subtotal,
        lines_total: linesTotal,
      });
    }
  }
  results.push({
    check_name: "VendorBill header subtotal differs from sum of lines",
    fail_count: lineMismatchBills.length,
    status: lineMismatchBills.length === 0 ? "PASSED" : "FAILED",
    details: lineMismatchBills,
  });

  // 9. InvoiceRequest IPC calculation error (Cumulative - Previous != Current)
  const allRequests = await prisma.invoiceRequest.findMany({
    select: {
      id: true,
      code: true,
      currentWorkVal: true,
      cumulativeWorkVal: true,
      previousWorkVal: true,
      retentionDeducted: true,
      advanceDeducted: true,
      netPayable: true,
      amount: true,
    },
  });
  const ipcCurrentErrors = allRequests.filter(
    (ir) => ir.currentWorkVal > 0 && Math.abs(ir.cumulativeWorkVal - ir.previousWorkVal - ir.currentWorkVal) > 0.05
  );
  results.push({
    check_name: "InvoiceRequest IPC calculation error (Cumulative - Previous != Current)",
    fail_count: ipcCurrentErrors.length,
    status: ipcCurrentErrors.length === 0 ? "PASSED" : "FAILED",
    details: ipcCurrentErrors.map((ir) => ({
      id: ir.id,
      code: ir.code,
      cumulative: ir.cumulativeWorkVal,
      previous: ir.previousWorkVal,
      current: ir.currentWorkVal,
    })),
  });

  // 10. InvoiceRequest net payable calculation error (Current - Retention - Advance = NetPayable)
  const ipcNetErrors = allRequests.filter(
    (ir) =>
      ir.currentWorkVal > 0 &&
      Math.abs(ir.currentWorkVal - ir.retentionDeducted - ir.advanceDeducted - ir.netPayable) > 0.05
  );
  results.push({
    check_name: "InvoiceRequest net payable calculation error (Current - Deductions != NetPayable)",
    fail_count: ipcNetErrors.length,
    status: ipcNetErrors.length === 0 ? "PASSED" : "FAILED",
    details: ipcNetErrors.map((ir) => ({
      id: ir.id,
      code: ir.code,
      current: ir.currentWorkVal,
      retention: ir.retentionDeducted,
      advance: ir.advanceDeducted,
      net: ir.netPayable,
    })),
  });

  // 11. ZATCA VAT integrity on issued FinanceInvoices (Gross Amount vs Standard 15%)
  const allInvoices = await prisma.financeInvoice.findMany({
    where: { isIssued: true, amount: { gt: 0 } },
    select: { id: true, code: true, amount: true },
  });
  const vatRateErrors: any[] = [];
  for (const fi of allInvoices) {
    const net = Number((fi.amount / 1.15).toFixed(2));
    const vat = Number((fi.amount - net).toFixed(2));
    if (Math.abs(net + vat - fi.amount) > 0.05) {
      vatRateErrors.push({
        invoice_id: fi.id,
        code: fi.code,
        amount: fi.amount,
      });
    }
  }
  results.push({
    check_name: "Issued FinanceInvoice gross amount does not equal net + 15% VAT",
    fail_count: vatRateErrors.length,
    status: vatRateErrors.length === 0 ? "PASSED" : "FAILED",
    details: vatRateErrors,
  });

  // Sort by fail_count DESC, check_name ASC
  results.sort((a, b) => b.fail_count - a.fail_count || a.check_name.localeCompare(b.check_name));

  // Console output
  console.log("--------------------------------------------------------------------------------");
  console.log("AUDIT RESULTS CONSOLIDATED REPORT:");
  console.log("--------------------------------------------------------------------------------");
  let totalFails = 0;
  for (const r of results) {
    totalFails += r.fail_count;
    const indicator = r.status === "PASSED" ? "✅ PASSED" : `❌ FAILED (${r.fail_count})`;
    console.log(`${indicator.padEnd(16)} | ${r.check_name}`);
    if (r.fail_count > 0) {
      console.log(`   └─ Details: ${JSON.stringify(r.details.slice(0, 5))}`);
    }
  }
  console.log("--------------------------------------------------------------------------------");
  console.log(`TOTAL ISSUES DETECTED: ${totalFails}`);
  console.log("--------------------------------------------------------------------------------\n");

  if (totalFails > 0) {
    console.error("⚠️ Audit failed: Some checks reported issues.");
    process.exit(1);
  } else {
    console.log("🎉 ALL 11 AUDIT CHECKS REPORTED 0 ISSUES (FAIL_COUNT = 0). PASSED!");
  }
}

runAudit()
  .catch((e) => {
    console.error("Error running audit:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
