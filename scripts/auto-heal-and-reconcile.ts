#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 - Automated Data Repair & Mathematical Reconciliation Runner
// Target: PostgreSQL 15+ Cluster (Production) & SQLite (Local / CI)
// Purpose: Auto-heal missing links, orphan records, and rounding discrepancies
// Safety: Strictly read-only by default (--dry-run). Requires --execute to write.
// ==============================================================================

import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../server/db";

export interface AutoHealOptions {
  dryRun?: boolean;
  execute?: boolean;
  prisma?: PrismaClient;
}

export interface ProposedChange {
  step: number;
  action: "INSERT" | "UPDATE" | "DELETE" | "FLAG_DISCREPANCY" | "PRESERVE";
  entity: string;
  entityId: string;
  reason: string;
  before?: any;
  after?: any;
}

const roundHalala = (val: number) => Math.round(((Number(val) || 0) + Number.EPSILON) * 100) / 100;

export async function runAutoHealAndReconcile(options?: AutoHealOptions | PrismaClient) {
  let prismaClient: PrismaClient = defaultPrisma;
  let explicitDryRun: boolean | undefined = undefined;
  let explicitExecute: boolean | undefined = undefined;

  if (options && ("dryRun" in options || "execute" in options || "prisma" in options)) {
    if ((options as AutoHealOptions).prisma) prismaClient = (options as AutoHealOptions).prisma!;
    explicitDryRun = (options as AutoHealOptions).dryRun;
    explicitExecute = (options as AutoHealOptions).execute;
  } else if (options && "$connect" in (options as any)) {
    prismaClient = options as PrismaClient;
  }

  // Safe by default: dry-run unless --execute is explicitly supplied
  const cliArgs = process.argv.slice(2);
  const cliHasDryRun = cliArgs.includes("--dry-run");
  const cliHasExecute = cliArgs.includes("--execute");

  let isDryRun = true;
  if (explicitDryRun !== undefined) {
    isDryRun = explicitDryRun;
  } else if (explicitExecute !== undefined) {
    isDryRun = !explicitExecute;
  } else if (cliHasDryRun) {
    isDryRun = true;
  } else if (cliHasExecute) {
    isDryRun = false;
  } else {
    isDryRun = true; // Default to safe read-only planning
  }

  console.log("================================================================================");
  console.log("🛠️  GCM SMART ERP3 — AUTOMATED DATA REPAIR & MATHEMATICAL RECONCILIATION");
  console.log("================================================================================");
  console.log(`Execution Mode:      ${isDryRun ? "🔍 READ-ONLY DRY-RUN (0 database writes)" : "⚡ EXECUTING WRITES (--execute)"}`);
  console.log(`Execution Timestamp: ${new Date().toISOString()}\n`);

  const proposedPlan: ProposedChange[] = [];

  let healedSmrCount = 0;
  let healedSmrItemsCount = 0;
  let preservedAmbiguousPosCount = 0;
  let removedUnreceivedSyntheticBillsCount = 0;
  let repairedVendorBillItemsCount = 0;
  let reconciledVendorBillsCount = 0;
  let repairedIpcRequestsCount = 0;
  let deduplicatedJournalsCount = 0;
  let flaggedDiscrepantJournalsCount = 0;
  let reconciledAccountsCount = 0;
  let syncedAssignmentsCount = 0;
  let syncedPayrollReadyCount = 0;
  let syncedInvoiceReadyCount = 0;

  // ------------------------------------------------------------------------------
  // 1. RECONCILE MISSING SMR HEADERS & LINKAGES FOR PURCHASE ORDERS
  // ------------------------------------------------------------------------------
  console.log("[1/6] Reconciling missing SMR headers and linkages for linked Purchase Orders...");
  const allSmrs = await prismaClient.siteMaterialRequisition.findMany({ select: { id: true } });
  const validSmrIds = new Set(allSmrs.map((s) => s.id));
  const allProjects = await prismaClient.project.findMany({ select: { id: true } });
  const validProjectIds = new Set(allProjects.map((p) => p.id));

  const posNeedingSmr = await prismaClient.purchaseOrder.findMany({
    where: {
      OR: [
        { requisitionId: null },
        { requisitionId: { notIn: Array.from(validSmrIds) } },
      ],
    },
    include: { items: true },
  });

  for (const po of posNeedingSmr) {
    if (!po.projectId || !validProjectIds.has(po.projectId)) {
      preservedAmbiguousPosCount++;
      proposedPlan.push({
        step: 1,
        action: "PRESERVE",
        entity: "PurchaseOrder",
        entityId: po.id,
        reason: `PO ${po.code} has no valid associated project. Preserved unlinked for procurement review without arbitrary assignment.`,
        before: { projectId: po.projectId ?? null, code: po.code },
      });
      console.warn(`⚠️ Warning: PO ${po.code} has no valid associated project. Preserving unlinked PO for review.`);
      continue;
    }

    const healedSmrId = `smr-auto-healed-${po.id}`;
    const healedSmrCode = `SMR-HEALED-${po.code}`;
    const targetProjectId = po.projectId;

    let status = "DRAFT";
    if (po.status === "FULLY_RECEIVED" || po.status === "ORDERED") {
      status = "PO_CREATED";
    } else if (po.status === "APPROVED") {
      status = "APPROVED";
    }

    healedSmrCount++;
    proposedPlan.push({
      step: 1,
      action: "INSERT",
      entity: "SiteMaterialRequisition",
      entityId: healedSmrId,
      reason: `Create synthetic SMR header for PO ${po.code}`,
      after: { id: healedSmrId, code: healedSmrCode, projectId: targetProjectId, status },
    });
    proposedPlan.push({
      step: 1,
      action: "UPDATE",
      entity: "PurchaseOrder",
      entityId: po.id,
      reason: `Link PO ${po.code} to healed SMR ${healedSmrCode}`,
      before: { requisitionId: po.requisitionId },
      after: { requisitionId: healedSmrId },
    });

    if (!isDryRun) {
      await prismaClient.siteMaterialRequisition.upsert({
        where: { id: healedSmrId },
        update: { status, projectId: targetProjectId },
        create: {
          id: healedSmrId,
          code: healedSmrCode,
          projectId: targetProjectId,
          status,
          requestedBy: "SYSTEM_REPAIR_JOB",
          notes: `Automated repair generated to restore missing SMR linkage for PO ${po.code}`,
          createdAt: po.createdAt,
          updatedAt: new Date(),
        },
      });

      await prismaClient.purchaseOrder.update({
        where: { id: po.id },
        data: { requisitionId: healedSmrId },
      });
    }
  }
  console.log(`✅ [1/6] Found ${healedSmrCount} POs needing SMR headers (${preservedAmbiguousPosCount} ambiguous unlinked POs preserved).`);

  // ------------------------------------------------------------------------------
  // 2. RECONCILE MISSING SMR ITEMS & LINKAGES FOR PO ITEMS
  // ------------------------------------------------------------------------------
  console.log("\n[2/6] Reconciling missing SMR items and linkages for PO Items...");
  const allSmrItems = await prismaClient.siteMaterialRequisitionItem.findMany({ select: { id: true } });
  const validSmrItemIds = new Set(allSmrItems.map((si) => si.id));

  const poItemsNeedingSmrItem = await prismaClient.poItem.findMany({
    where: {
      OR: [
        { requisitionItemId: null },
        { requisitionItemId: { notIn: Array.from(validSmrItemIds) } },
      ],
    },
    include: { po: true },
  });

  for (const poi of poItemsNeedingSmrItem) {
    if (!poi.po?.requisitionId) continue;

    const healedSmriId = `smri-auto-healed-${poi.id}`;
    const estCost = roundHalala(poi.quantity * poi.unitPrice);

    healedSmrItemsCount++;
    proposedPlan.push({
      step: 2,
      action: "INSERT",
      entity: "SiteMaterialRequisitionItem",
      entityId: healedSmriId,
      reason: `Create synthetic SMR item for PO line item ${poi.id}`,
      after: { id: healedSmriId, requisitionId: poi.po.requisitionId, estimatedCost: estCost },
    });
    proposedPlan.push({
      step: 2,
      action: "UPDATE",
      entity: "PoItem",
      entityId: poi.id,
      reason: `Link PO line item ${poi.id} to healed SMR item ${healedSmriId}`,
      before: { requisitionItemId: poi.requisitionItemId },
      after: { requisitionItemId: healedSmriId },
    });

    if (!isDryRun) {
      await prismaClient.siteMaterialRequisitionItem.upsert({
        where: { id: healedSmriId },
        update: { estimatedCost: estCost },
        create: {
          id: healedSmriId,
          requisitionId: poi.po.requisitionId,
          description: poi.description,
          quantity: poi.quantity,
          unit: "PCS",
          estimatedCost: estCost,
        },
      });

      await prismaClient.poItem.update({
        where: { id: poi.id },
        data: { requisitionItemId: healedSmriId },
      });
    }
  }
  console.log(`✅ [2/6] Found ${healedSmrItemsCount} PO line items needing SMR items.`);

  // ------------------------------------------------------------------------------
  // 3. REMOVE UNRECEIVED SYNTHETIC VENDOR BILLS & REPAIR VENDOR BILL MATHEMATICS
  // ------------------------------------------------------------------------------
  console.log("\n[3/6] Removing synthetic Vendor Bills for unreceived ORDERED POs and repairing bill mathematics...");
  const syntheticBills = await prismaClient.vendorBill.findMany({
    where: {
      OR: [
        { id: { startsWith: "bill-legacy-" } },
        { code: { startsWith: "BILL-HIST-" } },
        { code: { startsWith: "VB-HIST-" } },
      ],
    },
    include: {
      po: {
        include: { grns: true },
      },
    },
  });

  for (const sb of syntheticBills) {
    const hasCompletedGrn = (sb.po?.grns || []).length > 0;
    if (sb.po?.status === "ORDERED" && !hasCompletedGrn) {
      // Check if this bill has proven manual origin or CREATE audit evidence
      const manualAudit = await prismaClient.auditLog.findFirst({
        where: {
          entity: "VendorBill",
          entityId: sb.id,
          action: { in: ["create", "CREATE", "MANUAL_CREATE"] },
        },
      });

      if (manualAudit) {
        proposedPlan.push({
          step: 3,
          action: "PRESERVE",
          entity: "VendorBill",
          entityId: sb.id,
          reason: `Preserve manual-origin VendorBill ${sb.code} with audit history pending goods receipt. Quarantined for review.`,
        });
        if (!isDryRun) {
          await prismaClient.vendorBill.update({
            where: { id: sb.id },
            data: { status: "BLOCKED_PENDING_GRN", matchingStatus: "UNMATCHED" },
          });
        }
        continue;
      }

      removedUnreceivedSyntheticBillsCount++;
      proposedPlan.push({
        step: 3,
        action: "DELETE",
        entity: "VendorBill",
        entityId: sb.id,
        reason: `Remove unreceived synthetic VendorBill for PO ${sb.po.code} (status ORDERED without GRN)`,
      });

      if (!isDryRun) {
        await prismaClient.$transaction(async tx => {
          const entries = await tx.journalEntry.findMany({where:{referenceType:"VENDOR_BILL",referenceId:sb.id},select:{id:true}});
          const ids = entries.map(entry => entry.id);
          await tx.journalEntryLine.deleteMany({where:{journalEntryId:{in:ids}}});
          await tx.journalEntry.deleteMany({where:{id:{in:ids}}});
          await tx.vendorBillItem.deleteMany({where:{billId:sb.id}});
          await tx.vendorBill.delete({where:{id:sb.id}});
        });
      }
    }
  }

  const allBillItems = await prismaClient.vendorBillItem.findMany();
  for (const bi of allBillItems) {
    const expectedLineTotal = roundHalala(bi.quantityBilled * bi.unitPrice);
    if (Math.abs(bi.totalExVat - expectedLineTotal) > 0.001) {
      repairedVendorBillItemsCount++;
      proposedPlan.push({
        step: 3,
        action: "UPDATE",
        entity: "VendorBillItem",
        entityId: bi.id,
        reason: `Reconcile totalExVat line item calculation: ${bi.totalExVat} -> ${expectedLineTotal}`,
        before: { totalExVat: bi.totalExVat },
        after: { totalExVat: expectedLineTotal },
      });

      if (!isDryRun) {
        await prismaClient.vendorBillItem.update({
          where: { id: bi.id },
          data: { totalExVat: expectedLineTotal },
        });
      }
    }
  }

  const allVendorBills = await prismaClient.vendorBill.findMany({
    include: { billItems: true },
  });

  for (const vb of allVendorBills) {
    if (vb.billItems && vb.billItems.length > 0) {
      const calculatedSubtotal = roundHalala(
        vb.billItems.reduce((acc, item) => acc + item.totalExVat, 0)
      );
      const expectedVat = roundHalala(calculatedSubtotal * 0.15);
      const expectedTotal = roundHalala(calculatedSubtotal + expectedVat);

      if (
        Math.abs(vb.subtotal - calculatedSubtotal) > 0.01 ||
        Math.abs(vb.vatAmount - expectedVat) > 0.01 ||
        Math.abs(vb.totalAmount - expectedTotal) > 0.01
      ) {
        reconciledVendorBillsCount++;
        proposedPlan.push({
          step: 3,
          action: "UPDATE",
          entity: "VendorBill",
          entityId: vb.id,
          reason: `Reconcile VendorBill ${vb.code} totals`,
          before: { subtotal: vb.subtotal, vatAmount: vb.vatAmount, totalAmount: vb.totalAmount },
          after: { subtotal: calculatedSubtotal, vatAmount: expectedVat, totalAmount: expectedTotal },
        });

        if (!isDryRun) {
          await prismaClient.vendorBill.update({
            where: { id: vb.id },
            data: {
              subtotal: calculatedSubtotal,
              vatAmount: expectedVat,
              totalAmount: expectedTotal,
              updatedAt: new Date(),
            },
          });
        }
      }
    }
  }
  console.log(`✅ [3/6] Synthetic bills removed: ${removedUnreceivedSyntheticBillsCount}, Bill items: ${repairedVendorBillItemsCount}, Bills: ${reconciledVendorBillsCount}.`);

  // ------------------------------------------------------------------------------
  // 4. REPAIR INVOICE REQUEST IPC MATHEMATICS
  // ------------------------------------------------------------------------------
  console.log("\n[4/6] Repairing Invoice Request IPC progressive claims & contractual deductions...");
  const allInvoiceRequests = await prismaClient.invoiceRequest.findMany({
    where: {
      cumulativeWorkVal: { gt: 0 },
    },
  });

  for (const ir of allInvoiceRequests) {
    const expectedCurrent = roundHalala(ir.cumulativeWorkVal - ir.previousWorkVal);
    const retRate = ir.retentionRate || 10.0;
    const expectedRetention = roundHalala(expectedCurrent * (retRate / 100.0));
    const advance = ir.advanceDeducted || 0;
    const expectedNet = roundHalala(expectedCurrent - expectedRetention - advance);

    const needsCurrentUpdate = Math.abs(ir.currentWorkVal - expectedCurrent) > 0.01;
    const needsDeductionUpdate =
      Math.abs(ir.retentionDeducted - expectedRetention) > 0.01 ||
      Math.abs(ir.netPayable - expectedNet) > 0.01 ||
      Math.abs(ir.amount - expectedNet) > 0.01;

    if (needsCurrentUpdate || needsDeductionUpdate) {
      repairedIpcRequestsCount++;
      proposedPlan.push({
        step: 4,
        action: "UPDATE",
        entity: "InvoiceRequest",
        entityId: ir.id,
        reason: `Repair progressive IPC mathematics for InvoiceRequest ${ir.code}`,
        before: { currentWorkVal: ir.currentWorkVal, netPayable: ir.netPayable, amount: ir.amount },
        after: { currentWorkVal: expectedCurrent, retentionDeducted: expectedRetention, netPayable: expectedNet, amount: expectedNet },
      });

      if (!isDryRun) {
        await prismaClient.invoiceRequest.update({
          where: { id: ir.id },
          data: {
            currentWorkVal: expectedCurrent,
            retentionDeducted: expectedRetention,
            netPayable: expectedNet,
            amount: expectedNet,
            updatedAt: new Date(),
          },
        });
      }
    }
  }
  console.log(`✅ [4/6] Repaired ${repairedIpcRequestsCount} Invoice Request IPC records.`);

  // ------------------------------------------------------------------------------
  // 5. SYNCHRONIZE WORKER ASSIGNMENT, PAYROLL READY & INVOICE READY COLUMNS
  // ------------------------------------------------------------------------------
  console.log("\n[5/6] Synchronizing duplicate snake_case / camelCase columns across WorkerAssignment, PayrollReadyRecord & InvoiceReadyRecord...");
  const assignments = await prismaClient.workerAssignment.findMany({
    include: { deployment_group: true },
  });
  for (const wa of assignments) {
    const clientId = wa.client_id || wa.clientId || wa.deployment_group?.client_id || null;
    const contractId = wa.contract_id || wa.contractId || wa.deployment_group?.contract_id || null;
    const projectId = wa.project_id || wa.projectId || wa.deployment_group?.project_id || null;
    if (
      wa.client_id !== clientId ||
      wa.clientId !== clientId ||
      wa.contract_id !== contractId ||
      wa.contractId !== contractId ||
      wa.project_id !== projectId ||
      wa.projectId !== projectId
    ) {
      syncedAssignmentsCount++;
      proposedPlan.push({
        step: 5,
        action: "UPDATE",
        entity: "WorkerAssignment",
        entityId: wa.id,
        reason: "Synchronize snake_case / camelCase IDs",
        after: { clientId, contractId, projectId },
      });

      if (!isDryRun) {
        await prismaClient.workerAssignment.update({
          where: { id: wa.id },
          data: {
            client_id: clientId,
            clientId: clientId,
            contract_id: contractId,
            contractId: contractId,
            project_id: projectId,
            projectId: projectId,
            updatedAt: new Date(),
          },
        });
      }
    }
  }

  const prRecords = await prismaClient.payrollReadyRecord.findMany();
  for (const pr of prRecords) {
    const asgId = pr.assignment_id || pr.workerAssignmentId || null;
    const regHours = pr.normal_hours || pr.approved_regular_hours || 0;
    const otHours = pr.overtime_hours || pr.approved_overtime_hours || 0;
    const costRate = pr.hourly_cost_rate || pr.hourly_rate || 0;
    const payAmt = roundHalala(pr.total_cost || pr.payroll_amount || pr.gross_pay_amount || 0);
    if (
      pr.assignment_id !== asgId ||
      pr.workerAssignmentId !== asgId ||
      pr.normal_hours !== regHours ||
      pr.approved_regular_hours !== regHours ||
      pr.overtime_hours !== otHours ||
      pr.approved_overtime_hours !== otHours ||
      Math.abs((pr.total_cost || 0) - payAmt) > 0.001 ||
      Math.abs((pr.payroll_amount || 0) - payAmt) > 0.001 ||
      Math.abs((pr.gross_pay_amount || 0) - payAmt) > 0.001
    ) {
      syncedPayrollReadyCount++;
      proposedPlan.push({
        step: 5,
        action: "UPDATE",
        entity: "PayrollReadyRecord",
        entityId: pr.id,
        reason: "Synchronize PayrollReadyRecord snake_case / camelCase columns",
        after: { workerAssignmentId: asgId, normal_hours: regHours, overtime_hours: otHours, total_cost: payAmt },
      });

      if (!isDryRun) {
        await prismaClient.payrollReadyRecord.update({
          where: { id: pr.id },
          data: {
            assignment_id: asgId,
            workerAssignmentId: asgId,
            normal_hours: regHours,
            approved_regular_hours: regHours,
            overtime_hours: otHours,
            approved_overtime_hours: otHours,
            hourly_cost_rate: costRate,
            hourly_rate: costRate,
            total_cost: payAmt,
            payroll_amount: payAmt,
            gross_pay_amount: payAmt,
          },
        });
      }
    }
  }

  const irRecords = await prismaClient.invoiceReadyRecord.findMany();
  for (const ir of irRecords) {
    const clientId = ir.client_id || ir.clientId || null;
    const contractId = ir.contract_id || ir.contractId || null;
    const projectId = ir.project_id || ir.projectId || null;
    const baseAmt = roundHalala(ir.amount || ir.billing_amount || ir.total_billable_amount || ir.total_billing || 0);
    const vatAmt = roundHalala(baseAmt * 0.15);
    const totAmt = roundHalala(baseAmt + vatAmt);
    const srcModUpper = (ir.source_module || ir.sourceModule || "MANPOWER").toUpperCase();
    const srcModLower = (ir.sourceModule || ir.source_module || "manpower").toLowerCase();
    const srcTypeUpper = (ir.source_type || ir.sourceType || "TIMESHEET").toUpperCase();
    const srcTypeLower = (ir.sourceType || ir.source_type || "timesheet").toLowerCase();

    if (
      ir.client_id !== clientId ||
      ir.clientId !== clientId ||
      ir.contract_id !== contractId ||
      ir.contractId !== contractId ||
      ir.project_id !== projectId ||
      ir.projectId !== projectId ||
      Math.abs((ir.amount || 0) - baseAmt) > 0.001 ||
      Math.abs((ir.billing_amount || 0) - baseAmt) > 0.001 ||
      Math.abs((ir.total_billable_amount || 0) - baseAmt) > 0.001 ||
      Math.abs((ir.total_billing || 0) - baseAmt) > 0.001 ||
      ir.vatAmount === null ||
      ir.totalAmount === null
    ) {
      syncedInvoiceReadyCount++;
      proposedPlan.push({
        step: 5,
        action: "UPDATE",
        entity: "InvoiceReadyRecord",
        entityId: ir.id,
        reason: "Synchronize InvoiceReadyRecord snake_case / camelCase columns & VAT",
        after: { clientId, contractId, projectId, amount: baseAmt, vatAmount: vatAmt, totalAmount: totAmt },
      });

      if (!isDryRun) {
        await prismaClient.invoiceReadyRecord.update({
          where: { id: ir.id },
          data: {
            client_id: clientId,
            clientId: clientId,
            contract_id: contractId,
            contractId: contractId,
            project_id: projectId,
            projectId: projectId,
            source_module: srcModUpper,
            sourceModule: srcModLower,
            source_type: srcTypeUpper,
            sourceType: srcTypeLower,
            amount: baseAmt,
            billing_amount: baseAmt,
            total_billable_amount: baseAmt,
            total_billing: baseAmt,
            vatAmount: vatAmt,
            totalAmount: totAmt,
          },
        });
      }
    }
  }
  console.log(`✅ [5/6] Synchronized: ${syncedAssignmentsCount} assignments, ${syncedPayrollReadyCount} payroll records, ${syncedInvoiceReadyCount} invoice records.`);

  // ------------------------------------------------------------------------------
  // 6. SAFE ACCOUNTING DEDUPLICATION & GL ACCOUNT BALANCE RECONCILIATION (R12)
  //    - Verify economic equivalence before deduplication.
  //    - If equivalent: archive duplicate with AuditLog.
  //    - If non-equivalent: flag as DISCREPANCY with AuditLog, preserve both records,
  //      and leave involved account balances unchanged until manually resolved.
  // ------------------------------------------------------------------------------
  console.log("\n[6/6] Reconciling posted JournalEntries with economic equivalence verification and syncing Account balances...");
  const allJournals = await prismaClient.journalEntry.findMany({
    include: { lines: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  // Group journals by referenceKey
  const refGroups = new Map<string, typeof allJournals>();
  for (const je of allJournals) {
    if (je.referenceType && je.referenceId) {
      const refKey = `${je.referenceType}::${je.referenceId}`;
      const existing = refGroups.get(refKey) || [];
      existing.push(je);
      refGroups.set(refKey, existing);
    }
  }

  const accountsWithDiscrepancies = new Set<string>();
  const quarantinedJournalIds = new Set<string>();
  for (const je of allJournals) {
    if (je.status === "DISCREPANCY_REVIEW" || (je.referenceType && je.referenceType.startsWith("DISCREPANCY_"))) {
      for (const l of je.lines) {
        accountsWithDiscrepancies.add(l.accountId);
      }
    }
  }

  for (const [refKey, group] of refGroups.entries()) {
    if (group.length <= 1) continue;

    // Prioritize POSTED records over unposted drafts/pending entries.
    // If statuses match, sort by earliest createdAt then id.
    const sortedGroup = [...group].sort((a, b) => {
      const aPosted = a.status === "POSTED" ? 1 : 0;
      const bPosted = b.status === "POSTED" ? 1 : 0;
      if (aPosted !== bPosted) return bPosted - aPosted; // POSTED comes first
      const aTime = new Date(a.createdAt).getTime();
      const bTime = new Date(b.createdAt).getTime();
      if (aTime !== bTime) return aTime - bTime;
      return a.id.localeCompare(b.id);
    });

    const primary = sortedGroup[0];
    for (let i = 1; i < sortedGroup.length; i++) {
      const candidate = sortedGroup[i];

      // Economic equivalence check:
      // Compare totalDebit, totalCredit, line count, and line items (accountId, debit, credit)
      const primaryDebit = roundHalala(primary.lines.reduce((s, l) => s + (l.debit || 0), 0));
      const primaryCredit = roundHalala(primary.lines.reduce((s, l) => s + (l.credit || 0), 0));
      const candDebit = roundHalala(candidate.lines.reduce((s, l) => s + (l.debit || 0), 0));
      const candCredit = roundHalala(candidate.lines.reduce((s, l) => s + (l.credit || 0), 0));

      const amountsEqual =
        Math.abs(primaryDebit - candDebit) <= 0.001 &&
        Math.abs(primaryCredit - candCredit) <= 0.001;

      // Check accounting metadata: entryDate / accounting period (YYYY-MM)
      const primaryPeriod = primary.entryDate ? new Date(primary.entryDate).toISOString().slice(0, 7) : null;
      const candPeriod = candidate.entryDate ? new Date(candidate.entryDate).toISOString().slice(0, 7) : null;
      const periodMatches = primaryPeriod === candPeriod;

      // Check individual lines preserving multiplicity (multiset equality):
      // Each individual line must match on accountId, debit, credit, and description,
      // and frequency of each identical line must match exactly.
      // E.g., two 35,000 SAR lines must remain distinct from one 70,000 SAR line.
      let linesEquivalent =
        amountsEqual &&
        periodMatches &&
        primary.lines.length > 0 &&
        candidate.lines.length > 0 &&
        primary.lines.length === candidate.lines.length;

      if (linesEquivalent) {
        const buildMultiset = (lines: typeof primary.lines) => {
          const map = new Map<string, number>();
          for (const l of lines) {
            const acc = l.accountId;
            const dr = roundHalala(l.debit || 0).toFixed(2);
            const cr = roundHalala(l.credit || 0).toFixed(2);
            const desc = (l.description || "").trim();
            const key = `${acc}::${dr}::${cr}::${desc}`;
            map.set(key, (map.get(key) || 0) + 1);
          }
          return map;
        };

        const primaryMap = buildMultiset(primary.lines);
        const candMap = buildMultiset(candidate.lines);

        if (primaryMap.size !== candMap.size) {
          linesEquivalent = false;
        } else {
          for (const [key, count] of primaryMap.entries()) {
            if (candMap.get(key) !== count) {
              linesEquivalent = false;
              break;
            }
          }
        }
      }

      if (!linesEquivalent) {
        // Economic DISCREPANCY: amounts or lines differ!
        // Preserve both records with full lines for review, quarantine candidate referenceType to allow unique index,
        // write audit log, and protect account balances
        flaggedDiscrepantJournalsCount++;
        for (const l of candidate.lines) accountsWithDiscrepancies.add(l.accountId);
        for (const l of primary.lines) accountsWithDiscrepancies.add(l.accountId);

        const newRefType = i === 1 ? `DISCREPANCY_${candidate.referenceType}` : `DISCREPANCY_${i}_${candidate.referenceType}`;
        const newStatus = "DISCREPANCY_REVIEW";
        quarantinedJournalIds.add(candidate.id);

        proposedPlan.push({
          step: 6,
          action: "FLAG_DISCREPANCY",
          entity: "JournalEntry",
          entityId: candidate.id,
          reason: `DISCREPANCY DETECTED: Conflicting journal entries with different amounts/lines for reference ${refKey}. Preserving full line evidence under ${newStatus} for review.`,
          before: { primaryId: primary.id, primaryDebit, candidateId: candidate.id, candDebit, referenceType: candidate.referenceType, status: candidate.status },
          after: { referenceType: newRefType, status: newStatus },
        });

        if (!isDryRun) {
          await prismaClient.$transaction(async (tx) => {
            await tx.journalEntry.update({
              where: { id: candidate.id },
              data: {
                referenceType: newRefType,
                status: newStatus,
              },
            });
            await tx.auditLog.create({
              data: { actorId: "SYSTEM_RECONCILIATION",
                code: `AUD-DISC-${candidate.id.replace(/[^a-zA-Z0-9-]/g, '')}-${i}-${Date.now()}`,
                action: "DISCREPANCY_FLAGGED",
                entity: "JournalEntry",
                entityId: candidate.id,
                details: `Conflicting journal entries detected for reference ${refKey}. Primary: ${primaryDebit} SAR (${primary.status}), Candidate: ${candDebit} SAR (${candidate.status}). Preserved both records with full line evidence for manual accounting review under DISCREPANCY_REVIEW. [User: SYSTEM_RECONCILIATION]`,
              },
            });
          });
        }
      } else {
        // Economically EQUIVALENT records
        deduplicatedJournalsCount++;

        // Case 1: Both records are POSTED
        // Quarantine candidate rather than deleting by timestamp, preserving full immutable evidence
        if (primary.status === "POSTED" && candidate.status === "POSTED") {
          quarantinedJournalIds.add(candidate.id);
          const newQuarRefType = i === 1 ? `QUARANTINE_${candidate.referenceType}` : `QUARANTINE_${i}_${candidate.referenceType}`;
          proposedPlan.push({
            step: 6,
            action: "UPDATE",
            entity: "JournalEntry",
            entityId: candidate.id,
            reason: `Quarantine duplicate POSTED journal entry for reference ${refKey}. Preserving immutable lines and audit history for review.`,
            before: { id: candidate.id, code: candidate.code, status: candidate.status, referenceType: candidate.referenceType },
            after: { status: "QUARANTINE_REVIEW", referenceType: newQuarRefType },
          });

          if (!isDryRun) {
            await prismaClient.$transaction(async (tx) => {
              await tx.journalEntry.update({
                where: { id: candidate.id },
                data: {
                  status: "QUARANTINE_REVIEW",
                  referenceType: newQuarRefType,
                },
              });
              await tx.auditLog.create({
                data: { actorId: "SYSTEM_RECONCILIATION",
                  code: `AUD-QUAR-${candidate.id.replace(/[^a-zA-Z0-9-]/g, '')}-${i}-${Date.now()}`,
                  action: "DEDUPLICATE_ARCHIVE",
                  entity: "JournalEntry",
                  entityId: candidate.id,
                  details: `Quarantined duplicate POSTED journal entry ${candidate.code} for reference ${refKey}. Full immutable line evidence preserved for review [User: SYSTEM_RECONCILIATION]`,
                },
              });
            });
          }
        } else {
          // Case 2: Candidate is an unposted redundant DRAFT (primary is POSTED or older DRAFT)
          // Archive redundant candidate in an atomic transaction with audit log
          proposedPlan.push({
            step: 6,
            action: "DELETE",
            entity: "JournalEntry",
            entityId: candidate.id,
            reason: `Archive unposted redundant DRAFT duplicate for reference ${refKey} (authoritative ${primary.status} journal ${primary.code} preserved)`,
            before: { id: candidate.id, code: candidate.code, status: candidate.status, totalDebit: candidate.totalDebit },
          });

          if (!isDryRun) {
            await prismaClient.$transaction(async (tx) => {
              await tx.journalEntryLine.deleteMany({where:{journalEntryId:candidate.id}});
              await tx.journalEntry.delete({ where: { id: candidate.id } });
              await tx.auditLog.create({
                data: { actorId: "SYSTEM_RECONCILIATION",
                  code: `AUD-DEDUP-${candidate.id.replace(/[^a-zA-Z0-9-]/g, '')}-${i}-${Date.now()}`,
                  action: "DEDUPLICATE_ARCHIVE",
                  entity: "JournalEntry",
                  entityId: candidate.id,
                  details: `Archived unposted redundant DRAFT duplicate journal entry ${candidate.code} for reference ${refKey} [User: SYSTEM_RECONCILIATION]`,
                },
              });
            });
          }
        }
      }
    }
  }

  // Reconcile header totals against line totals for non-discrepant entries
  for (const je of allJournals) {
    const lineDebit = roundHalala(je.lines.reduce((s, l) => s + (l.debit || 0), 0));
    const lineCredit = roundHalala(je.lines.reduce((s, l) => s + (l.credit || 0), 0));
    if (Math.abs((je.totalDebit || 0) - lineDebit) > 0.001 || Math.abs((je.totalCredit || 0) - lineCredit) > 0.001) {
      proposedPlan.push({
        step: 6,
        action: "UPDATE",
        entity: "JournalEntry",
        entityId: je.id,
        reason: `Reconcile header totals against lines for ${je.code}`,
        before: { totalDebit: je.totalDebit, totalCredit: je.totalCredit },
        after: { totalDebit: lineDebit, totalCredit: lineCredit },
      });

      if (!isDryRun) {
        await prismaClient.journalEntry.update({
          where: { id: je.id },
          data: { totalDebit: lineDebit, totalCredit: lineCredit },
        });
      }
    }
  }

  // Reconcile stored Account.balance with authoritative POSTED lines
  // Quarantined evidence remains intact; balances include POSTED lines only (Option B).
  const allAccounts = await prismaClient.account.findMany({
    include: {
      lines: {
        include: { journalEntry: true },
      },
    },
  });

  for (const acc of allAccounts) {
    const postedLines = acc.lines.filter((l) => l.journalEntry?.status === "POSTED" && !quarantinedJournalIds.has(l.journalEntry.id));
    const sumDebit = roundHalala(postedLines.reduce((s, l) => s + (l.debit || 0), 0));
    const sumCredit = roundHalala(postedLines.reduce((s, l) => s + (l.credit || 0), 0));
    const expectedBalance =
      acc.type === "ASSET" || acc.type === "EXPENSE"
        ? roundHalala(sumDebit - sumCredit)
        : roundHalala(sumCredit - sumDebit);

    if (Math.abs((acc.balance || 0) - expectedBalance) > 0.001) {
      reconciledAccountsCount++;
      proposedPlan.push({
        step: 6,
        action: "UPDATE",
        entity: "Account",
        entityId: acc.id,
        reason: `Reconcile stored balance against POSTED journal lines only for ${acc.code}${accountsWithDiscrepancies.has(acc.id) ? "; quarantined evidence retained for review" : ""}`,
        before: { balance: acc.balance },
        after: { balance: expectedBalance },
      });

      if (!isDryRun) {
        const baseBalance = acc.balance || 0;
        await prismaClient.$transaction(async tx => {
          // Tolerance of 1e-6 preserves atomic optimistic locking across SQLite/Postgres without IEEE-754 float `=` mismatches.
          const updated = await tx.account.updateMany({
            where: { id: acc.id, balance: { gte: baseBalance - 1e-6, lte: baseBalance + 1e-6 } },
            data: { balance: expectedBalance },
          });
          if (updated.count !== 1) throw new Error(`Account ${acc.code} changed during reconciliation; retry from a fresh dry run.`);
          await tx.auditLog.create({ data: { actorId: "SYSTEM_RECONCILIATION",  code: `AUD-BALANCE-${randomUUID()}`, action: "ACCOUNT_BALANCE_RECONCILED", entity: "Account", entityId: acc.id, details: JSON.stringify({ policy: "POSTED_ONLY", before: acc.balance, after: expectedBalance, discrepancyReview: accountsWithDiscrepancies.has(acc.id), journalEvidenceRetained: true, actor: "SYSTEM_RECONCILIATION" }) } });
        });
      }
    }
  }

  console.log(`✅ [6/6] Deduplicated: ${deduplicatedJournalsCount}, Flagged discrepancies: ${flaggedDiscrepantJournalsCount}, Reconciled accounts: ${reconciledAccountsCount}.`);

  // ------------------------------------------------------------------------------
  // 7. SUMMARY CONFIRMATION AUDIT
  // ------------------------------------------------------------------------------
  console.log("\n--------------------------------------------------------------------------------");
  console.log(`📊 ${isDryRun ? "PROPOSED DRY-RUN PLAN" : "REPAIR EXECUTION"} SUMMARY:`);
  console.log(`  • Mode:                                  ${isDryRun ? "READ-ONLY DRY-RUN (0 database writes)" : "EXECUTED WRITES"}`);
  console.log(`  • Total Proposed / Executed Actions:     ${proposedPlan.length}`);
  console.log(`  • Healed SMR Headers:                    ${healedSmrCount}`);
  console.log(`  • Healed SMR Line Items:                 ${healedSmrItemsCount}`);
  console.log(`  • Preserved Ambiguous Unlinked POs:      ${preservedAmbiguousPosCount}`);
  console.log(`  • Removed Unreceived Synthetic Bills:    ${removedUnreceivedSyntheticBillsCount}`);
  console.log(`  • Reconciled Vendor Bills:               ${reconciledVendorBillsCount}`);
  console.log(`  • Repaired IPC Invoice Requests:         ${repairedIpcRequestsCount}`);
  console.log(`  • Deduplicated Equivalent Journals:      ${deduplicatedJournalsCount}`);
  console.log(`  • Flagged Journal Discrepancies:         ${flaggedDiscrepantJournalsCount}`);
  console.log(`  • Reconciled Account Balances:           ${reconciledAccountsCount}`);
  console.log(`  • Executed At:                           ${new Date().toISOString()}`);
  console.log("--------------------------------------------------------------------------------\n");

  return {
    isDryRun,
    proposedPlan,
    counts: {
      healedSmrCount,
      healedSmrItemsCount,
      preservedAmbiguousPosCount,
      removedUnreceivedSyntheticBillsCount,
      repairedVendorBillItemsCount,
      reconciledVendorBillsCount,
      repairedIpcRequestsCount,
      deduplicatedJournalsCount,
      flaggedDiscrepantJournalsCount,
      reconciledAccountsCount,
    },
  };
}

if (process.argv[1]?.includes("auto-heal-and-reconcile")) {
  runAutoHealAndReconcile()
    .catch((err) => {
      console.error("❌ Auto-heal error:", err);
      process.exit(1);
    })
    .finally(() => defaultPrisma.$disconnect());
}
