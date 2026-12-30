import { roundHalala, isSameActor, logAudit } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { postJournalEntry } from "../../services/journal-posting";

export type ChargeType = "FREIGHT" | "CUSTOMS" | "INSURANCE" | "HANDLING" | "OTHER";
export type AllocationBasis = "VALUE" | "QUANTITY" | "WEIGHT";

export interface AllocationLineInput {
  id: string;
  quantity: number;
  unitPrice: number;
  weightKg?: number | null;
}

export interface AllocationLineResult {
  id: string;
  allocatedAmount: number;
  driver: number;
}

/**
 * Allocate a monetary charge across lines in proportion to VALUE, QUANTITY, or WEIGHT.
 * Works in integer halalas; the last line absorbs any rounding remainder so the sum of
 * allocated amounts equals roundHalala(chargeAmount) to the exact halala.
 */
export function allocateChargeAcrossLines(
  chargeAmount: number,
  basis: AllocationBasis,
  lines: AllocationLineInput[]
): AllocationLineResult[] {
  const cleanTotal = roundHalala(chargeAmount);
  if (!lines.length) return [];
  const totalHalalas = Math.round(cleanTotal * 100);
  if (totalHalalas <= 0) {
    return lines.map((line) => ({ id: line.id, allocatedAmount: 0, driver: 0 }));
  }

  const normalizedBasis = String(basis || "VALUE").toUpperCase() as AllocationBasis;
  const rawDrivers = lines.map((line) => {
    const qty = Math.max(0, Number(line.quantity || 0));
    const price = Math.max(0, Number(line.unitPrice || 0));
    const unitWeight = line.weightKg != null && Number(line.weightKg) > 0 ? Number(line.weightKg) : 1;
    if (normalizedBasis === "QUANTITY") return qty;
    if (normalizedBasis === "WEIGHT") return qty * unitWeight;
    return qty * price;
  });

  const sumRaw = rawDrivers.reduce((acc, v) => acc + v, 0);
  const drivers = sumRaw > 0 ? rawDrivers : lines.map((line) => Math.max(0, Number(line.quantity || 0)) || 1);
  const totalDriver = drivers.reduce((acc, v) => acc + v, 0);

  let remainingHalalas = totalHalalas;
  const results: AllocationLineResult[] = [];

  for (let i = 0; i < lines.length; i++) {
    let shareHalalas: number;
    if (i === lines.length - 1) {
      shareHalalas = remainingHalalas;
    } else {
      const ideal = Math.round((totalHalalas * drivers[i]) / totalDriver);
      shareHalalas = Math.max(0, Math.min(remainingHalalas, ideal));
      remainingHalalas -= shareHalalas;
    }
    results.push({
      id: lines[i].id,
      allocatedAmount: roundHalala(shareHalalas / 100),
      driver: drivers[i],
    });
  }

  return results;
}

export function computeDriverValue(basis: AllocationBasis, line: AllocationLineInput): number {
  const qty = Math.max(0, Number(line.quantity || 0));
  const price = Math.max(0, Number(line.unitPrice || 0));
  const unitWeight = line.weightKg != null && Number(line.weightKg) > 0 ? Number(line.weightKg) : 1;
  const normalizedBasis = String(basis || "VALUE").toUpperCase() as AllocationBasis;
  if (normalizedBasis === "QUANTITY") return qty;
  if (normalizedBasis === "WEIGHT") return qty * unitWeight;
  return qty * price;
}

/**
 * Compute per-line landed cost enrichment for a Purchase Order (combines actual GRN item
 * allocations plus remaining approved PO charges allocated across PO lines).
 */
export function enrichPurchaseOrderWithLandedCosts<
  T extends {
    totalAmount: number;
    items: Array<{
      id: string;
      quantity: number;
      unitPrice: number;
      weightKg?: number | null;
      receivedQuantity: number;
      material?: { weightKg?: number | null } | null;
    }>;
    charges?: Array<{
      id: string;
      amount: number;
      vatAmount: number;
      allocationBasis: string;
      status: string;
      allocatedAmount: number;
    }>;
    grns?: Array<{
      id: string;
      totalGoodsValue?: number;
      totalChargesValue?: number;
      items?: Array<{
        poItemId: string;
        receivedQuantity: number;
        allocatedCharges: number;
        landedUnitCost: number;
        totalLandedValue: number;
      }>;
      charges?: Array<{
        id: string;
        amount: number;
        status: string;
        capitalizedAmount: number;
        expensedCogsAmount: number;
      }>;
    }>;
  }
>(po: T) {
  const charges = po.charges || [];
  const grns = po.grns || [];

  const actualByPoItem = new Map<string, number>();
  for (const grn of grns) {
    for (const gi of grn.items || []) {
      actualByPoItem.set(
        gi.poItemId,
        roundHalala((actualByPoItem.get(gi.poItemId) || 0) + Number(gi.allocatedCharges || 0))
      );
    }
  }

  // Allocate unallocated portion of APPROVED PO charges across remaining (or full) PO items
  const remainingLines: AllocationLineInput[] = po.items.map((item) => {
    const remainingQty = Math.max(0, Number(item.quantity || 0) - Number(item.receivedQuantity || 0));
    return {
      id: item.id,
      quantity: remainingQty > 0 ? remainingQty : Number(item.quantity || 0),
      unitPrice: Number(item.unitPrice || 0),
      weightKg: item.weightKg ?? item.material?.weightKg ?? null,
    };
  });

  const plannedByPoItem = new Map<string, number>();
  for (const charge of charges) {
    if (charge.status !== "APPROVED") continue;
    const unallocated = roundHalala(Number(charge.amount || 0) - Number(charge.allocatedAmount || 0));
    if (unallocated <= 0) continue;
    const allocs = allocateChargeAcrossLines(
      unallocated,
      (charge.allocationBasis as AllocationBasis) || "VALUE",
      remainingLines
    );
    for (const a of allocs) {
      plannedByPoItem.set(a.id, roundHalala((plannedByPoItem.get(a.id) || 0) + a.allocatedAmount));
    }
  }

  let totalAllocatedCharges = 0;
  const enrichedItems = po.items.map((item) => {
    const allocatedCharges = roundHalala(
      (actualByPoItem.get(item.id) || 0) + (plannedByPoItem.get(item.id) || 0)
    );
    totalAllocatedCharges = roundHalala(totalAllocatedCharges + allocatedCharges);
    const qty = Number(item.quantity || 0);
    const goodsTotal = roundHalala(qty * Number(item.unitPrice || 0));
    const totalLandedValue = roundHalala(goodsTotal + allocatedCharges);
    const landedUnitCost = qty > 0 ? roundHalala(totalLandedValue / qty) : roundHalala(item.unitPrice || 0);
    const allocatedChargesPerUnit = qty > 0 ? roundHalala(allocatedCharges / qty) : 0;

    return {
      ...item,
      allocatedCharges,
      allocatedChargesPerUnit,
      landedUnitCost,
      totalLandedValue,
    };
  });

  const totalApprovedCharges = roundHalala(
    charges
      .filter((c) => c.status === "APPROVED" || c.status === "APPLIED")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0)
  );
  const totalPendingCharges = roundHalala(
    charges
      .filter((c) => c.status === "PENDING_APPROVAL")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0)
  );
  const totalGrnCharges = roundHalala(
    grns
      .flatMap((g) => g.charges || [])
      .filter((c) => c.status === "APPROVED" || c.status === "APPLIED")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0)
  );

  const totalLandedAmount = roundHalala(Number(po.totalAmount || 0) + totalAllocatedCharges);

  return {
    ...po,
    items: enrichedItems,
    landedCostSummary: {
      goodsTotal: roundHalala(Number(po.totalAmount || 0)),
      totalApprovedCharges,
      totalPendingCharges,
      totalGrnCharges,
      totalAllocatedCharges,
      totalLandedAmount,
    },
  };
}

export interface GrnChargeApplicationResult {
  lineChargeMap: Map<string, number>;
  totalAllocatedCharges: number;
  chargesAccrued: number;
  chargesAccruedVat: number;
  chargesPayable: number;
  chargesPayableVat: number;
  chargeUpdates: Array<{
    chargeId: string;
    nextAllocatedAmount: number;
    nextAllocatedVatAmount: number;
    nextStatus: "APPROVED" | "APPLIED";
  }>;
}

/**
 * Compute how approved PO charges are pro-rated and allocated across the items
 * being received in a specific GRN.
 */
export function computeApprovedPoChargesForGrn(params: {
  poItems: Array<{
    id: string;
    quantity: number;
    unitPrice: number;
    receivedQuantity: number;
    weightKg?: number | null;
    materialWeightKg?: number | null;
  }>;
  receiptQuantities: Map<string, number>;
  approvedCharges: Array<{
    id: string;
    amount: number;
    vatAmount: number;
    allocatedAmount: number;
    allocatedVatAmount: number;
    allocationBasis: string;
    invoiceRef?: string | null;
  }>;
}): GrnChargeApplicationResult {
  const { poItems, receiptQuantities, approvedCharges } = params;

  const isFinalReceipt = poItems.every((item) => {
    const rec = receiptQuantities.get(item.id) || 0;
    return Number(item.receivedQuantity || 0) + rec >= Number(item.quantity || 0) - 0.0001;
  });

  const receiptLines: AllocationLineInput[] = poItems
    .filter((item) => (receiptQuantities.get(item.id) || 0) > 0)
    .map((item) => ({
      id: item.id,
      quantity: receiptQuantities.get(item.id) || 0,
      unitPrice: Number(item.unitPrice || 0),
      weightKg: item.weightKg ?? item.materialWeightKg ?? null,
    }));

  const remainingBeforeLines: AllocationLineInput[] = poItems.map((item) => {
    const rec = receiptQuantities.get(item.id) || 0;
    const remBefore = Math.max(Number(item.quantity || 0) - Number(item.receivedQuantity || 0), rec);
    return {
      id: item.id,
      quantity: Math.max(0, remBefore),
      unitPrice: Number(item.unitPrice || 0),
      weightKg: item.weightKg ?? item.materialWeightKg ?? null,
    };
  });

  const lineChargeMap = new Map<string, number>();
  let totalAllocatedCharges = 0;
  let chargesAccrued = 0;
  let chargesAccruedVat = 0;
  let chargesPayable = 0;
  let chargesPayableVat = 0;
  const chargeUpdates: GrnChargeApplicationResult["chargeUpdates"] = [];

  for (const charge of approvedCharges) {
    const remainingAmount = roundHalala(Number(charge.amount || 0) - Number(charge.allocatedAmount || 0));
    const remainingVat = roundHalala(Number(charge.vatAmount || 0) - Number(charge.allocatedVatAmount || 0));
    if (remainingAmount <= 0 && remainingVat <= 0) continue;

    const basis = ((charge.allocationBasis || "VALUE").toUpperCase() as AllocationBasis);
    const receiptDriver = receiptLines.reduce((sum, l) => sum + computeDriverValue(basis, l), 0);
    const remainingPoDriver = remainingBeforeLines.reduce((sum, l) => sum + computeDriverValue(basis, l), 0);

    let portionAmount: number;
    let portionVat: number;
    if (isFinalReceipt || remainingPoDriver <= 0 || receiptDriver >= remainingPoDriver - 0.0001) {
      portionAmount = remainingAmount;
      portionVat = remainingVat;
    } else {
      const ratio = receiptDriver / remainingPoDriver;
      portionAmount = Math.max(0, Math.min(remainingAmount, roundHalala(remainingAmount * ratio)));
      portionVat = Math.max(0, Math.min(remainingVat, roundHalala(remainingVat * ratio)));
    }

    if (portionAmount > 0) {
      const allocations = allocateChargeAcrossLines(portionAmount, basis, receiptLines);
      for (const alloc of allocations) {
        lineChargeMap.set(
          alloc.id,
          roundHalala((lineChargeMap.get(alloc.id) || 0) + alloc.allocatedAmount)
        );
      }
      totalAllocatedCharges = roundHalala(totalAllocatedCharges + portionAmount);
    }

    const hasInvoice = Boolean(charge.invoiceRef && String(charge.invoiceRef).trim().length > 0);
    if (hasInvoice) {
      chargesPayable = roundHalala(chargesPayable + portionAmount);
      chargesPayableVat = roundHalala(chargesPayableVat + portionVat);
    } else {
      chargesAccrued = roundHalala(chargesAccrued + portionAmount);
      chargesAccruedVat = roundHalala(chargesAccruedVat + portionVat);
    }

    const nextAllocatedAmount = roundHalala(Number(charge.allocatedAmount || 0) + portionAmount);
    const nextAllocatedVatAmount = roundHalala(Number(charge.allocatedVatAmount || 0) + portionVat);
    const isFullyAllocated =
      nextAllocatedAmount >= Number(charge.amount || 0) - 0.001 &&
      nextAllocatedVatAmount >= Number(charge.vatAmount || 0) - 0.001;

    chargeUpdates.push({
      chargeId: charge.id,
      nextAllocatedAmount,
      nextAllocatedVatAmount,
      nextStatus: isFullyAllocated ? "APPLIED" : "APPROVED",
    });
  }

  return {
    lineChargeMap,
    totalAllocatedCharges,
    chargesAccrued,
    chargesAccruedVat,
    chargesPayable,
    chargesPayableVat,
    chargeUpdates,
  };
}

/**
 * Approve or reject a late GRN charge and post the inventory/COGS landed-cost adjustment
 * within an active serializable Prisma transaction.
 */
export async function processGrnChargeApprovalTx(
  tx: any,
  params: {
    grnId: string;
    chargeId: string;
    decision: "APPROVE" | "REJECT";
    actor: { id: string; name?: string; role: string };
  }
) {
  const { grnId, chargeId, decision, actor } = params;
  const fail = (message: string, code: string, httpStatus = 400): never => {
    throw Object.assign(new Error(message), { code, httpStatus });
  };

  const charge = await tx.grnCharge.findUnique({
    where: { id: chargeId },
    include: {
      grn: {
        include: {
          po: true,
          items: {
            include: {
              poItem: true,
              material: true,
            },
            orderBy: { createdAt: "asc" },
          },
        },
      },
    },
  });

  if (!charge || charge.grnId !== grnId) {
    fail("GRN charge not found.", "GRN_CHARGE_NOT_FOUND", 404);
  }
  if (charge.status !== "PENDING_APPROVAL") {
    fail(`GRN charge is already in '${charge.status}' status.`, "GRN_CHARGE_NOT_PENDING", 409);
  }
  if (
    !actor?.id ||
    String(charge.createdById) === String(actor.id) ||
    isSameActor(charge.createdById, actor, actor.role)
  ) {
    fail(
      "Separation of Duties violation: the user who created a landed-cost charge cannot approve or reject it.",
      "SOD_VIOLATION",
      403
    );
  }

  if (decision === "REJECT") {
    const rejected = await tx.grnCharge.update({
      where: { id: charge.id },
      data: {
        status: "REJECTED",
        approvedById: actor.id,
        approvedAt: new Date(),
      },
    });
    await logAudit(
      "REJECT",
      "GrnCharge",
      charge.id,
      `Rejected ${charge.chargeType} charge on GRN ${charge.grn.code} (SAR ${charge.amount})`,
      actor,
      tx
    );
    return { charge: rejected, journalEntry: null, lineAdjustments: [] };
  }

  await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);

  const grn = charge.grn;
  const isDirectExpenseMode =
    grn.po.deliveryMode === "DIRECT_SITE" || grn.po.deliveryMode === "DROP_SHIP";
  const grnItems = grn.items || [];

  const lineInputs: AllocationLineInput[] = grnItems.map((gi: any) => ({
    id: gi.id,
    quantity: Number(gi.receivedQuantity || 0),
    unitPrice: Number(gi.unitPrice || 0),
    weightKg: gi.poItem?.weightKg ?? gi.material?.weightKg ?? null,
  }));

  const chargeAmount = roundHalala(Number(charge.amount || 0));
  const vatAmount = roundHalala(Number(charge.vatAmount || 0));
  const allocations = lineInputs.length
    ? allocateChargeAcrossLines(
        chargeAmount,
        (charge.allocationBasis as AllocationBasis) || "VALUE",
        lineInputs
      )
    : [];

  let totalCapitalized = 0;
  let totalExpensedCogs = 0;
  const lineAdjustments: Array<{
    grnItemId: string;
    materialId: string | null;
    warehouseId: string | null;
    allocatedCharge: number;
    receivedQuantity: number;
    remainingOnHandQuantity: number;
    soldQuantity: number;
    capitalizedAmount: number;
    expensedCogsAmount: number;
    previousWac: number | null;
    newWac: number | null;
  }> = [];

  if (!grnItems.length) {
    // Legacy GRN without GrnItem rows: expense directly to COGS so journal balances cleanly
    totalExpensedCogs = chargeAmount;
  } else {
    // Stable lock order on materials
    const materialIds = [...new Set(grnItems.map((gi: any) => gi.materialId).filter(Boolean))].sort();
    for (const matId of materialIds) {
      await tx.material.updateMany({ where: { id: String(matId) }, data: { id: String(matId) } });
    }

    for (const alloc of allocations) {
      const gi = grnItems.find((row: any) => row.id === alloc.id);
      if (!gi) continue;
      const lineCharge = alloc.allocatedAmount;
      const receivedQty = Number(gi.receivedQuantity || 0);
      const targetWhId = gi.warehouseId || grn.warehouseId || null;

      let remainingOnHand = 0;
      let capAmount = 0;
      let cogsAmount = lineCharge;
      let previousWac: number | null = null;
      let newWac: number | null = null;

      if (!isDirectExpenseMode && gi.materialId && receivedQty > 0) {
        const material = await tx.material.findUnique({ where: { id: gi.materialId } });
        const ws = targetWhId
          ? await tx.warehouseStock.findUnique({
              where: { warehouseId_materialId: { warehouseId: targetWhId, materialId: gi.materialId } },
            })
          : null;

        const currentOnHand = Math.max(0, Number(ws ? ws.quantity : material?.quantity ?? 0));
        remainingOnHand = Math.min(receivedQty, currentOnHand);
        capAmount = roundHalala(lineCharge * (remainingOnHand / receivedQty));
        cogsAmount = roundHalala(lineCharge - capAmount);

        if (ws && ws.quantity > 0 && capAmount > 0) {
          previousWac = Number(ws.avgUnitCost || 0);
          newWac = roundHalala((ws.quantity * previousWac + capAmount) / ws.quantity);
          await tx.warehouseStock.update({
            where: { id: ws.id },
            data: { avgUnitCost: newWac },
          });
        }

        if (material && material.quantity > 0 && capAmount > 0) {
          if (previousWac === null) previousWac = Number(material.unitCost || 0);
          const nextMatWac = roundHalala((material.quantity * material.unitCost + capAmount) / material.quantity);
          if (newWac === null) newWac = nextMatWac;
          await tx.material.update({
            where: { id: material.id },
            data: { unitCost: nextMatWac },
          });
        }
      }

      const nextAllocatedCharges = roundHalala(Number(gi.allocatedCharges || 0) + lineCharge);
      const nextTotalLandedValue = roundHalala(receivedQty * Number(gi.unitPrice || 0) + nextAllocatedCharges);
      const nextLandedUnitCost =
        receivedQty > 0 ? roundHalala(nextTotalLandedValue / receivedQty) : Number(gi.landedUnitCost || 0);

      await tx.grnItem.update({
        where: { id: gi.id },
        data: {
          allocatedCharges: nextAllocatedCharges,
          landedUnitCost: nextLandedUnitCost,
          totalLandedValue: nextTotalLandedValue,
        },
      });

      totalCapitalized = roundHalala(totalCapitalized + capAmount);
      totalExpensedCogs = roundHalala(totalExpensedCogs + cogsAmount);

      lineAdjustments.push({
        grnItemId: gi.id,
        materialId: gi.materialId || null,
        warehouseId: targetWhId,
        allocatedCharge: lineCharge,
        receivedQuantity: receivedQty,
        remainingOnHandQuantity: remainingOnHand,
        soldQuantity: roundHalala(Math.max(0, receivedQty - remainingOnHand)),
        capitalizedAmount: capAmount,
        expensedCogsAmount: cogsAmount,
        previousWac,
        newWac,
      });
    }
  }

  // Ensure exact sum equals chargeAmount
  const combined = roundHalala(totalCapitalized + totalExpensedCogs);
  if (Math.abs(combined - chargeAmount) > 0.001) {
    totalExpensedCogs = roundHalala(chargeAmount - totalCapitalized);
  }

  const hasInvoiceRef = Boolean(charge.invoiceRef && String(charge.invoiceRef).trim().length > 0);
  const creditAccount = hasInvoiceRef
    ? await AccountingAutomationService.getOrCreateAccount(
        {
          code: "2010",
          name: "Accounts Payable (Trade Vendors)",
          nameAr: "الموردون والذمم الدائنة التجارية",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        tx
      )
    : await AccountingAutomationService.getOrCreateAccount(
        {
          code: "2025",
          name: "Accrued Landed Cost Charges (Freight & Customs)",
          nameAr: "مصروفات الاستيراد والشحن والجمارك المستحقة",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        tx
      );

  const lines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [];

  if (totalCapitalized > 0) {
    const invAccount = await AccountingAutomationService.getOrCreateAccount(
      {
        code: "1300",
        name: "Materials & Spare Parts Inventory",
        nameAr: "مخزون المواد وقطع الغيار",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      tx
    );
    lines.push({
      accountId: invAccount.id,
      debit: totalCapitalized,
      credit: 0,
      description: `Late ${charge.chargeType} landed-cost capitalization for GRN ${grn.code} (remaining on-hand stock)`,
    });
  }

  if (totalExpensedCogs > 0) {
    const cogsAccount = await AccountingAutomationService.getOrCreateAccount(
      {
        code: "5010",
        name: "Direct Operating & Mobilization Costs (COGS)",
        nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)",
        type: "EXPENSE",
        category: "COGS",
      },
      tx
    );
    lines.push({
      accountId: cogsAccount.id,
      debit: totalExpensedCogs,
      credit: 0,
      description: `Late ${charge.chargeType} charge expensed to COGS for already-sold goods on GRN ${grn.code}`,
    });
  }

  if (vatAmount > 0) {
    const vatAccount = await AccountingAutomationService.getOrCreateAccount(
      {
        code: "1050",
        name: "VAT Input Tax Receivable (ZATCA)",
        nameAr: "ضريبة القيمة المضافة المدخلات المستردة",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      tx
    );
    lines.push({
      accountId: vatAccount.id,
      debit: vatAmount,
      credit: 0,
      description: `Recoverable VAT Input on late ${charge.chargeType} charge for GRN ${grn.code}`,
    });
  }

  const totalCreditAmount = roundHalala(chargeAmount + vatAmount);
  lines.push({
    accountId: creditAccount.id,
    debit: 0,
    credit: totalCreditAmount,
    description: `${hasInvoiceRef ? `Vendor AP (${charge.invoiceRef})` : "Accrued landed cost charge"} for GRN ${grn.code} (${charge.chargeType})`,
  });

  const jvCode = await AccountingAutomationService.generateJvCode("JV-LCA", tx);
  const journalEntry = await postJournalEntry(tx, {
    code: jvCode,
    entryDate: new Date(),
    description: `Landed-cost adjustment (${charge.chargeType}) for GRN ${grn.code} (PO ${grn.po.code})`,
    referenceType: "GRN_CHARGE",
    referenceId: charge.id,
    lines,
    actor,
    auditDetails: `Posted late landed-cost adjustment ${jvCode} for GRN ${grn.code}: Capitalized SAR ${totalCapitalized}, COGS SAR ${totalExpensedCogs}, VAT SAR ${vatAmount}.`,
  });

  await tx.grn.update({
    where: { id: grn.id },
    data: {
      totalChargesValue: { increment: chargeAmount },
    },
  });

  const applied = await tx.grnCharge.update({
    where: { id: charge.id },
    data: {
      status: "APPLIED",
      isLateAdjustment: true,
      capitalizedAmount: totalCapitalized,
      expensedCogsAmount: totalExpensedCogs,
      approvedById: actor.id,
      approvedAt: new Date(),
      journalEntryId: journalEntry.id,
    },
    include: {
      supplier: { select: { id: true, code: true, name: true } },
    },
  });

  await logAudit(
    "APPROVE",
    "GrnCharge",
    charge.id,
    `Approved late ${charge.chargeType} charge on GRN ${grn.code}: SAR ${chargeAmount} (Capitalized: ${totalCapitalized}, COGS: ${totalExpensedCogs}, VAT: ${vatAmount})`,
    actor,
    tx
  );

  return {
    charge: applied,
    journalEntry,
    lineAdjustments,
  };
}
