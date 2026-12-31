import { roundHalala, isSameActor, logAudit } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { postJournalEntry } from "../../services/journal-posting";

export type ChargeType = "FREIGHT" | "CUSTOMS" | "INSURANCE" | "HANDLING" | "OTHER";
export type AllocationBasis = "VALUE" | "QUANTITY" | "WEIGHT";

export interface AllocationLineInput {
  id: string;
  description?: string | null;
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
 * Validate that every active line (quantity > 0) has a positive weightKg when
 * allocating on WEIGHT basis. Never falls back to an assumed 1 kg weight.
 */
export function assertWeightsForBasis(basis: AllocationBasis, lines: AllocationLineInput[]): void {
  const normalizedBasis = String(basis || "VALUE").toUpperCase() as AllocationBasis;
  if (normalizedBasis !== "WEIGHT") return;

  const missingLines = lines
    .filter((line) => Number(line.quantity || 0) > 0)
    .filter((line) => line.weightKg == null || !Number.isFinite(Number(line.weightKg)) || Number(line.weightKg) <= 0);

  if (missingLines.length > 0) {
    const names = missingLines.map((l) => (l.description ? `${l.description} (${l.id})` : l.id));
    throw Object.assign(
      new Error(
        `WEIGHT_REQUIRED: Allocation basis WEIGHT requires a positive weightKg on PoItem or Material for line(s): ${names.join(", ")}.`
      ),
      {
        code: "WEIGHT_REQUIRED",
        httpStatus: 400,
        statusCode: 400,
        missingLines: missingLines.map((l) => ({
          id: l.id,
          description: l.description || l.id,
        })),
      }
    );
  }
}

/**
 * Allocate a monetary charge across lines in proportion to VALUE, QUANTITY, or WEIGHT.
 * Works in integer halalas; the last line absorbs any rounding remainder so the sum of
 * allocated amounts equals roundHalala(chargeAmount) to the exact halala.
 * For WEIGHT basis, every receiving line must carry a positive weightKg (otherwise throws 400 WEIGHT_REQUIRED).
 */
export function allocateChargeAcrossLines(
  chargeAmount: number,
  basis: AllocationBasis,
  lines: AllocationLineInput[]
): AllocationLineResult[] {
  const cleanTotal = roundHalala(chargeAmount);
  if (!lines.length) return [];

  const normalizedBasis = String(basis || "VALUE").toUpperCase() as AllocationBasis;
  assertWeightsForBasis(normalizedBasis, lines);

  const totalHalalas = Math.round(cleanTotal * 100);
  if (totalHalalas <= 0) {
    return lines.map((line) => ({ id: line.id, allocatedAmount: 0, driver: 0 }));
  }

  const rawDrivers = lines.map((line) => {
    const qty = Math.max(0, Number(line.quantity || 0));
    const price = Math.max(0, Number(line.unitPrice || 0));
    if (normalizedBasis === "QUANTITY") return qty;
    if (normalizedBasis === "WEIGHT") return qty * Number(line.weightKg);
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
  const normalizedBasis = String(basis || "VALUE").toUpperCase() as AllocationBasis;
  if (normalizedBasis === "QUANTITY") return qty;
  if (normalizedBasis === "WEIGHT") {
    if (qty <= 0) return 0;
    assertWeightsForBasis("WEIGHT", [line]);
    return qty * Number(line.weightKg);
  }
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
      description?: string | null;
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
      description: item.description || item.id,
      quantity: remainingQty > 0 ? remainingQty : Number(item.quantity || 0),
      unitPrice: Number(item.unitPrice || 0),
      weightKg: item.weightKg ?? item.material?.weightKg ?? null,
    };
  });

  const plannedByPoItem = new Map<string, number>();
  let weightAllocationWarning: string | null = null;
  for (const charge of charges) {
    if (charge.status !== "APPROVED") continue;
    const unallocated = roundHalala(Number(charge.amount || 0) - Number(charge.allocatedAmount || 0));
    if (unallocated <= 0) continue;
    try {
      const allocs = allocateChargeAcrossLines(
        unallocated,
        (charge.allocationBasis as AllocationBasis) || "VALUE",
        remainingLines
      );
      for (const a of allocs) {
        plannedByPoItem.set(a.id, roundHalala((plannedByPoItem.get(a.id) || 0) + a.allocatedAmount));
      }
    } catch (err: any) {
      if (err?.code === "WEIGHT_REQUIRED") {
        weightAllocationWarning = err.message;
      } else {
        throw err;
      }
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
      ...(weightAllocationWarning ? { weightWarning: weightAllocationWarning } : {}),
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
 * Throws 400 WEIGHT_REQUIRED if any charge uses WEIGHT basis and any active line lacks weightKg.
 */
export function computeApprovedPoChargesForGrn(params: {
  poItems: Array<{
    id: string;
    description?: string | null;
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
      description: item.description || item.id,
      quantity: receiptQuantities.get(item.id) || 0,
      unitPrice: Number(item.unitPrice || 0),
      weightKg: item.weightKg ?? item.materialWeightKg ?? null,
    }));

  const remainingBeforeLines: AllocationLineInput[] = poItems.map((item) => {
    const rec = receiptQuantities.get(item.id) || 0;
    const remBefore = Math.max(Number(item.quantity || 0) - Number(item.receivedQuantity || 0), rec);
    return {
      id: item.id,
      description: item.description || item.id,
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
    // Validate all receiving lines first (and remaining PO lines if pro-rating partial receipt)
    assertWeightsForBasis(basis, receiptLines);
    if (!isFinalReceipt) {
      assertWeightsForBasis(basis, remainingBeforeLines);
    }

    const receiptDriver = receiptLines.reduce((sum, l) => sum + computeDriverValue(basis, l), 0);
    const remainingPoDriver = isFinalReceipt
      ? receiptDriver
      : remainingBeforeLines.reduce((sum, l) => sum + computeDriverValue(basis, l), 0);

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
 *
 * Late-Charge Inventory vs COGS Split Rule:
 * Because a warehouse may already contain older stock of the same SKU prior to this GRN,
 * we cannot use raw warehouse on-hand quantity alone to decide how much of THIS receipt
 * remains unsold (older stock would mask subsequent sales of this receipt).
 * Instead, for each received line:
 *   1. Sum outbound movements (`ISSUE` and `DELIVERY`) for that material in that warehouse
 *      occurring on or after the GRN receipt timestamp (`grn.receivedDate`), capped at
 *      the GRN's `receivedQuantity`:
 *        quantitySoldSinceReceipt = min(receivedQty, sum(ISSUE/DELIVERY qty >= grn.receivedDate))
 *   2. Compute the receipt's unsold share bounded by current warehouse on-hand quantity:
 *        remainingFromReceipt = max(0, min(warehouseOnHand, receivedQty - quantitySoldSinceReceipt))
 *        onHandShare = (receivedQty > 0 && warehouseOnHand > 0)
 *          ? min(1, remainingFromReceipt / receivedQty)
 *          : 0
 *   3. Capitalise `charge * onHandShare` into Inventory (1300) and spread it over the current
 *      `warehouseOnHand` when updating WarehouseStock WAC (and global Material WAC); expense
 *      the remainder `charge - capitalizedAmount` to COGS (5010).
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
    description: gi.poItem?.description || gi.material?.name || gi.id,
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
    onHandShare: number;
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

    const grnDateCutoff = grn.receivedDate instanceof Date ? grn.receivedDate : new Date(grn.receivedDate);

    for (const alloc of allocations) {
      const gi = grnItems.find((row: any) => row.id === alloc.id);
      if (!gi) continue;
      const lineCharge = alloc.allocatedAmount;
      const receivedQty = Number(gi.receivedQuantity || 0);
      const targetWhId = gi.warehouseId || grn.warehouseId || null;

      let remainingOnHand = 0;
      let quantitySoldSinceReceipt = 0;
      let onHandShare = 0;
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

        const warehouseOnHand = Math.max(0, Number(ws ? ws.quantity : material?.quantity ?? 0));

        // Sum ISSUE and DELIVERY outbound movements for this material/warehouse on or after the GRN date,
        // capped at the received quantity of this GRN line.
        const outboundAgg = await tx.materialMovement.aggregate({
          where: {
            materialId: gi.materialId,
            ...(targetWhId ? { warehouseId: targetWhId } : {}),
            type: { in: ["ISSUE", "DELIVERY"] },
            createdAt: { gte: grnDateCutoff },
          },
          _sum: { quantity: true },
        });
        const rawSoldQty = Math.max(0, Number(outboundAgg._sum?.quantity || 0));
        quantitySoldSinceReceipt = Math.min(receivedQty, rawSoldQty);

        remainingOnHand = Math.max(0, Math.min(warehouseOnHand, receivedQty - quantitySoldSinceReceipt));
        onHandShare =
          receivedQty > 0 && warehouseOnHand > 0 ? Math.min(1, remainingOnHand / receivedQty) : 0;

        capAmount = roundHalala(lineCharge * onHandShare);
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
        soldQuantity: roundHalala(quantitySoldSinceReceipt),
        onHandShare: Number(onHandShare.toFixed(6)),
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

/**
 * Link a VendorBill to a posted PurchaseOrderCharge or GrnCharge and settle accrued
 * landed-cost liability (2025 -> 2010 AP) when applicable.
 *
 * - Accrued charge (no invoiceRef at posting): posts Dr 2025 / Cr AP 2010 for the posted
 *   accrued charge amount (no VAT line — VAT is handled by the VendorBill). If the linked
 *   VendorBill already has a POSTED VENDOR_BILL journal entry crediting 2010, credits the
 *   bill's expense/GRNI debit account (5010/2020) instead of crediting AP 2010 a second time.
 * - Invoiced charge (invoiceRef at posting): posts nothing new (only links); VendorBill
 *   approval nets out linked charge amounts so AP 2010 is never doubled.
 * - Enforces SoD (linker != charge creator), single-bill linking (409), and bill coverage (409).
 */
export async function linkVendorBillToChargeTx(
  tx: any,
  params: {
    chargeKind: "po" | "grn";
    chargeId: string;
    vendorBillId: string;
    actor: { id: string; name?: string; role: string };
  }
) {
  const { chargeKind, chargeId, vendorBillId, actor } = params;
  const fail = (message: string, code: string, httpStatus = 400): never => {
    throw Object.assign(new Error(message), { code, httpStatus, statusCode: httpStatus });
  };

  const charge =
    chargeKind === "po"
      ? await tx.purchaseOrderCharge.findUnique({
          where: { id: chargeId },
          include: { purchaseOrder: { select: { id: true, code: true } } },
        })
      : await tx.grnCharge.findUnique({
          where: { id: chargeId },
          include: {
            grn: { select: { id: true, code: true } },
            purchaseOrder: { select: { id: true, code: true } },
          },
        });

  if (!charge) {
    fail("Landed-cost charge not found.", "CHARGE_NOT_FOUND", 404);
  }

  // SoD: the linker must not be the charge creator
  if (
    !actor?.id ||
    String(charge.createdById) === String(actor.id) ||
    isSameActor(charge.createdById, actor, actor.role)
  ) {
    fail(
      "Separation of Duties violation: the user who created a landed-cost charge cannot link it to a vendor bill.",
      "SOD_VIOLATION",
      403
    );
  }

  // Charge must not already be linked to any vendor bill
  if (charge.vendorBillId) {
    fail(
      `Landed-cost charge is already linked to vendor bill ${charge.vendorBillId}. A charge can only be linked to one bill.`,
      "CHARGE_ALREADY_LINKED",
      409
    );
  }

  // Charge must have been posted (allocated on GRN for PO charge, or APPLIED for GRN charge)
  const postedExVat =
    chargeKind === "po"
      ? roundHalala(Number(charge.allocatedAmount || 0))
      : charge.status === "APPLIED"
      ? roundHalala(Number(charge.amount || 0))
      : 0;
  const postedVat =
    chargeKind === "po"
      ? roundHalala(Number(charge.allocatedVatAmount || 0))
      : charge.status === "APPLIED"
      ? roundHalala(Number(charge.vatAmount || 0))
      : 0;
  const postedTotal = roundHalala(postedExVat + postedVat);

  if (
    postedExVat <= 0 ||
    (chargeKind === "po" && !["APPROVED", "APPLIED"].includes(charge.status)) ||
    (chargeKind === "grn" && charge.status !== "APPLIED")
  ) {
    fail(
      "Only posted landed-cost charges (received on a GRN or applied as a late GRN charge) can be linked to a vendor bill.",
      "CHARGE_NOT_POSTED",
      409
    );
  }

  const vendorBill = await tx.vendorBill.findUnique({
    where: { id: vendorBillId },
    include: {
      poCharges: true,
      grnCharges: true,
    },
  });

  if (!vendorBill) {
    fail("Vendor bill not found.", "VENDOR_BILL_NOT_FOUND", 404);
  }
  if (vendorBill.status === "CANCELLED") {
    fail(`Vendor bill ${vendorBill.code} is CANCELLED and cannot settle charges.`, "VENDOR_BILL_CANCELLED", 409);
  }

  // Compute already-linked amounts on this vendor bill to verify bill coverage
  const existingLinkedExVat = roundHalala(
    (vendorBill.poCharges || []).reduce((s: number, c: any) => s + Number(c.allocatedAmount || 0), 0) +
      (vendorBill.grnCharges || []).reduce((s: number, c: any) => s + Number(c.amount || 0), 0)
  );
  const existingLinkedTotal = roundHalala(
    (vendorBill.poCharges || []).reduce(
      (s: number, c: any) => s + Number(c.allocatedAmount || 0) + Number(c.allocatedVatAmount || 0),
      0
    ) +
      (vendorBill.grnCharges || []).reduce(
        (s: number, c: any) => s + Number(c.amount || 0) + Number(c.vatAmount || 0),
        0
      )
  );

  const billTotal = roundHalala(Number(vendorBill.totalAmount || 0));
  const billSubtotal = roundHalala(Number(vendorBill.subtotal || 0));

  if (
    roundHalala(existingLinkedTotal + postedTotal) > billTotal + 0.001 ||
    (billSubtotal > 0 && roundHalala(existingLinkedExVat + postedExVat) > billSubtotal + 0.001)
  ) {
    fail(
      `Vendor bill ${vendorBill.code} (subtotal SAR ${billSubtotal}, total SAR ${billTotal}) does not cover this charge (SAR ${postedExVat} ex-VAT, SAR ${postedTotal} incl. VAT) alongside already-linked charges (SAR ${existingLinkedTotal}).`,
      "VENDOR_BILL_INSUFFICIENT_AMOUNT",
      409
    );
  }

  const hasInvoiceRef = Boolean(charge.invoiceRef && String(charge.invoiceRef).trim().length > 0);
  let settlementJournalEntry: any = null;
  let settlementMode:
    | "ACCRUAL_CLEARED_TO_AP"
    | "ACCRUAL_OFFSET_POSTED_BILL"
    | "LINK_ONLY_ALREADY_IN_AP"
    | "INVOICED_OFFSET_POSTED_BILL" = hasInvoiceRef
    ? "LINK_ONLY_ALREADY_IN_AP"
    : "ACCRUAL_CLEARED_TO_AP";

  // Check if the vendor bill ALREADY has a POSTED VENDOR_BILL JE crediting AP 2010
  const existingBillJe = await tx.journalEntry.findFirst({
    where: {
      referenceType: "VENDOR_BILL",
      referenceId: vendorBill.id,
      status: "POSTED",
    },
    include: {
      lines: { include: { account: true } },
    },
  });

  // Helper to resolve the bill's non-VAT cost/clearing debit account and VAT debit amount
  const resolvePostedBillOffsetLines = async (
    billJe: any,
    totalToOffset: number,
    chargeVatToOffset: number,
    reasonSuffix: string
  ): Promise<Array<{ accountId: string; debit: number; credit: number; description: string }>> => {
    const billLines: any[] = Array.isArray(billJe?.lines) ? billJe.lines : [];
    const billVatDebit = roundHalala(
      billLines
        .filter((l: any) => l.account?.code === "1050" && Number(l.debit || 0) > 0)
        .reduce((s: number, l: any) => s + Number(l.debit || 0), 0)
    );
    const priorLinkedVat = roundHalala(Math.max(0, existingLinkedTotal - existingLinkedExVat));
    const remainingBillVat = roundHalala(Math.max(0, billVatDebit - priorLinkedVat));
    const vatOffset =
      chargeVatToOffset > 0 && remainingBillVat > 0
        ? roundHalala(Math.min(chargeVatToOffset, remainingBillVat, totalToOffset))
        : 0;
    const costOffset = roundHalala(totalToOffset - vatOffset);

    // Prefer 5010 if the bill debited 5010 for at least costOffset; otherwise pick the largest non-1050 debit line
    const nonVatDebitLines = billLines
      .filter((l: any) => Number(l.debit || 0) > 0 && l.account?.code !== "1050")
      .sort((a: any, b: any) => Number(b.debit || 0) - Number(a.debit || 0));
    const expenseDebitLine = nonVatDebitLines.find(
      (l: any) => l.account?.code === "5010" && Number(l.debit || 0) >= costOffset - 0.001
    );
    const chosenCostLine = expenseDebitLine || nonVatDebitLines[0] || null;

    let costAccountId: string;
    let costAccountCode: string;
    if (chosenCostLine) {
      costAccountId = chosenCostLine.accountId;
      costAccountCode = chosenCostLine.account?.code || "5010";
    } else {
      const expAcc = await AccountingAutomationService.getOrCreateAccount(
        {
          code: "5010",
          name: "Direct Operating & Mobilization Costs (COGS)",
          nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)",
          type: "EXPENSE",
          category: "COGS",
        },
        tx
      );
      costAccountId = expAcc.id;
      costAccountCode = expAcc.code;
    }

    const creditLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [];
    if (costOffset > 0) {
      creditLines.push({
        accountId: costAccountId,
        debit: 0,
        credit: costOffset,
        description: `Offset already-posted Vendor Bill ${vendorBill.code} cost debit (${costAccountCode}) ${reasonSuffix}`,
      });
    }
    if (vatOffset > 0) {
      const vatAcc = await AccountingAutomationService.getOrCreateAccount(
        {
          code: "1050",
          name: "VAT Input Tax Receivable (ZATCA)",
          nameAr: "ضريبة القيمة المضافة المدخلات المستردة",
          type: "ASSET",
          category: "CURRENT_ASSETS",
        },
        tx
      );
      creditLines.push({
        accountId: vatAcc.id,
        debit: 0,
        credit: vatOffset,
        description: `Offset duplicate Input VAT (1050) on already-posted Vendor Bill ${vendorBill.code} ${reasonSuffix}`,
      });
    }
    return creditLines;
  };

  if (!hasInvoiceRef) {
    // Accrued charge sitting in account 2025 -> clear 2025!
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);

    const accruedAcc = await AccountingAutomationService.getOrCreateAccount(
      {
        code: "2025",
        name: "Accrued Landed Cost Charges (Freight & Customs)",
        nameAr: "مصروفات الاستيراد والشحن والجمارك المستحقة",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      tx
    );

    const jeLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [
      {
        accountId: accruedAcc.id,
        debit: postedTotal,
        credit: 0,
        description: `Clear Accrued Landed Cost Charges (2025) for ${chargeKind.toUpperCase()} charge ${charge.id} via ${vendorBill.code}`,
      },
    ];

    if (existingBillJe) {
      // Bill already credited AP 2010 and debited cost (+ VAT). Clear 2025 against the bill's cost (+ VAT) account so AP 2010 is not doubled.
      settlementMode = "ACCRUAL_OFFSET_POSTED_BILL";
      const offsetCreditLines = await resolvePostedBillOffsetLines(
        existingBillJe,
        postedTotal,
        postedVat,
        "on landed-cost accrual settlement"
      );
      jeLines.push(...offsetCreditLines);
    } else {
      // Standard flow: VendorBill not yet posted to GL -> Dr 2025 / Cr AP 2010 (no VAT; bill handles VAT).
      settlementMode = "ACCRUAL_CLEARED_TO_AP";
      const apAcc = await AccountingAutomationService.getOrCreateAccount(
        {
          code: "2010",
          name: "Accounts Payable (Trade Vendors)",
          nameAr: "الموردون والذمم الدائنة التجارية",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        tx
      );
      jeLines.push({
        accountId: apAcc.id,
        debit: 0,
        credit: postedTotal,
        description: `Reclassify accrued ${charge.chargeType} landed-cost charge to AP (2010) via Vendor Bill ${vendorBill.code}`,
      });
    }

    const jvCode = await AccountingAutomationService.generateJvCode("JV-LCS", tx);
    settlementJournalEntry = await postJournalEntry(tx, {
      code: jvCode,
      entryDate: new Date(),
      description: `Settle accrued ${charge.chargeType} landed-cost charge against Vendor Bill ${vendorBill.code} (${vendorBill.vendorBillNo})`,
      referenceType: "LANDED_COST_SETTLEMENT",
      referenceId: charge.id,
      lines: jeLines,
      actor,
      auditDetails: `Settled accrued ${charge.chargeType} charge ${charge.id} (SAR ${postedTotal}) against Vendor Bill ${vendorBill.code} (${jvCode}).`,
    });
  } else if (existingBillJe) {
    // Invoiced charge ALREADY credited AP 2010 (and debited Inventory/COGS + VAT as applicable) on GRN/GRN-charge posting,
    // AND the VendorBill was ALREADY posted (crediting AP 2010 and debiting cost + VAT a second time).
    // Post the offsetting entry: Dr AP 2010 (charge + VAT as applicable) / Cr bill's cost account (+ Cr 1050 VAT if doubled).
    await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);
    settlementMode = "INVOICED_OFFSET_POSTED_BILL";

    const apAcc = await AccountingAutomationService.getOrCreateAccount(
      {
        code: "2010",
        name: "Accounts Payable (Trade Vendors)",
        nameAr: "الموردون والذمم الدائنة التجارية",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      },
      tx
    );

    const offsetCreditLines = await resolvePostedBillOffsetLines(
      existingBillJe,
      postedTotal,
      postedVat,
      "on invoiced landed-cost charge link"
    );

    const jvCode = await AccountingAutomationService.generateJvCode("JV-LCS", tx);
    settlementJournalEntry = await postJournalEntry(tx, {
      code: jvCode,
      entryDate: new Date(),
      description: `Offset already-posted Vendor Bill ${vendorBill.code} (${vendorBill.vendorBillNo}) for invoiced ${charge.chargeType} landed-cost charge`,
      referenceType: "LANDED_COST_SETTLEMENT",
      referenceId: charge.id,
      lines: [
        {
          accountId: apAcc.id,
          debit: postedTotal,
          credit: 0,
          description: `Reverse duplicate AP (2010) credit for invoiced ${chargeKind.toUpperCase()} charge ${charge.id} linked to posted Vendor Bill ${vendorBill.code}`,
        },
        ...offsetCreditLines,
      ],
      actor,
      auditDetails: `Posted AP/cost offset ${jvCode} (SAR ${postedTotal}) linking invoiced ${charge.chargeType} charge ${charge.id} to already-posted Vendor Bill ${vendorBill.code}.`,
    });
  }

  const now = new Date();
  const updatedCharge =
    chargeKind === "po"
      ? await tx.purchaseOrderCharge.update({
          where: { id: charge.id },
          data: {
            vendorBillId: vendorBill.id,
            settledAt: now,
            settledById: String(actor.id),
            settlementJournalEntryId: settlementJournalEntry?.id || null,
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            vendorBill: { select: { id: true, code: true, vendorBillNo: true, status: true, totalAmount: true } },
          },
        })
      : await tx.grnCharge.update({
          where: { id: charge.id },
          data: {
            vendorBillId: vendorBill.id,
            settledAt: now,
            settledById: String(actor.id),
            settlementJournalEntryId: settlementJournalEntry?.id || null,
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            vendorBill: { select: { id: true, code: true, vendorBillNo: true, status: true, totalAmount: true } },
          },
        });

  await logAudit(
    "LINK_VENDOR_BILL",
    chargeKind === "po" ? "PurchaseOrderCharge" : "GrnCharge",
    charge.id,
    `Linked ${hasInvoiceRef ? "invoiced" : "accrued"} ${charge.chargeType} charge (SAR ${postedTotal}) to Vendor Bill ${vendorBill.code} (${vendorBill.vendorBillNo})${settlementJournalEntry ? ` with settlement ${settlementJournalEntry.code}` : " (no additional GL entry)"}`,
    actor,
    tx
  );

  return {
    chargeType: chargeKind,
    charge: updatedCharge,
    vendorBill: {
      id: vendorBill.id,
      code: vendorBill.code,
      vendorBillNo: vendorBill.vendorBillNo,
      status: vendorBill.status,
      subtotal: vendorBill.subtotal,
      vatAmount: vendorBill.vatAmount,
      totalAmount: vendorBill.totalAmount,
    },
    settlementMode,
    settlementJournalEntry,
  };
}

/**
 * List all unsettled accrued landed-cost charges (no invoiceRef, posted to 2025,
 * not yet linked to a VendorBill) with age in days, plus account 2025 GL balance
 * reconciliation.
 */
export async function getAccruedLandedChargesReport(
  db: any,
  pagination?: { offset: number; limit: number }
) {
  const [poCharges, grnCharges, acc2025Agg] = await Promise.all([
    db.purchaseOrderCharge.findMany({
      where: {
        vendorBillId: null,
        allocatedAmount: { gt: 0 },
        status: { in: ["APPROVED", "APPLIED"] },
        OR: [{ invoiceRef: null }, { invoiceRef: "" }],
      },
      include: {
        purchaseOrder: { select: { id: true, code: true, supplierName: true } },
        supplier: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    }),
    db.grnCharge.findMany({
      where: {
        vendorBillId: null,
        status: "APPLIED",
        OR: [{ invoiceRef: null }, { invoiceRef: "" }],
      },
      include: {
        grn: { select: { id: true, code: true, receivedDate: true } },
        purchaseOrder: { select: { id: true, code: true, supplierName: true } },
        supplier: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ approvedAt: "asc" }, { id: "asc" }],
    }),
    db.journalEntryLine.aggregate({
      where: {
        account: { code: "2025" },
        journalEntry: { status: "POSTED" },
      },
      _sum: { credit: true, debit: true },
    }),
  ]);

  const nowMs = Date.now();
  const calcAgeDays = (dt: Date | string | null | undefined) => {
    if (!dt) return 0;
    const ms = new Date(dt).getTime();
    if (!Number.isFinite(ms)) return 0;
    return Math.max(0, Math.floor((nowMs - ms) / (1000 * 60 * 60 * 24)));
  };

  const allItems = [
    ...poCharges.map((c: any) => {
      const amount = roundHalala(Number(c.allocatedAmount || 0));
      const vatAmount = roundHalala(Number(c.allocatedVatAmount || 0));
      const accruedAmount = roundHalala(amount + vatAmount);
      const postedAt = c.approvedAt || c.updatedAt || c.createdAt;
      return {
        type: "po" as const,
        chargeId: c.id,
        purchaseOrderId: c.purchaseOrderId,
        purchaseOrderCode: c.purchaseOrder?.code || null,
        grnId: null as string | null,
        grnCode: null as string | null,
        chargeType: c.chargeType,
        description: c.description || null,
        supplierName: c.supplier?.name || c.purchaseOrder?.supplierName || null,
        amount,
        vatAmount,
        accruedAmount,
        postedAt,
        ageDays: calcAgeDays(postedAt),
        journalEntryId: c.journalEntryId || null,
      };
    }),
    ...grnCharges.map((c: any) => {
      const amount = roundHalala(Number(c.amount || 0));
      const vatAmount = roundHalala(Number(c.vatAmount || 0));
      const accruedAmount = roundHalala(amount + vatAmount);
      const postedAt = c.approvedAt || c.createdAt;
      return {
        type: "grn" as const,
        chargeId: c.id,
        purchaseOrderId: c.purchaseOrderId,
        purchaseOrderCode: c.purchaseOrder?.code || null,
        grnId: c.grnId,
        grnCode: c.grn?.code || null,
        chargeType: c.chargeType,
        description: c.description || null,
        supplierName: c.supplier?.name || c.purchaseOrder?.supplierName || null,
        amount,
        vatAmount,
        accruedAmount,
        postedAt,
        ageDays: calcAgeDays(postedAt),
        journalEntryId: c.journalEntryId || null,
      };
    }),
  ].sort((a, b) => new Date(a.postedAt).getTime() - new Date(b.postedAt).getTime());

  const totalExVatAmount = roundHalala(allItems.reduce((s, r) => s + r.amount, 0));
  const totalAccruedAmount = roundHalala(allItems.reduce((s, r) => s + r.accruedAmount, 0));
  const account2025Balance = roundHalala(
    Number(acc2025Agg._sum?.credit || 0) - Number(acc2025Agg._sum?.debit || 0)
  );
  const variance = roundHalala(account2025Balance - totalAccruedAmount);

  const offset = pagination && Number.isFinite(pagination.offset) ? Math.max(0, pagination.offset) : 0;
  const limit = pagination && Number.isFinite(pagination.limit) ? Math.max(1, pagination.limit) : allItems.length || 100;
  const pageItems = allItems.slice(offset, offset + limit);

  return {
    items: pageItems,
    totalCount: allItems.length,
    totalExVatAmount,
    totalAccruedAmount,
    account2025Balance,
    variance,
    reconciled: Math.abs(variance) <= 0.01,
  };
}
