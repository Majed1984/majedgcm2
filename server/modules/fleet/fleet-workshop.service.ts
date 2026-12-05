import { logAudit, roundHalala } from "../../utils";
import { postFleetDepreciationGl, postWorkshopSparePartsGl } from "./fleet-accounting.service";

/**
 * Fleet Workshop Spare Parts Issue, Yard Fuel Inventory Issue & Monthly CapEx Depreciation Service (Wave F4)
 */

/**
 * Atomically decrements WarehouseStock + Material.quantity and creates a MaterialMovement record.
 * Used by both Workshop Spare Parts Issue and Yard Fuel Tanker Refill.
 */
export async function consumeWarehouseMaterialAtomic(
  tx: any,
  params: {
    materialId: string;
    warehouseId: string;
    quantity: number;
    movementCode: string;
    movementType: "MAINTENANCE_ISSUE" | "FUEL_ISSUE";
    reference: string;
    notes?: string | null;
    createdBy: string;
  }
): Promise<{
  material: any;
  warehouse: any;
  wacUnitCost: number;
  totalCost: number;
  movement: any;
}> {
  const qty = roundHalala(params.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw Object.assign(new Error("Quantity to issue must be a positive number."), { statusCode: 400 });
  }

  const [material, warehouse] = await Promise.all([
    tx.material.findUnique({ where: { id: params.materialId } }),
    tx.warehouse.findUnique({ where: { id: params.warehouseId } }),
  ]);
  if (!material) {
    throw Object.assign(new Error("Selected inventory material SKU not found."), { statusCode: 404 });
  }
  if (!warehouse) {
    throw Object.assign(new Error("Selected warehouse not found."), { statusCode: 404 });
  }

  const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
  if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
    await tx.$executeRaw`SELECT "id" FROM "WarehouseStock" WHERE "warehouseId" = ${warehouse.id} AND "materialId" = ${material.id} FOR UPDATE`;
  }

  const stock = await tx.warehouseStock.findFirst({
    where: { warehouseId: warehouse.id, materialId: material.id },
  });
  const reservedQty = stock ? Number(stock.reservedQuantity || 0) : 0;
  const availableQty = stock ? Number(stock.quantity || 0) - reservedQty : 0;
  if (!stock || availableQty + 0.0001 < qty) {
    throw Object.assign(
      new Error(
        `Insufficient stock for ${material.name} (${material.code}) in warehouse ${warehouse.name}: available ${availableQty.toFixed(2)}, requested ${qty.toFixed(2)}.`
      ),
      { statusCode: 409, code: "INSUFFICIENT_STOCK" }
    );
  }

  // Atomic conditional decrement prevents concurrent TOCTOU negative-stock races
  const minRequiredQty = roundHalala(qty + reservedQty - 0.0001);
  const stockDec = await tx.warehouseStock.updateMany({
    where: { id: stock.id, quantity: { gte: minRequiredQty } },
    data: { quantity: { decrement: qty } },
  });
  if (stockDec.count === 0) {
    throw Object.assign(
      new Error(
        `Concurrent stock depletion for ${material.name} (${material.code}) in warehouse ${warehouse.name}. Please retry.`
      ),
      { statusCode: 409, code: "INSUFFICIENT_STOCK" }
    );
  }

  const wacUnitCost = roundHalala(
    Number(stock.avgUnitCost || 0) > 0 ? Number(stock.avgUnitCost) : Number(material.unitCost || 0)
  );
  const totalCost = roundHalala(qty * wacUnitCost);

  await tx.material.update({
    where: { id: material.id },
    data: { quantity: roundHalala(Math.max(0, Number(material.quantity || 0) - qty)) },
  });

  const movement = await tx.materialMovement.create({
    data: {
      code: params.movementCode,
      materialId: material.id,
      warehouseId: warehouse.id,
      type: params.movementType,
      quantity: qty,
      unitCost: wacUnitCost,
      reference: params.reference,
      notes: params.notes || null,
      createdBy: params.createdBy,
    },
  });

  return { material, warehouse, wacUnitCost, totalCost, movement };
}

/**
 * Issues spare parts from Inventory WarehouseStock directly into a Workshop Maintenance Work Order,
 * posts balanced SOCPA GL (Dr 6030 / Cr 1300), and rolls exact WAC cost into Work Order partsCost & totalCost.
 */
export async function issueSparePartToWorkOrder(
  tx: any,
  params: {
    maintenanceId: string;
    materialId: string;
    warehouseId: string;
    quantity: number;
    partIssueCode: string;
    movementCode: string;
    notes?: string | null;
    actorTag: string;
    actor: any;
  }
) {
  const wo = await tx.equipmentMaintenance.findUnique({
    where: { id: params.maintenanceId },
    include: { equipment: true },
  });
  if (!wo) {
    throw Object.assign(new Error("Maintenance work order not found."), { statusCode: 404 });
  }
  if (wo.status === "CANCELLED") {
    throw Object.assign(new Error(`Cannot issue spare parts to CANCELLED work order ${wo.code}.`), {
      statusCode: 400,
    });
  }

  const consumed = await consumeWarehouseMaterialAtomic(tx, {
    materialId: params.materialId,
    warehouseId: params.warehouseId,
    quantity: params.quantity,
    movementCode: params.movementCode,
    movementType: "MAINTENANCE_ISSUE",
    reference: wo.code,
    notes: params.notes || `Workshop part issue for ${wo.equipment.code} (${wo.code})`,
    createdBy: params.actorTag,
  });

  const partIssue = await tx.maintenancePartIssue.create({
    data: {
      code: params.partIssueCode,
      maintenanceId: wo.id,
      materialId: consumed.material.id,
      warehouseId: consumed.warehouse.id,
      quantity: roundHalala(params.quantity),
      wacUnitCost: consumed.wacUnitCost,
      totalCost: consumed.totalCost,
      materialMovementId: consumed.movement.id,
      issuedBy: params.actorTag,
      notes: params.notes ? String(params.notes).trim() : null,
    },
    include: {
      material: { select: { id: true, code: true, name: true, unit: true } },
      warehouse: { select: { id: true, code: true, name: true } },
    },
  });

  const jv = await postWorkshopSparePartsGl(tx, {
    partIssueId: partIssue.id,
    partIssueCode: partIssue.code,
    workOrderCode: wo.code,
    equipmentCode: wo.equipment.code,
    materialName: consumed.material.name,
    quantity: roundHalala(params.quantity),
    amount: consumed.totalCost,
    entryDate: new Date(),
    actor: params.actor,
  });

  if (jv) {
    await tx.maintenancePartIssue.update({
      where: { id: partIssue.id },
      data: { journalEntryId: jv.id },
    });
  }

  const nextPartsCost = roundHalala(Number(wo.partsCost || 0) + consumed.totalCost);
  const nextTotalCost = roundHalala(nextPartsCost + Number(wo.laborCost || 0));
  const partLine = `${roundHalala(params.quantity)} ${consumed.material.unit || "PCS"} ${consumed.material.name} (${partIssue.code})`;
  const nextSparePartsUsed = wo.sparePartsUsed ? `${wo.sparePartsUsed}; ${partLine}` : partLine;

  const updatedWo = await tx.equipmentMaintenance.update({
    where: { id: wo.id },
    data: {
      partsCost: nextPartsCost,
      totalCost: nextTotalCost,
      sparePartsUsed: nextSparePartsUsed,
      ...(jv && !wo.journalEntryId ? { journalEntryId: jv.id } : {}),
    },
  });

  await logAudit(
    "CREATE",
    "MaintenancePartIssue",
    partIssue.id,
    `Issued ${params.quantity} × ${consumed.material.name} (${partIssue.code}, SAR ${consumed.totalCost.toFixed(2)}) from ${consumed.warehouse.name} to WO ${wo.code}`,
    params.actor,
    tx
  );

  return {
    partIssue: { ...partIssue, journalEntryId: jv?.id || null },
    workOrder: updatedWo,
    journalEntry: jv,
  };
}

/**
 * Monthly Idempotent Owned-Fleet Straight-Line Depreciation Run:
 * - Processes all active OWNED equipment with purchaseCost > salvageValue & usefulLifeMonths > 0
 * - Skips assets already depreciated for periodMonth (YYYY-MM) or fully depreciated
 * - Posts balanced SOCPA GL (Dr 6080 Fleet Depreciation Expense / Cr 1590 Accumulated Depreciation)
 */
export async function runMonthlyFleetDepreciationBatch(
  tx: any,
  params: {
    periodMonth: string; // YYYY-MM
    equipmentId?: string;
    generateRunCode: (txClient: any) => Promise<string>;
    actorTag: string;
    actor: any;
  }
) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(params.periodMonth)) {
    throw Object.assign(new Error("periodMonth must be in YYYY-MM format (e.g. 2026-12)."), {
      statusCode: 400,
    });
  }
  const [yrStr, moStr] = params.periodMonth.split("-");
  // Use last day of the target month as GL entryDate (enforces accounting period lock for that month)
  const entryDate = new Date(Date.UTC(Number(yrStr), Number(moStr), 0, 12, 0, 0));

  const equipmentList = await tx.equipment.findMany({
    where: {
      ownershipType: "OWNED",
      status: { not: "OUT_OF_SERVICE" },
      purchaseCost: { gt: 0 },
      ...(params.equipmentId ? { id: params.equipmentId } : {}),
    },
    include: {
      depreciationRuns: {
        orderBy: { periodMonth: "desc" },
      },
    },
    orderBy: { code: "asc" },
  });

  const postedRuns: any[] = [];
  const skippedAssets: Array<{ equipmentId: string; code: string; reason: string }> = [];
  let totalPostedAmount = 0;

  for (const eq of equipmentList) {
    const alreadyRun = eq.depreciationRuns.find((r: any) => r.periodMonth === params.periodMonth);
    if (alreadyRun) {
      skippedAssets.push({ equipmentId: eq.id, code: eq.code, reason: `Already posted for ${params.periodMonth}` });
      continue;
    }

    const purchaseCost = Number(eq.purchaseCost || 0);
    const salvageValue = Math.max(0, Number(eq.salvageValue || 0));
    const usefulMonths = Math.max(1, Number(eq.usefulLifeMonths || 60));
    const depreciableBase = roundHalala(Math.max(0, purchaseCost - salvageValue));
    const prevAccumulated = roundHalala(
      eq.depreciationRuns.reduce((s: number, r: any) => s + Number(r.amount || 0), 0)
    );
    const remainingDepreciable = roundHalala(Math.max(0, depreciableBase - prevAccumulated));

    if (remainingDepreciable <= 0) {
      skippedAssets.push({ equipmentId: eq.id, code: eq.code, reason: "Fully depreciated to salvage value" });
      continue;
    }

    const monthlyDep = roundHalala(Math.min(remainingDepreciable, depreciableBase / usefulMonths));
    if (monthlyDep <= 0) continue;

    const accumulatedAfter = roundHalala(prevAccumulated + monthlyDep);
    const bookValueAfter = roundHalala(Math.max(salvageValue, purchaseCost - accumulatedAfter));
    const runCode = await params.generateRunCode(tx);

    const createdRun = await tx.equipmentDepreciationRun.create({
      data: {
        code: runCode,
        equipmentId: eq.id,
        periodMonth: params.periodMonth,
        amount: monthlyDep,
        accumulatedAfter,
        bookValueAfter,
        postedBy: params.actorTag,
        postedAt: entryDate,
      },
      include: {
        equipment: { select: { id: true, code: true, name: true, type: true } },
      },
    });

    const jv = await postFleetDepreciationGl(tx, {
      depreciationRunId: createdRun.id,
      runCode: createdRun.code,
      equipmentCode: eq.code,
      equipmentName: eq.name,
      periodMonth: params.periodMonth,
      amount: monthlyDep,
      entryDate,
      actor: params.actor,
    });

    if (jv) {
      await tx.equipmentDepreciationRun.update({
        where: { id: createdRun.id },
        data: { journalEntryId: jv.id },
      });
    }

    totalPostedAmount = roundHalala(totalPostedAmount + monthlyDep);
    postedRuns.push({ ...createdRun, journalEntryId: jv?.id || null });
  }

  return {
    periodMonth: params.periodMonth,
    postedCount: postedRuns.length,
    skippedCount: skippedAssets.length,
    totalPostedAmount,
    runs: postedRuns,
    skipped: skippedAssets,
  };
}
