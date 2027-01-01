import { prisma, roundHalala } from "../../utils";
import { accountingDayRange, accountingDate, isPureDateString } from "../../lib/accounting-date";

export interface WarehouseStockValuationRow {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  quantity: number;
  reservedQuantity: number;
  avgUnitCost: number;
  valuation: number;
}

export interface MaterialReconciliationRow {
  materialId: string;
  materialCode: string;
  materialName: string;
  itemType: string;
  unit: string;
  onHandQty: number;
  materialMasterQty: number;
  qtyDriftVsMaster: number;
  onHandValue: number;
  inTransitQty: number;
  inTransitValue: number;
  totalSubledgerValue: number;
  movementImpliedQty: number;
  movementImpliedValue: number;
  unpostedAdjustmentCount: number;
  hasNegativeStock: boolean;
  difference: number;
  reasons: string[];
  warehouses: WarehouseStockValuationRow[];
}

export interface InventoryReconciliationOptions {
  asOfDate?: Date | string | null;
  threshold?: number;
  materialId?: string | null;
  warehouseId?: string | null;
  includeAll?: boolean;
}

export interface InventoryReconciliationReport {
  asOfDate: string;
  asOfAccountingDate: string;
  threshold: number;
  isReconciled: boolean;
  stockSnapshotMode: "LIVE" | "CURRENT_SNAPSHOT_VS_HISTORICAL_GL";
  totals: {
    glInventory1300: number;
    glInTransit1310: number;
    glCombinedTotal: number;
    subledgerOnHandTotal: number;
    subledgerInTransitTotal: number;
    subledgerCombinedTotal: number;
    onHandDifference: number;
    inTransitDifference: number;
    totalDifference: number;
    account1300StoredBalance: number;
    account1310StoredBalance: number;
    discrepancyCount: number;
    negativeStockCount: number;
    unpostedAdjustmentCount: number;
    totalMaterialsChecked: number;
  };
  discrepancies: MaterialReconciliationRow[];
  materials: MaterialReconciliationRow[];
}

/**
 * Resolves an optional as-of date input to an authoritative UTC cutoff instant.
 * Pure YYYY-MM-DD strings resolve to 23:59:59.999 in ACCOUNTING_TIMEZONE.
 */
export function resolveAsOfCutoff(raw?: Date | string | null): { cutoff: Date; isHistorical: boolean } {
  const now = new Date();
  if (!raw) {
    return { cutoff: now, isHistorical: false };
  }
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw Object.assign(new Error("Invalid asOfDate provided."), {
        httpStatus: 400,
        code: "INVALID_DATE",
      });
    }
    return { cutoff: raw, isHistorical: raw.getTime() < now.getTime() - 60_000 };
  }
  const str = String(raw).trim();
  if (!str) {
    return { cutoff: now, isHistorical: false };
  }
  if (isPureDateString(str)) {
    const range = accountingDayRange(str);
    return {
      cutoff: range.end,
      isHistorical: range.end.getTime() < now.getTime() - 60_000,
    };
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    throw Object.assign(new Error("Invalid asOfDate provided. Use ISO-8601 or YYYY-MM-DD."), {
      httpStatus: 400,
      code: "INVALID_DATE",
    });
  }
  return { cutoff: parsed, isHistorical: parsed.getTime() < now.getTime() - 60_000 };
}

function movementSignedDelta(type: string, qty: number): number {
  const absQty = Math.abs(Number(qty || 0));
  const upper = String(type || "").toUpperCase();
  if (
    upper === "RECEIPT" ||
    upper === "IN" ||
    upper === "PURCHASE" ||
    upper === "RETURN" ||
    upper === "SALES_RETURN" ||
    upper === "TRANSFER_IN" ||
    upper === "ADJUSTMENT_IN" ||
    upper === "OPENING"
  ) {
    return absQty;
  }
  if (
    upper === "ISSUE" ||
    upper === "OUT" ||
    upper === "SALE" ||
    upper === "DELIVERY" ||
    upper === "PURCHASE_RETURN" ||
    upper === "TRANSFER_OUT" ||
    upper === "ADJUSTMENT_OUT" ||
    upper === "WRITE_OFF"
  ) {
    return -absQty;
  }
  return Number(qty || 0);
}

/**
 * Reconciles physical inventory sub-ledger valuation (quantity * WAC per material
 * and warehouse, plus StockInTransit value) against posted GL balances for
 * accounts 1300 (Inventory) and 1310 (Inventory in Transit) as of `asOfDate`.
 */
export async function computeInventoryReconciliation(
  db = prisma,
  options: InventoryReconciliationOptions = {}
): Promise<InventoryReconciliationReport> {
  const threshold = Number.isFinite(Number(options.threshold)) && Number(options.threshold) >= 0
    ? Number(options.threshold)
    : 0.01;
  const { cutoff, isHistorical } = resolveAsOfCutoff(options.asOfDate ?? null);
  const materialFilter = options.materialId ? String(options.materialId).trim() : null;
  const warehouseFilter = options.warehouseId ? String(options.warehouseId).trim() : null;

  const [
    invAccounts,
    glLines1300,
    glLines1310,
    warehouseStocks,
    inTransitRows,
    movements,
    unpostedAdjustments,
  ] = await Promise.all([
    db.account.findMany({
      where: { code: { in: ["1300", "1310"] } },
      select: { id: true, code: true, balance: true },
    }),
    db.journalEntryLine.findMany({
      where: {
        account: { code: "1300" },
        journalEntry: {
          status: "POSTED",
          entryDate: { lte: cutoff },
        },
      },
      select: { debit: true, credit: true },
    }),
    db.journalEntryLine.findMany({
      where: {
        account: { code: "1310" },
        journalEntry: {
          status: "POSTED",
          entryDate: { lte: cutoff },
        },
      },
      select: { debit: true, credit: true },
    }),
    db.warehouseStock.findMany({
      where: {
        ...(materialFilter ? { materialId: materialFilter } : {}),
        ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
      },
      include: {
        material: {
          select: { id: true, code: true, name: true, itemType: true, unit: true, quantity: true, unitCost: true },
        },
        warehouse: {
          select: { id: true, code: true, name: true },
        },
      },
      orderBy: [{ materialId: "asc" }, { warehouseId: "asc" }],
    }),
    db.stockInTransit.findMany({
      where: {
        inTransitQuantity: { gt: 0 },
        status: { in: ["IN_TRANSIT", "IN_TRANSIT_DISCREPANCY"] },
        ...(materialFilter ? { materialId: materialFilter } : {}),
        ...(warehouseFilter
          ? { OR: [{ fromWarehouseId: warehouseFilter }, { toWarehouseId: warehouseFilter }] }
          : {}),
      },
      include: {
        material: {
          select: { id: true, code: true, name: true, itemType: true, unit: true, quantity: true, unitCost: true },
        },
      },
    }),
    db.materialMovement.findMany({
      where: {
        createdAt: { lte: cutoff },
        ...(materialFilter ? { materialId: materialFilter } : {}),
        ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
      },
      select: { materialId: true, warehouseId: true, type: true, quantity: true, unitCost: true },
    }),
    db.stockAdjustment.findMany({
      where: {
        status: "APPROVED",
        journalEntryId: null,
        ...(materialFilter ? { materialId: materialFilter } : {}),
        ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
      },
      select: { id: true, materialId: true, warehouseId: true, totalValue: true, quantityDelta: true },
    }),
  ]);

  const acc1300 = invAccounts.find((a) => a.code === "1300");
  const acc1310 = invAccounts.find((a) => a.code === "1310");

  const glInventory1300 = roundHalala(
    glLines1300.reduce((sum, l) => sum + Number(l.debit || 0) - Number(l.credit || 0), 0)
  );
  const glInTransit1310 = roundHalala(
    glLines1310.reduce((sum, l) => sum + Number(l.debit || 0) - Number(l.credit || 0), 0)
  );
  const glCombinedTotal = roundHalala(glInventory1300 + glInTransit1310);

  // Aggregate per material across warehouses, in-transit records, movements, and unposted adjustments
  const matMap = new Map<string, MaterialReconciliationRow>();

  const ensureMat = (m: {
    id: string;
    code: string;
    name: string;
    itemType: string;
    unit: string;
    quantity: number;
  }): MaterialReconciliationRow => {
    let row = matMap.get(m.id);
    if (!row) {
      row = {
        materialId: m.id,
        materialCode: m.code,
        materialName: m.name,
        itemType: m.itemType || "PRODUCT",
        unit: m.unit || "PCS",
        onHandQty: 0,
        materialMasterQty: roundHalala(Number(m.quantity || 0)),
        qtyDriftVsMaster: 0,
        onHandValue: 0,
        inTransitQty: 0,
        inTransitValue: 0,
        totalSubledgerValue: 0,
        movementImpliedQty: 0,
        movementImpliedValue: 0,
        unpostedAdjustmentCount: 0,
        hasNegativeStock: false,
        difference: 0,
        reasons: [],
        warehouses: [],
      };
      matMap.set(m.id, row);
    }
    return row;
  };

  let subledgerOnHandTotal = 0;
  for (const ws of warehouseStocks) {
    if (!ws.material) continue;
    const row = ensureMat(ws.material);
    const qty = roundHalala(Number(ws.quantity || 0));
    const wac = roundHalala(Number(ws.avgUnitCost || 0));
    const valuation = roundHalala(qty * wac);
    row.onHandQty = roundHalala(row.onHandQty + qty);
    row.onHandValue = roundHalala(row.onHandValue + valuation);
    if (qty < 0) row.hasNegativeStock = true;
    row.warehouses.push({
      warehouseId: ws.warehouseId,
      warehouseCode: ws.warehouse?.code || "",
      warehouseName: ws.warehouse?.name || "",
      quantity: qty,
      reservedQuantity: roundHalala(Number(ws.reservedQuantity || 0)),
      avgUnitCost: wac,
      valuation,
    });
    subledgerOnHandTotal = roundHalala(subledgerOnHandTotal + valuation);
  }

  let subledgerInTransitTotal = 0;
  for (const sit of inTransitRows) {
    if (!sit.material) continue;
    const row = ensureMat(sit.material);
    const qty = roundHalala(Number(sit.inTransitQuantity || 0));
    const cost = roundHalala(Number(sit.unitCost || 0));
    const valuation = roundHalala(qty * cost);
    row.inTransitQty = roundHalala(row.inTransitQty + qty);
    row.inTransitValue = roundHalala(row.inTransitValue + valuation);
    subledgerInTransitTotal = roundHalala(subledgerInTransitTotal + valuation);
  }

  // Movement-implied totals help pinpoint which material drifted when a manual stock adjustment has no GL entry
  const movementTotalsByMat = new Map<string, { qty: number; value: number }>();
  for (const mov of movements) {
    const delta = movementSignedDelta(mov.type, mov.quantity);
    const cur = movementTotalsByMat.get(mov.materialId) || { qty: 0, value: 0 };
    cur.qty = roundHalala(cur.qty + delta);
    cur.value = roundHalala(cur.value + delta * Number(mov.unitCost || 0));
    movementTotalsByMat.set(mov.materialId, cur);
  }

  const unpostedByMat = new Map<string, { count: number; value: number }>();
  for (const adj of unpostedAdjustments) {
    const cur = unpostedByMat.get(adj.materialId) || { count: 0, value: 0 };
    cur.count += 1;
    cur.value = roundHalala(cur.value + Math.abs(Number(adj.totalValue || 0)));
    unpostedByMat.set(adj.materialId, cur);
  }

  const subledgerCombinedTotal = roundHalala(subledgerOnHandTotal + subledgerInTransitTotal);
  const onHandDifference = roundHalala(subledgerOnHandTotal - glInventory1300);
  const inTransitDifference = roundHalala(subledgerInTransitTotal - glInTransit1310);
  const totalDifference = roundHalala(subledgerCombinedTotal - glCombinedTotal);
  const hasGlobalVariance =
    Math.abs(onHandDifference) > threshold ||
    Math.abs(inTransitDifference) > threshold ||
    Math.abs(totalDifference) > threshold;

  let negativeStockCount = 0;
  let unpostedAdjustmentCount = 0;

  const allMaterials = Array.from(matMap.values()).map((row) => {
    row.totalSubledgerValue = roundHalala(row.onHandValue + row.inTransitValue);
    row.qtyDriftVsMaster = roundHalala(row.onHandQty + row.inTransitQty - row.materialMasterQty);

    const mov = movementTotalsByMat.get(row.materialId);
    row.movementImpliedQty = mov ? mov.qty : 0;
    row.movementImpliedValue = mov ? mov.value : 0;

    const unposted = unpostedByMat.get(row.materialId);
    row.unpostedAdjustmentCount = unposted ? unposted.count : 0;
    unpostedAdjustmentCount += row.unpostedAdjustmentCount;

    if (row.hasNegativeStock) {
      negativeStockCount += 1;
      row.reasons.push("NEGATIVE_STOCK");
    }

    if (row.unpostedAdjustmentCount > 0) {
      row.reasons.push("UNPOSTED_STOCK_ADJUSTMENT");
    }

    if (!warehouseFilter && Math.abs(row.qtyDriftVsMaster) > threshold) {
      row.reasons.push("MASTER_QTY_DRIFT");
    }

    const movValDiff = roundHalala(row.onHandValue - row.movementImpliedValue);
    if (mov && Math.abs(row.onHandQty - row.movementImpliedQty) > threshold) {
      row.reasons.push("MOVEMENT_QTY_MISMATCH");
    }

    if (row.unpostedAdjustmentCount > 0 && unposted && unposted.value > threshold) {
      row.difference = unposted.value;
    } else if (mov && Math.abs(movValDiff) > threshold && (hasGlobalVariance || row.reasons.length > 0)) {
      row.difference = movValDiff;
      row.reasons.push("MOVEMENT_VALUE_MISMATCH");
    } else if (hasGlobalVariance && Math.abs(row.qtyDriftVsMaster) > threshold) {
      const refCost = row.warehouses[0]?.avgUnitCost || 0;
      row.difference = roundHalala(row.qtyDriftVsMaster * refCost);
    } else if (row.hasNegativeStock) {
      row.difference = row.onHandValue;
    }

    return row;
  });

  // Sort discrepancies first by magnitude descending, then by code
  const discrepancies = allMaterials
    .filter((row) => Math.abs(row.difference) > threshold || row.reasons.length > 0)
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.materialCode.localeCompare(b.materialCode));

  // Only mark reconciled when global GL vs Sub-ledger differences are within SAR 0.01
  // and no unposted adjustment / negative stock anomalies exist.
  const isReconciled =
    Math.abs(onHandDifference) <= threshold &&
    Math.abs(inTransitDifference) <= threshold &&
    Math.abs(totalDifference) <= threshold &&
    negativeStockCount === 0 &&
    unpostedAdjustmentCount === 0;

  return {
    asOfDate: cutoff.toISOString(),
    asOfAccountingDate: accountingDate(cutoff),
    threshold,
    isReconciled,
    stockSnapshotMode: isHistorical ? "CURRENT_SNAPSHOT_VS_HISTORICAL_GL" : "LIVE",
    totals: {
      glInventory1300,
      glInTransit1310,
      glCombinedTotal,
      subledgerOnHandTotal,
      subledgerInTransitTotal,
      subledgerCombinedTotal,
      onHandDifference,
      inTransitDifference,
      totalDifference,
      account1300StoredBalance: roundHalala(Number(acc1300?.balance || 0)),
      account1310StoredBalance: roundHalala(Number(acc1310?.balance || 0)),
      discrepancyCount: discrepancies.length,
      negativeStockCount,
      unpostedAdjustmentCount,
      totalMaterialsChecked: allMaterials.length,
    },
    discrepancies,
    materials: options.includeAll ? allMaterials : discrepancies,
  };
}
