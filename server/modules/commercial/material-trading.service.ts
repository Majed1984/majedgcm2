import crypto from "node:crypto";
import { z } from "zod";
import {
  prisma,
  generateCode,
  hasPermission,
  logAudit,
  roundHalala,
  getSystemSettings,
  sendNotification,
  withSerializableTransaction,
} from "../../utils";
import { updateTransactionFinancialSummary } from "../../routes/transactions";
import { projectOperation } from "../../services/project-operation";
import { accountingYear } from "../../lib/accounting-date";
import { enrichPurchaseOrderWithLandedCosts } from "../procurement/landed-cost.service";
import { voidActiveMarginApprovalsTx } from "./quote-margin.service";

function httpError(message: string, httpStatus = 400, code?: string, extra?: Record<string, unknown>) {
  return Object.assign(new Error(message), { httpStatus, code, ...(extra || {}) });
}

async function ensureDefaultWarehouseTx(tx: any) {
  let wh = await tx.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
  if (!wh) {
    wh = await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  }
  if (!wh) {
    wh = await tx.warehouse.create({
      data: {
        code: "WH-MAIN",
        name: "Main Yanbu Central Warehouse",
        location: "Yanbu Industrial City, KSA",
        managerName: "Warehouse Supervisor",
        isDefault: true,
        isActive: true,
      },
    });
  }
  return wh;
}

import {checkCustomerCreditLimit} from "../../services/customer-credit";

// ============================================================================
// 1. SUPPLIER BIDS MATRIX (RFQ -> VENDOR QUOTES -> WINNER SELECTION -> BOQ QUOTE)
// ============================================================================

export async function listRfqVendorBids(rfqId: string) {
  const rfq = await prisma.rfq.findUnique({ where: { id: rfqId }, select: { id: true, code: true, title: true } });
  if (!rfq) throw httpError("RFQ not found", 404);

  const bids = await prisma.vendorQuoteBid.findMany({
    where: { rfqId },
    include: {
      vendor: { select: { id: true, code: true, name: true, email: true, phone: true, vatNumber: true } },
      material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, sellingPrice: true, quantity: true } },
    },
    orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }, { createdAt: "asc" }],
  });

  // Compute lowest unitCost per item group (materialId or normalized description)
  const lowestByGroup = new Map<string, number>();
  for (const bid of bids) {
    const groupKey = bid.materialId ? `mat:${bid.materialId}` : `desc:${bid.description.trim().toLowerCase()}`;
    const existing = lowestByGroup.get(groupKey);
    if (existing === undefined || bid.unitCost < existing) {
      lowestByGroup.set(groupKey, bid.unitCost);
    }
  }

  return bids.map((bid) => {
    const groupKey = bid.materialId ? `mat:${bid.materialId}` : `desc:${bid.description.trim().toLowerCase()}`;
    const lowest = lowestByGroup.get(groupKey) ?? bid.unitCost;
    const totalCost = roundHalala(bid.quantity * bid.unitCost);
    return {
      ...bid,
      totalCost,
      isLowestBid: Math.abs(bid.unitCost - lowest) < 0.005,
    };
  });
}

export async function createRfqVendorBid(rfqId: string, body: any, actor: any, role: string) {
  const rfq = await prisma.rfq.findUnique({ where: { id: rfqId } });
  if (!rfq) throw httpError("RFQ not found", 404);

  const vendorId = String(body.vendorId || "").trim();
  if (!vendorId) throw httpError("vendorId is required", 400);

  const vendor = await prisma.client.findUnique({ where: { id: vendorId } });
  if (!vendor) throw httpError("Supplier / vendor not found", 404);

  const materialId = body.materialId ? String(body.materialId).trim() : null;
  const material = materialId ? await prisma.material.findUnique({ where: { id: materialId } }) : null;
  if (materialId && !material) throw httpError("Material SKU not found", 404);

  const description = String(body.description || material?.name || "").trim();
  if (!description) throw httpError("Item description or materialId is required", 400);

  const quantity = Number(body.quantity || 0);
  const unitCost = roundHalala(Number(body.unitCost));
  if (!Number.isFinite(quantity) || quantity <= 0) throw httpError("Quantity must be greater than zero", 400);
  if (!Number.isFinite(unitCost) || unitCost < 0) throw httpError("Unit cost must be a non-negative number", 400);

  const leadTimeDays = body.leadTimeDays !== undefined && body.leadTimeDays !== "" && body.leadTimeDays !== null
    ? Math.max(0, Math.round(Number(body.leadTimeDays)))
    : null;
  const validUntil = body.validUntil ? new Date(body.validUntil) : null;
  if (validUntil && Number.isNaN(validUntil.getTime())) {
    throw httpError("Invalid validUntil date", 400);
  }

  return withSerializableTransaction(async (tx) => {
    const code = `BID-${accountingYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const created = await tx.vendorQuoteBid.create({
      data: {
        code,
        rfqId,
        materialId: material?.id || null,
        description,
        quantity,
        unit: String(body.unit || material?.unit || "PCS").trim(),
        vendorId: vendor.id,
        unitCost,
        currency: String(body.currency || "SAR").trim().toUpperCase(),
        leadTimeDays,
        validUntil,
        isSelected: false,
        notes: body.notes ? String(body.notes).trim() : null,
        createdBy: actor?.email || actor?.name || role,
      },
      include: {
        vendor: { select: { id: true, code: true, name: true, email: true, phone: true, vatNumber: true } },
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, sellingPrice: true, quantity: true } },
      },
    });

    await logAudit(
      "CREATE",
      "VendorQuoteBid",
      created.id,
      `Recorded supplier bid ${created.code} from ${vendor.name} on RFQ ${rfq.code}: ${description} (${quantity} ${created.unit} @ SAR ${unitCost})`,
      actor || role,
      tx
    );

    return {
      ...created,
      totalCost: roundHalala(created.quantity * created.unitCost),
    };
  });
}

export async function selectRfqVendorBid(rfqId: string, bidId: string, actor: any, role: string) {
  return withSerializableTransaction(async (tx) => {
    const bid = await tx.vendorQuoteBid.findUnique({
      where: { id: bidId },
      include: { vendor: true, material: true, rfq: true },
    });
    if (!bid || bid.rfqId !== rfqId) {
      throw httpError("Vendor quote bid not found on this RFQ", 404);
    }

    // Deselect competing bids for the exact same material SKU or normalized description on this RFQ
    const siblings = await tx.vendorQuoteBid.findMany({ where: { rfqId } });
    const normalizedDesc = bid.description.trim().toLowerCase();
    const competingIds = siblings
      .filter((s) =>
        s.id !== bid.id &&
        (bid.materialId
          ? s.materialId === bid.materialId
          : !s.materialId && s.description.trim().toLowerCase() === normalizedDesc)
      )
      .map((s) => s.id);

    if (competingIds.length > 0) {
      await tx.vendorQuoteBid.updateMany({
        where: { id: { in: competingIds } },
        data: { isSelected: false },
      });
    }

    const updated = await tx.vendorQuoteBid.update({
      where: { id: bid.id },
      data: { isSelected: true },
      include: {
        vendor: { select: { id: true, code: true, name: true, email: true, phone: true, vatNumber: true } },
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, sellingPrice: true, quantity: true } },
      },
    });

    await logAudit(
      "UPDATE",
      "VendorQuoteBid",
      bid.id,
      `Selected winning supplier bid ${bid.code} (${bid.vendor.name} @ SAR ${bid.unitCost}) for RFQ ${bid.rfq.code}`,
      actor || role,
      tx
    );

    return {
      ...updated,
      totalCost: roundHalala(updated.quantity * updated.unitCost),
    };
  });
}

const RfqLineSourcingItemSchema = z.object({
  rfqLineKey: z.string().trim().min(1).max(200).optional(),
  transactionLineItemId: z.string().trim().min(1).max(120).nullable().optional(),
  materialId: z.string().trim().min(1).max(120).nullable().optional(),
  description: z.string().trim().min(1).max(500).optional(),
  unit: z.string().trim().min(1).max(40).optional(),
  requestedQty: z.number().finite().positive().optional(),
  mode: z.enum(["STOCK", "TRANSFER", "BUY", "MIXED"]),
  stockQty: z.number().finite().min(0).default(0),
  stockWarehouseId: z.string().trim().min(1).max(120).nullable().optional(),
  transferQty: z.number().finite().min(0).default(0),
  transferFromWarehouseId: z.string().trim().min(1).max(120).nullable().optional(),
  buyQty: z.number().finite().min(0).default(0),
}).strict();

export const RfqSourcingBodySchema = z.union([
  z.array(RfqLineSourcingItemSchema).min(1, "At least one sourcing line is required"),
  z.object({
    lines: z.array(RfqLineSourcingItemSchema).min(1, "At least one sourcing line is required"),
  }).strict(),
]);

const CLOSED_PO_STATUSES = ["CANCELLED", "REJECTED", "FULLY_RECEIVED", "CLOSED", "DELIVERED"];

function normalizedLineDesc(desc: string) {
  return String(desc || "").trim().toLowerCase();
}

function buildGroupKey(materialId?: string | null, description?: string | null) {
  return materialId ? `mat:${materialId}` : `desc:${normalizedLineDesc(description || "")}`;
}

export async function getRfqSourcingAvailabilityTx(tx: any, rfqId: string) {
  const rfq = await tx.rfq.findUnique({
    where: { id: rfqId },
    select: { id: true, code: true, title: true, status: true },
  });
  if (!rfq) throw httpError("RFQ not found", 404);

  const [activeWarehouses, savedSourcings, bids, draftHeader] = await Promise.all([
    tx.warehouse.findMany({
      where: { isActive: true },
      orderBy: [{ isDefault: "desc" }, { code: "asc" }],
      select: { id: true, code: true, name: true, location: true, isDefault: true, isActive: true },
    }),
    tx.rfqLineSourcing.findMany({
      where: { rfqId },
      include: {
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true } },
        stockWarehouse: { select: { id: true, code: true, name: true } },
        transferFromWarehouse: { select: { id: true, code: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    tx.vendorQuoteBid.findMany({
      where: { rfqId },
      include: {
        vendor: { select: { id: true, code: true, name: true } },
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true } },
      },
      orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }, { createdAt: "asc" }],
    }),
    tx.transactionHeader.findFirst({
      where: { rfqId, status: { not: "Cancelled" } },
      orderBy: { createdAt: "desc" },
      include: {
        lineItems: {
          orderBy: { itemNumber: "asc" },
          include: {
            material: { select: { id: true, code: true, name: true, unit: true, unitCost: true } },
          },
        },
      },
    }),
  ]);

  type DiscoveredLine = {
    rfqLineKey: string;
    transactionLineItemId: string | null;
    materialId: string | null;
    description: string;
    unit: string;
    requestedQty: number;
    sourcingDecision: any | null;
  };

  const discovered: DiscoveredLine[] = [];
  const usedSourcingIds = new Set<string>();
  const coveredMaterialIds = new Set<string>();
  const coveredUnmappedDescs = new Set<string>();

  // 1. Pre-sourcing draft BoQ lines (only those without costBasis so already-built split quotes are not re-expanded)
  const preSourcingTxLines = (draftHeader?.lineItems || []).filter((li: any) => !li.costBasis);
  for (const li of preSourcingTxLines) {
    const matched = savedSourcings.find(
      (s: any) =>
        !usedSourcingIds.has(s.id) &&
        (s.transactionLineItemId === li.id ||
          s.rfqLineKey === `txLine:${li.id}` ||
          (li.materialId && s.materialId === li.materialId && !s.transactionLineItemId))
    );
    if (matched) usedSourcingIds.add(matched.id);
    const matId = matched?.materialId ?? li.materialId ?? null;
    const desc = matched?.description || li.description;
    if (matId) coveredMaterialIds.add(matId);
    else coveredUnmappedDescs.add(normalizedLineDesc(desc));

    discovered.push({
      rfqLineKey: matched?.rfqLineKey || `txLine:${li.id}`,
      transactionLineItemId: li.id,
      materialId: matId,
      description: desc,
      unit: matched?.unit || li.unit || li.material?.unit || "PCS",
      requestedQty: roundHalala(Number(li.quantity)),
      sourcingDecision: matched || null,
    });
  }

  // 2. Remaining saved RfqLineSourcing records (e.g. pure STOCK/TRANSFER or direct sourcing lines)
  for (const s of savedSourcings) {
    if (usedSourcingIds.has(s.id)) continue;
    usedSourcingIds.add(s.id);
    if (s.materialId) coveredMaterialIds.add(s.materialId);
    else coveredUnmappedDescs.add(normalizedLineDesc(s.description));

    discovered.push({
      rfqLineKey: s.rfqLineKey,
      transactionLineItemId: s.transactionLineItemId || null,
      materialId: s.materialId || null,
      description: s.description,
      unit: s.unit || s.material?.unit || "PCS",
      requestedQty: roundHalala(Number(s.requestedQty)),
      sourcingDecision: s,
    });
  }

  // 3. Distinct item groups from VendorQuoteBid not already represented
  const seenBidGroups = new Set<string>();
  for (const bid of bids) {
    const gk = buildGroupKey(bid.materialId, bid.description);
    if (seenBidGroups.has(gk)) continue;
    seenBidGroups.add(gk);
    if (bid.materialId && coveredMaterialIds.has(bid.materialId)) continue;
    if (!bid.materialId && coveredUnmappedDescs.has(normalizedLineDesc(bid.description))) continue;

    if (bid.materialId) coveredMaterialIds.add(bid.materialId);
    else coveredUnmappedDescs.add(normalizedLineDesc(bid.description));

    discovered.push({
      rfqLineKey: gk,
      transactionLineItemId: null,
      materialId: bid.materialId || null,
      description: bid.description,
      unit: bid.unit || bid.material?.unit || "PCS",
      requestedQty: roundHalala(Number(bid.quantity)),
      sourcingDecision: null,
    });
  }

  const materialIds = Array.from(
    new Set(discovered.map((l) => l.materialId).filter((m): m is string => Boolean(m)))
  );
  const activeWarehouseIds = activeWarehouses.map((w: any) => w.id);
  const defaultWarehouseId =
    activeWarehouses.find((w: any) => w.isDefault)?.id || activeWarehouses[0]?.id || null;

  const [materials, warehouseStocks, openUnreservedPoItems, allPoItemsForLastCost] =
    materialIds.length > 0
      ? await Promise.all([
          tx.material.findMany({
            where: { id: { in: materialIds } },
            select: { id: true, code: true, name: true, unit: true, unitCost: true, quantity: true },
          }),
          activeWarehouseIds.length > 0
            ? tx.warehouseStock.findMany({
                where: { materialId: { in: materialIds }, warehouseId: { in: activeWarehouseIds } },
              })
            : Promise.resolve([]),
          tx.poItem.findMany({
            where: {
              materialId: { in: materialIds },
              salesOrderItemId: null,
              po: {
                salesOrderId: null,
                status: { notIn: CLOSED_PO_STATUSES },
              },
            },
            select: { materialId: true, quantity: true, receivedQuantity: true },
          }),
          tx.poItem.findMany({
            where: {
              materialId: { in: materialIds },
              po: { status: { notIn: ["CANCELLED", "REJECTED"] } },
            },
            include: { po: { select: { createdAt: true } } },
            orderBy: { po: { createdAt: "desc" } },
          }),
        ])
      : [[], [], [], []];

  const materialMap = new Map<string, any>(materials.map((m: any) => [m.id, m]));
  const stockMap = new Map<string, any>(
    warehouseStocks.map((ws: any) => [`${ws.warehouseId}:${ws.materialId}`, ws])
  );

  const incomingByMaterial = new Map<string, number>();
  for (const poi of openUnreservedPoItems) {
    if (!poi.materialId) continue;
    const openQty = roundHalala(Math.max(0, Number(poi.quantity) - Number(poi.receivedQuantity)));
    if (openQty > 0) {
      incomingByMaterial.set(
        poi.materialId,
        roundHalala((incomingByMaterial.get(poi.materialId) || 0) + openQty)
      );
    }
  }

  const lastPurchaseCostByMaterial = new Map<string, number>();
  for (const poi of allPoItemsForLastCost) {
    if (!poi.materialId || lastPurchaseCostByMaterial.has(poi.materialId)) continue;
    lastPurchaseCostByMaterial.set(poi.materialId, roundHalala(Number(poi.unitPrice)));
  }

  const incompleteReasons: string[] = [];
  if (discovered.length === 0) {
    incompleteReasons.push("No RFQ lines or sourcing decisions defined.");
  }

  const enrichedLines = discovered.map((line) => {
    const matchingBids = bids.filter((b: any) =>
      line.materialId
        ? b.materialId === line.materialId
        : !b.materialId && normalizedLineDesc(b.description) === normalizedLineDesc(line.description)
    );
    const selectedBid = matchingBids.find((b: any) => b.isSelected) || null;
    const mat = line.materialId ? materialMap.get(line.materialId) || null : null;

    if (!line.materialId) {
      const dec = line.sourcingDecision;
      if (!dec) {
        incompleteReasons.push(`Line "${line.description}" has no sourcing decision.`);
      } else {
        const sumQty = roundHalala(Number(dec.stockQty) + Number(dec.transferQty) + Number(dec.buyQty));
        if (Math.abs(sumQty - line.requestedQty) > 0.001) {
          incompleteReasons.push(`Line "${line.description}" sourcing quantities (${sumQty}) do not match requested quantity (${line.requestedQty}).`);
        }
        if (Number(dec.stockQty) > 0 || Number(dec.transferQty) > 0) {
          incompleteReasons.push(`Line "${line.description}" requires material mapping before using STOCK or TRANSFER.`);
        }
        if (Number(dec.buyQty) > 0 && !selectedBid) {
          incompleteReasons.push(`Line "${line.description}" requires a selected vendor bid for BUY quantity (${dec.buyQty}).`);
        }
      }

      return {
        rfqLineKey: line.rfqLineKey,
        transactionLineItemId: line.transactionLineItemId,
        materialId: null,
        material: null,
        description: line.description,
        unit: line.unit,
        requestedQty: line.requestedQty,
        needsMaterialMapping: true,
        warehouses: [],
        totals: { onHand: 0, reserved: 0, available: 0, incoming: 0 },
        availableToPromise: 0,
        bidCount: matchingBids.length,
        selectedBid: selectedBid
          ? {
              id: selectedBid.id,
              code: selectedBid.code,
              vendorId: selectedBid.vendorId,
              vendorName: selectedBid.vendor?.name || null,
              unitCost: roundHalala(Number(selectedBid.unitCost)),
              leadTimeDays: selectedBid.leadTimeDays ?? null,
            }
          : null,
        sourcingDecision: line.sourcingDecision,
      };
    }

    const totalIncomingForMat = incomingByMaterial.get(line.materialId) || 0;
    const lastCost = roundHalala(
      lastPurchaseCostByMaterial.get(line.materialId) ?? Number(mat?.unitCost ?? 0)
    );

    const warehouseRows = activeWarehouses.map((wh: any) => {
      const ws = stockMap.get(`${wh.id}:${line.materialId}`);
      const onHand = roundHalala(Number(ws?.quantity ?? 0));
      const reserved = roundHalala(Number(ws?.reservedQuantity ?? 0));
      const available = roundHalala(Math.max(0, onHand - reserved));
      const incoming = wh.id === defaultWarehouseId ? totalIncomingForMat : 0;
      const hasWarehouseWac = Boolean(ws && Number(ws.avgUnitCost) > 0);
      const wacFallback = !hasWarehouseWac;
      const wac = roundHalala(
        hasWarehouseWac ? Number(ws.avgUnitCost) : Number(mat?.unitCost ?? 0)
      );
      return {
        warehouseId: wh.id,
        warehouseCode: wh.code,
        warehouseName: wh.name,
        isDefault: Boolean(wh.isDefault),
        onHand,
        reserved,
        available,
        incoming,
        wac,
        wacFallback,
        lastPurchaseCost: lastCost,
      };
    });

    const totals = {
      onHand: roundHalala(warehouseRows.reduce((s: number, w: any) => s + w.onHand, 0)),
      reserved: roundHalala(warehouseRows.reduce((s: number, w: any) => s + w.reserved, 0)),
      available: roundHalala(warehouseRows.reduce((s: number, w: any) => s + w.available, 0)),
      incoming: roundHalala(warehouseRows.reduce((s: number, w: any) => s + w.incoming, 0)),
    };
    const availableToPromise = roundHalala(totals.available + totals.incoming);

    const dec = line.sourcingDecision;
    const whById = new Map<string, any>(warehouseRows.map((w: any) => [w.warehouseId, w]));
    const chosenWhIds = [
      dec && Number(dec.stockQty) > 0 ? dec.stockWarehouseId : null,
      dec && Number(dec.transferQty) > 0 ? dec.transferFromWarehouseId : null,
    ].filter((id): id is string => Boolean(id));
    const wacFallbackWarning =
      chosenWhIds.length > 0
        ? chosenWhIds.some((id) => Boolean(whById.get(id)?.wacFallback))
        : warehouseRows.some((w: any) => w.onHand > 0 && w.wacFallback) ||
          (warehouseRows.length > 0 && warehouseRows.every((w: any) => w.wacFallback));
    const wacFallbackMessage = wacFallbackWarning
      ? "Warehouse has no WAC; cost fell back to material list cost."
      : null;

    if (!dec) {
      incompleteReasons.push(`Line "${line.description}" has no sourcing decision.`);
    } else {
      const sumQty = roundHalala(Number(dec.stockQty) + Number(dec.transferQty) + Number(dec.buyQty));
      if (Math.abs(sumQty - line.requestedQty) > 0.001) {
        incompleteReasons.push(`Line "${line.description}" sourcing quantities (${sumQty}) do not match requested quantity (${line.requestedQty}).`);
      }
      if (Number(dec.stockQty) > 0 && !dec.stockWarehouseId) {
        incompleteReasons.push(`Line "${line.description}" is missing stockWarehouseId.`);
      }
      if (Number(dec.transferQty) > 0 && !dec.transferFromWarehouseId) {
        incompleteReasons.push(`Line "${line.description}" is missing transferFromWarehouseId.`);
      }
      if (Number(dec.buyQty) > 0 && !selectedBid) {
        incompleteReasons.push(`Line "${line.description}" requires a selected vendor bid for BUY quantity (${dec.buyQty}).`);
      }
    }

    return {
      rfqLineKey: line.rfqLineKey,
      transactionLineItemId: line.transactionLineItemId,
      materialId: line.materialId,
      material: mat
        ? { id: mat.id, code: mat.code, name: mat.name, unit: mat.unit, unitCost: roundHalala(Number(mat.unitCost)) }
        : null,
      description: line.description,
      unit: line.unit,
      requestedQty: line.requestedQty,
      needsMaterialMapping: false,
      wacFallbackWarning,
      wacFallbackMessage,
      warehouses: warehouseRows,
      totals,
      availableToPromise,
      bidCount: matchingBids.length,
      selectedBid: selectedBid
        ? {
            id: selectedBid.id,
            code: selectedBid.code,
            vendorId: selectedBid.vendorId,
            vendorName: selectedBid.vendor?.name || null,
            unitCost: roundHalala(Number(selectedBid.unitCost)),
            leadTimeDays: selectedBid.leadTimeDays ?? null,
          }
        : null,
      sourcingDecision: line.sourcingDecision,
    };
  });

  return {
    rfqId: rfq.id,
    rfqCode: rfq.code,
    rfqTitle: rfq.title,
    activeWarehouses,
    lines: enrichedLines,
    sourcingComplete: enrichedLines.length > 0 && incompleteReasons.length === 0,
    incompleteReasons,
  };
}

export async function getRfqSourcingAvailability(rfqId: string) {
  return getRfqSourcingAvailabilityTx(prisma, rfqId);
}

export async function saveRfqLineSourcing(rfqId: string, rawBody: unknown, actor: any, role: string) {
  const parsed = RfqSourcingBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw httpError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      400,
      "VALIDATION_ERROR"
    );
  }
  const inputLines = Array.isArray(parsed.data) ? parsed.data : parsed.data.lines;
  const actorId = String(actor?.id || actor?.email || role || "SYSTEM");

  return withSerializableTransaction(async (tx) => {
    const rfq = await tx.rfq.findUnique({ where: { id: rfqId } });
    if (!rfq) throw httpError("RFQ not found", 404);

    const activeWarehouses = await tx.warehouse.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
    });
    const activeWarehouseMap = new Map<string, any>(activeWarehouses.map((w: any) => [w.id, w]));

    const bids = await tx.vendorQuoteBid.findMany({ where: { rfqId } });
    const seenLineKeys = new Set<string>();
    const cumulativeAllocated = new Map<string, number>();

    const normalizedUpserts: Array<{
      rfqLineKey: string;
      transactionLineItemId: string | null;
      materialId: string | null;
      description: string;
      unit: string;
      requestedQty: number;
      mode: string;
      stockQty: number;
      stockWarehouseId: string | null;
      transferQty: number;
      transferFromWarehouseId: string | null;
      buyQty: number;
    }> = [];

    for (const item of inputLines) {
      let txLine: any = null;
      if (item.transactionLineItemId) {
        txLine = await tx.transactionLineItem.findUnique({
          where: { id: item.transactionLineItemId },
          include: { transaction: { select: { rfqId: true } }, material: true },
        });
        if (!txLine || txLine.transaction?.rfqId !== rfqId) {
          throw httpError("Referenced transaction line item does not belong to this RFQ.", 404, "LINE_NOT_FOUND");
        }
      }

      const materialId = item.materialId !== undefined ? item.materialId : (txLine?.materialId ?? null);
      const material = materialId
        ? await tx.material.findUnique({ where: { id: materialId } })
        : null;
      if (materialId && !material) {
        throw httpError(`Material ${materialId} not found.`, 404, "MATERIAL_NOT_FOUND");
      }

      const matchingBid = bids.find((b: any) =>
        materialId
          ? b.materialId === materialId
          : item.description && !b.materialId && normalizedLineDesc(b.description) === normalizedLineDesc(item.description)
      );

      const description = String(
        item.description || txLine?.description || material?.name || matchingBid?.description || ""
      ).trim();
      if (!description) {
        throw httpError("Each sourcing line must specify a description, materialId, or transactionLineItemId.", 400, "VALIDATION_ERROR");
      }

      const unit = String(item.unit || txLine?.unit || material?.unit || matchingBid?.unit || "PCS").trim();
      const stockQty = roundHalala(Number(item.stockQty ?? 0));
      const transferQty = roundHalala(Number(item.transferQty ?? 0));
      const buyQty = roundHalala(Number(item.buyQty ?? 0));
      const sumQty = roundHalala(stockQty + transferQty + buyQty);

      const inferredRequested =
        item.requestedQty !== undefined
          ? roundHalala(Number(item.requestedQty))
          : txLine
          ? roundHalala(Number(txLine.quantity))
          : matchingBid
          ? roundHalala(Number(matchingBid.quantity))
          : sumQty;

      if (txLine && item.requestedQty !== undefined && Math.abs(inferredRequested - roundHalala(Number(txLine.quantity))) > 0.001) {
        throw httpError(
          `Requested quantity (${inferredRequested}) does not match quote line quantity (${txLine.quantity}) for "${description}".`,
          400,
          "SOURCING_QTY_MISMATCH"
        );
      }

      if (inferredRequested <= 0) {
        throw httpError(`Requested quantity for "${description}" must be greater than zero.`, 400, "INVALID_QUANTITY");
      }
      if (Math.abs(sumQty - inferredRequested) > 0.001) {
        throw httpError(
          `Sourcing split (stock ${stockQty} + transfer ${transferQty} + buy ${buyQty} = ${sumQty}) must equal requested quantity (${inferredRequested}) for "${description}".`,
          400,
          "SOURCING_QTY_MISMATCH"
        );
      }

      const mode = item.mode;
      if (mode === "STOCK" && (stockQty <= 0 || transferQty > 0 || buyQty > 0)) {
        throw httpError(`Mode STOCK requires stockQty > 0 and transferQty = buyQty = 0 for "${description}".`, 400, "INVALID_SOURCING_MODE");
      }
      if (mode === "TRANSFER" && (transferQty <= 0 || stockQty > 0 || buyQty > 0)) {
        throw httpError(`Mode TRANSFER requires transferQty > 0 and stockQty = buyQty = 0 for "${description}".`, 400, "INVALID_SOURCING_MODE");
      }
      if (mode === "BUY" && (buyQty <= 0 || stockQty > 0 || transferQty > 0)) {
        throw httpError(`Mode BUY requires buyQty > 0 and stockQty = transferQty = 0 for "${description}".`, 400, "INVALID_SOURCING_MODE");
      }
      if (mode === "MIXED") {
        const positiveBuckets = [stockQty > 0, transferQty > 0, buyQty > 0].filter(Boolean).length;
        if (positiveBuckets < 2) {
          throw httpError(`Mode MIXED requires at least two positive sourcing quantities for "${description}".`, 400, "INVALID_SOURCING_MODE");
        }
      }

      if ((stockQty > 0 || transferQty > 0) && !materialId) {
        throw httpError(`Line "${description}" needs a materialId before sourcing from STOCK or TRANSFER.`, 400, "MATERIAL_MAPPING_REQUIRED");
      }

      let stockWarehouseId: string | null = null;
      if (stockQty > 0) {
        stockWarehouseId = item.stockWarehouseId ? String(item.stockWarehouseId).trim() : null;
        if (!stockWarehouseId || !activeWarehouseMap.has(stockWarehouseId)) {
          throw httpError(`Active stockWarehouseId is required when stockQty > 0 for "${description}".`, 400, "INVALID_WAREHOUSE");
        }
        const ws = await tx.warehouseStock.findUnique({
          where: { warehouseId_materialId: { warehouseId: stockWarehouseId, materialId: materialId! } },
        });
        const available = roundHalala(Math.max(0, Number(ws?.quantity ?? 0) - Number(ws?.reservedQuantity ?? 0)));
        const allocKey = `${stockWarehouseId}:${materialId}`;
        const nextAlloc = roundHalala((cumulativeAllocated.get(allocKey) || 0) + stockQty);
        if (nextAlloc > available + 0.0001) {
          const wh = activeWarehouseMap.get(stockWarehouseId);
          throw httpError(
            `Stock allocation (${nextAlloc}) exceeds available stock (${available}) in warehouse ${wh.code} (${wh.name}) for "${description}".`,
            409,
            "INSUFFICIENT_WAREHOUSE_STOCK"
          );
        }
        cumulativeAllocated.set(allocKey, nextAlloc);
      }

      let transferFromWarehouseId: string | null = null;
      if (transferQty > 0) {
        transferFromWarehouseId = item.transferFromWarehouseId ? String(item.transferFromWarehouseId).trim() : null;
        if (!transferFromWarehouseId || !activeWarehouseMap.has(transferFromWarehouseId)) {
          throw httpError(`Active transferFromWarehouseId is required when transferQty > 0 for "${description}".`, 400, "INVALID_WAREHOUSE");
        }
        if (stockWarehouseId && stockWarehouseId === transferFromWarehouseId) {
          throw httpError(`stockWarehouseId and transferFromWarehouseId must be different warehouses for "${description}".`, 400, "SAME_WAREHOUSE_TRANSFER");
        }
        const ws = await tx.warehouseStock.findUnique({
          where: { warehouseId_materialId: { warehouseId: transferFromWarehouseId, materialId: materialId! } },
        });
        const available = roundHalala(Math.max(0, Number(ws?.quantity ?? 0) - Number(ws?.reservedQuantity ?? 0)));
        const allocKey = `${transferFromWarehouseId}:${materialId}`;
        const nextAlloc = roundHalala((cumulativeAllocated.get(allocKey) || 0) + transferQty);
        if (nextAlloc > available + 0.0001) {
          const wh = activeWarehouseMap.get(transferFromWarehouseId);
          throw httpError(
            `Transfer allocation (${nextAlloc}) exceeds available stock (${available}) in source warehouse ${wh.code} (${wh.name}) for "${description}".`,
            409,
            "INSUFFICIENT_TRANSFER_STOCK"
          );
        }
        cumulativeAllocated.set(allocKey, nextAlloc);
      }

      const rfqLineKey =
        item.rfqLineKey ||
        (txLine ? `txLine:${txLine.id}` : buildGroupKey(materialId, description));
      if (seenLineKeys.has(rfqLineKey)) {
        throw httpError(`Duplicate sourcing decision for line key "${rfqLineKey}".`, 400, "DUPLICATE_SOURCING_LINE");
      }
      seenLineKeys.add(rfqLineKey);

      normalizedUpserts.push({
        rfqLineKey,
        transactionLineItemId: txLine?.id || null,
        materialId: materialId || null,
        description,
        unit,
        requestedQty: inferredRequested,
        mode,
        stockQty,
        stockWarehouseId,
        transferQty,
        transferFromWarehouseId,
        buyQty,
      });
    }

    const decidedAt = new Date();
    for (const row of normalizedUpserts) {
      await tx.rfqLineSourcing.upsert({
        where: { rfqId_rfqLineKey: { rfqId, rfqLineKey: row.rfqLineKey } },
        update: {
          transactionLineItemId: row.transactionLineItemId,
          materialId: row.materialId,
          description: row.description,
          unit: row.unit,
          requestedQty: row.requestedQty,
          mode: row.mode,
          stockQty: row.stockQty,
          stockWarehouseId: row.stockWarehouseId,
          transferQty: row.transferQty,
          transferFromWarehouseId: row.transferFromWarehouseId,
          buyQty: row.buyQty,
          decidedById: actorId,
          decidedAt,
        },
        create: {
          rfqId,
          rfqLineKey: row.rfqLineKey,
          transactionLineItemId: row.transactionLineItemId,
          materialId: row.materialId,
          description: row.description,
          unit: row.unit,
          requestedQty: row.requestedQty,
          mode: row.mode,
          stockQty: row.stockQty,
          stockWarehouseId: row.stockWarehouseId,
          transferQty: row.transferQty,
          transferFromWarehouseId: row.transferFromWarehouseId,
          buyQty: row.buyQty,
          decidedById: actorId,
          decidedAt,
        },
      });
    }

    await logAudit(
      "UPDATE",
      "RfqLineSourcing",
      rfq.id,
      `Saved ${normalizedUpserts.length} sourcing decision(s) on RFQ ${rfq.code} (${normalizedUpserts.map((r) => `${r.rfqLineKey}:${r.mode}`).join(", ")})`,
      actor || role,
      tx
    );

    return getRfqSourcingAvailabilityTx(tx, rfqId);
  });
}

export async function buildQuoteFromSelectedBids(rfqId: string, body: any, actor: any, role: string) {
  const markupPct = Math.max(0, Number(body?.markupPct ?? 20));
  const sysSettings = await getSystemSettings();
  const defaultVatPct = roundHalala(Number(sysSettings.vatRate ?? 0.15) * 100);
  const vatRatePercentage =
    body?.vatRatePercentage !== undefined ? Math.max(0, Number(body.vatRatePercentage)) : defaultVatPct;
  const currency = String(body?.currency || "SAR").trim().toUpperCase();

  return withSerializableTransaction(async (tx) => {
    const rfq = await tx.rfq.findUnique({
      where: { id: rfqId },
      include: { client: true },
    });
    if (!rfq) throw httpError("RFQ not found", 404);

    const availability = await getRfqSourcingAvailabilityTx(tx, rfqId);
    if (!availability.sourcingComplete) {
      throw httpError(
        `Sourcing is incomplete for RFQ ${rfq.code}: ${availability.incompleteReasons.join(" ")}`,
        409,
        "SOURCING_INCOMPLETE",
        { incompleteReasons: availability.incompleteReasons }
      );
    }

    const createdByStr = actor?.email || actor?.name || role || "SYSTEM";
    const snapshotAt = new Date();

    type BuiltLineSpec = {
      materialId: string | null;
      preferredVendorId: string | null;
      leadTimeDays: number | null;
      description: string;
      quantity: number;
      unit: string;
      unitCost: number;
      costBasis: "STOCK" | "TRANSFER" | "BID";
      sourcingWarehouseId: string | null;
      sourceTxLineItemId: string | null;
    };

    const builtLines: BuiltLineSpec[] = [];
    for (const line of availability.lines) {
      const dec = line.sourcingDecision;
      if (!dec) {
        throw httpError(
          `Sourcing decision missing for line "${line.description}".`,
          409,
          "SOURCING_INCOMPLETE"
        );
      }

      const resolveWarehouseWac = async (warehouseId: string) => {
        if (!line.materialId) return 0;
        const ws = await tx.warehouseStock.findUnique({
          where: { warehouseId_materialId: { warehouseId, materialId: line.materialId } },
        });
        if (ws && Number(ws.avgUnitCost) > 0) return roundHalala(Number(ws.avgUnitCost));
        return roundHalala(Number(line.material?.unitCost ?? 0));
      };

      const isMixed = dec.mode === "MIXED";

      if (Number(dec.stockQty) > 0) {
        if (!dec.stockWarehouseId) {
          throw httpError(`Missing stockWarehouseId for "${line.description}".`, 409, "SOURCING_INCOMPLETE");
        }
        const unitCost = await resolveWarehouseWac(dec.stockWarehouseId);
        builtLines.push({
          materialId: line.materialId,
          preferredVendorId: null,
          leadTimeDays: 1,
          description: isMixed ? `${line.description} [STOCK]` : line.description,
          quantity: roundHalala(Number(dec.stockQty)),
          unit: line.unit || "PCS",
          unitCost,
          costBasis: "STOCK",
          sourcingWarehouseId: dec.stockWarehouseId,
          sourceTxLineItemId: line.transactionLineItemId,
        });
      }

      if (Number(dec.transferQty) > 0) {
        if (!dec.transferFromWarehouseId) {
          throw httpError(`Missing transferFromWarehouseId for "${line.description}".`, 409, "SOURCING_INCOMPLETE");
        }
        const unitCost = await resolveWarehouseWac(dec.transferFromWarehouseId);
        builtLines.push({
          materialId: line.materialId,
          preferredVendorId: null,
          leadTimeDays: 3,
          description: isMixed ? `${line.description} [TRANSFER]` : line.description,
          quantity: roundHalala(Number(dec.transferQty)),
          unit: line.unit || "PCS",
          unitCost,
          costBasis: "TRANSFER",
          sourcingWarehouseId: dec.transferFromWarehouseId,
          sourceTxLineItemId: line.transactionLineItemId,
        });
      }

      if (Number(dec.buyQty) > 0) {
        if (!line.selectedBid) {
          throw httpError(
            `No selected vendor bid for BUY quantity on line "${line.description}".`,
            409,
            "SOURCING_INCOMPLETE"
          );
        }
        const unitCost = roundHalala(Number(line.selectedBid.unitCost));
        builtLines.push({
          materialId: line.materialId,
          preferredVendorId: line.selectedBid.vendorId,
          leadTimeDays: line.selectedBid.leadTimeDays ?? 7,
          description: isMixed ? `${line.description} [BUY]` : line.description,
          quantity: roundHalala(Number(dec.buyQty)),
          unit: line.unit || "PCS",
          unitCost,
          costBasis: "BID",
          sourcingWarehouseId: null,
          sourceTxLineItemId: line.transactionLineItemId,
        });
      }
    }

    if (builtLines.length === 0) {
      throw httpError("No sourced quote lines could be built.", 409, "SOURCING_INCOMPLETE");
    }

    let header: any = null;
    const previousSellingByKey = new Map<string, number>();
    let isRefreshingExistingQuote = false;
    if (body?.transactionId) {
      header = await tx.transactionHeader.findUnique({
        where: { id: String(body.transactionId) },
        include: { lineItems: true },
      });
      if (!header || header.rfqId !== rfq.id) {
        throw httpError("Target quotation header not found for this RFQ", 404);
      }
      if (["Approved", "Converted"].includes(header.status)) {
        throw httpError(`Target quotation ${header.code} is locked in ${header.status} status.`, 400);
      }
      isRefreshingExistingQuote = true;
      for (const li of header.lineItems || []) {
        const key = `${li.materialId || ""}::${li.costBasis || ""}`;
        if (li.materialId && !previousSellingByKey.has(key)) {
          previousSellingByKey.set(key, Number(li.sellingPricePerUnitExVat) || 0);
        }
        if (li.materialId && !previousSellingByKey.has(`${li.materialId}::`)) {
          previousSellingByKey.set(`${li.materialId}::`, Number(li.sellingPricePerUnitExVat) || 0);
        }
      }
      // Replace any pre-sourcing draft lines or previously sourced snapshot lines for the same materials
      const replacedIds = new Set<string>(
        builtLines.map((b) => b.sourceTxLineItemId).filter((id): id is string => Boolean(id))
      );
      const builtMaterialIds = new Set(
        builtLines.map((b) => b.materialId).filter((id): id is string => Boolean(id))
      );
      for (const li of header.lineItems || []) {
        if (li.costSnapshotAt && li.materialId && builtMaterialIds.has(li.materialId)) {
          replacedIds.add(li.id);
        }
      }
      if (replacedIds.size > 0) {
        const idsToDelete = Array.from(replacedIds);
        await tx.transactionLineItem.deleteMany({
          where: { transactionId: header.id, id: { in: idsToDelete } },
        });
        header.lineItems = (header.lineItems || []).filter((li: any) => !replacedIds.has(li.id));
      }
    }

    if (!header) {
      const year = accountingYear();
      const count = await tx.transactionHeader.count();
      const suffix = crypto.randomUUID().slice(0, 4).toUpperCase();
      let code = `TRN-${year}-${String(count + 1).padStart(4, "0")}`;
      const dup = await tx.transactionHeader.findUnique({ where: { code } });
      if (dup) code = `${code}-${suffix}`;

      const maxLead = builtLines.reduce((m, b) => Math.max(m, Number(b.leadTimeDays || 7)), 1);
      header = await tx.transactionHeader.create({
        data: {
          code,
          rfqId: rfq.id,
          clientId: rfq.clientId,
          subject: String(body?.subject || rfq.title).trim(),
          transactionType: "Material Supply",
          currency,
          status: "Draft",
          revisionCount: 0,
          createdBy: createdByStr,
          financialSummary: {
            create: {
              currency,
              vatRatePercentage,
              totalCostExVat: 0,
              totalRevenueExVat: 0,
              netProfitExVat: 0,
              markupPercentage: 0,
              grossMarginPercentage: 0,
              clientVatAmount: 0,
              clientGrandTotalIncVat: 0,
            },
          },
          terms: {
            create: {
              quoteValidityDays: Number(body?.quoteValidityDays || 30),
              paymentTerms:
                body?.paymentTerms || "50% Advance upon PO Confirmation, 50% upon Delivery & ZATCA Invoice",
              deliveryWindowMinDays: Math.max(1, maxLead),
              deliveryWindowMaxDays: Math.max(maxLead + 5, 14),
              subVendorDeliveryType: body?.subVendorDeliveryType || "WAREHOUSE_CROSS_DOCK",
              clientFacingDeliveryMinDays: Math.max(1, maxLead + 2),
              clientFacingDeliveryMaxDays: Math.max(maxLead + 7, 14),
            },
          },
          parties: {
            create: [
              {
                partyType: "CLIENT",
                name: rfq.client.name,
                email: rfq.client.email || null,
                phone: rfq.client.phone || null,
                crNumber: rfq.client.crNumber || null,
                vatNumber: rfq.client.vatNumber || null,
                address: rfq.client.street
                  ? `${rfq.client.street}, ${rfq.client.city || "Riyadh"}`
                  : rfq.client.city || "Riyadh, Kingdom of Saudi Arabia",
              },
              {
                partyType: "SELLER",
                name: sysSettings.companyName || "Gulf Contracting & Manpower Co.",
                contactName: actor?.name || "Commercial Estimating Desk",
                email: actor?.email || "commercial@gcm.com.sa",
                crNumber: sysSettings.crNumber || "1010123456",
                vatNumber: sysSettings.vatNumber || "300000000000003",
                address: `${sysSettings.street || "King Fahd Road"}, ${sysSettings.city || "Riyadh"}`,
              },
            ],
          },
          versions: {
            create: [
              {
                versionCode: `${code}-REV0`,
                revisionNumber: 0,
                status: "Draft",
                isLocked: false,
                createdBy: createdByStr,
              },
            ],
          },
        },
        include: { lineItems: true },
      });
    }

    const hasExplicitMarkup = body?.markupPct !== undefined && body?.markupPct !== null && body?.markupPct !== "";
    let nextNum = (header.lineItems?.length || 0) + 1;
    for (const line of builtLines) {
      const qty = Math.max(0.01, Number(line.quantity));
      const costPrice = roundHalala(Number(line.unitCost));
      const preservedSell =
        isRefreshingExistingQuote && !hasExplicitMarkup && line.materialId
          ? previousSellingByKey.get(`${line.materialId}::${line.costBasis || ""}`) ??
            previousSellingByKey.get(`${line.materialId}::`)
          : undefined;
      const sellingPrice =
        preservedSell !== undefined && preservedSell > 0
          ? roundHalala(preservedSell)
          : roundHalala(costPrice * (1 + markupPct / 100));
      const totalCostExVat = roundHalala(qty * costPrice);
      const totalSellingExVat = roundHalala(qty * sellingPrice);
      const netProfitExVat = roundHalala(totalSellingExVat - totalCostExVat);
      const lineMarkup = totalCostExVat > 0 ? roundHalala((netProfitExVat / totalCostExVat) * 100) : 0;
      const lineMargin = totalSellingExVat > 0 ? roundHalala((netProfitExVat / totalSellingExVat) * 100) : 0;
      const vatAmount = roundHalala(totalSellingExVat * (vatRatePercentage / 100));
      const totalIncVat = roundHalala(totalSellingExVat + vatAmount);

      await tx.transactionLineItem.create({
        data: {
          transactionId: header.id,
          itemNumber: nextNum++,
          materialId: line.materialId,
          preferredVendorId: line.preferredVendorId,
          leadTimeDays: line.leadTimeDays,
          description: line.description,
          quantity: qty,
          unit: line.unit || "PCS",
          costPricePerUnitExVat: costPrice,
          sellingPricePerUnitExVat: sellingPrice,
          totalCostExVat,
          totalSellingExVat,
          netProfitExVat,
          markupPercentage: lineMarkup,
          grossMarginPercentage: lineMargin,
          vatRatePercentage,
          vatAmount,
          totalIncVat,
          costBasis: line.costBasis,
          unitCostSnapshot: costPrice,
          costSnapshotAt: snapshotAt,
          sourcingWarehouseId: line.sourcingWarehouseId,
        },
      });
    }

    await updateTransactionFinancialSummary(header.id, tx);

    // Group 3: refreshing cost snapshots from sourcing voids any active margin approval
    // and returns the quote to NEEDS_MARGIN_APPROVAL if margins are below minimum.
    if (isRefreshingExistingQuote) {
      await voidActiveMarginApprovalsTx(
        tx,
        header.id,
        `Cost snapshot refreshed from sourcing on RFQ ${rfq.code}`,
        actor || role
      );
    }

    if (["Pending Review", "Accepted", "Assigned", "On Sourcing"].includes(rfq.status)) {
      await tx.rfq.update({
        where: { id: rfq.id },
        data: { status: "Proposal Preparation" },
      });
    }

    const fullHeader = await tx.transactionHeader.findUnique({
      where: { id: header.id },
      include: {
        client: true,
        lineItems: {
          orderBy: { itemNumber: "asc" },
          include: {
            material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, quantity: true } },
            preferredVendor: { select: { id: true, code: true, name: true } },
          },
        },
        financialSummary: true,
        terms: true,
      },
    });

    await logAudit(
      "CREATE",
      "TransactionHeader",
      header.id,
      `Built BoQ Quotation ${header.code} from ${builtLines.length} sourced line(s) on RFQ ${rfq.code} (+${markupPct}% markup)`,
      actor || role,
      tx
    );

    return fullHeader;
  });
}

// ============================================================================
// 2. QUOTE ACCEPTANCE -> ITEMIZED SALES ORDER (PRESERVING SKU & PREFERRED VENDOR)
// ============================================================================

export async function createSalesOrderFromQuote(transactionId: string, body: any, actor: any, role: string) {
  return withSerializableTransaction(async (tx) => {
    const quote = await tx.transactionHeader.findUnique({
      where: { id: transactionId },
      include: {
        client: true,
        lineItems: {
          orderBy: { itemNumber: "asc" },
          include: { material: true, preferredVendor: true },
        },
        financialSummary: true,
      },
    });
    if (!quote) throw httpError("Commercial quotation not found.", 404);
    if (!quote.lineItems || quote.lineItems.length === 0) {
      throw httpError("Cannot create Sales Order from a quotation with zero BoQ line items.", 400);
    }

    const allowedStatuses = ["Approved", "Sent", "Accepted", "Converted"];
    if (!allowedStatuses.includes(quote.status)) {
      throw httpError(
        `Quotation ${quote.code} must be Approved or Sent before converting to a Sales Order (current: ${quote.status}).`,
        400,
        "QUOTE_NOT_APPROVED"
      );
    }

    {
      const existingSo = await tx.salesOrder.findFirst({
        where: { transactionId: quote.id, status: { not: "CANCELLED" } },
      });
      if (existingSo) {
        throw httpError(
          `Sales Order ${existingSo.code} is already linked to quotation ${quote.code}.`,
          409,
          "DUPLICATE_SALES_ORDER"
        );
      }
    }

    let subtotal = 0;
    let vatTotal = 0;
    const pricing = await tx.clientPriceOverride.findMany({where:{clientId:quote.clientId,
      materialId:{in:quote.lineItems.map(li=>li.materialId).filter(Boolean)}}});
    const minimums = new Map<string,number>(pricing.map((p:any) =>
      [p.materialId, roundHalala(p.unitPrice*(1-p.discountPct/100))]));
    const preparedItems = quote.lineItems.map((li) => {
      if (!li.material) throw httpError("Select a valid product or service on every quotation line.", 400, "INVALID_MATERIAL");
      const qty = Number(li.quantity);
      if (!Number.isFinite(qty) || qty <= 0) throw httpError("Invalid line quantity", 400);
      const unitPrice = roundHalala(Number(li.sellingPricePerUnitExVat || 0));
      if (!Number.isFinite(unitPrice) || unitPrice < (li.material.floorPrice ?? 0)) throw httpError("Price below material floor", 400, "BELOW_FLOOR_PRICE");
      if (unitPrice < (minimums.get(li.material.id) ?? 0)) throw httpError("Price below client minimum", 400, "BELOW_PRICE_LIST");
      const estimatedUnitCost = roundHalala(Number(li.costPricePerUnitExVat || li.material?.unitCost || 0));
      const lineTotal = roundHalala(qty * unitPrice);
      const vatRate = roundHalala(Number(li.vatRatePercentage ?? 15) / 100);
      const taxCategoryCode = vatRate > 0 ? "S" : "Z";
      const vatAmount = roundHalala(lineTotal * vatRate);
      const grossAmount = roundHalala(lineTotal + vatAmount);

      subtotal = roundHalala(subtotal + lineTotal);
      vatTotal = roundHalala(vatTotal + vatAmount);

      return {
        materialId: li.materialId || null,
        sourceLineItemId: li.id,
        preferredVendorId: li.preferredVendorId || null,
        estimatedUnitCost,
        description: li.description,
        quantity: qty,
        unitPrice,
        discountPct: 0,
        discountAmount: 0,
        taxCategoryCode,
        vatRate,
        taxExemptionReasonCode: taxCategoryCode !== "S" ? "VATEX-SA-32" : null,
        taxExemptionReason: taxCategoryCode !== "S" ? "Zero-Rated / Exempt Supply" : null,
        lineTotal,
        vatAmount,
        grossAmount,
        costBasis: li.costBasis || null,
        unitCostSnapshot: li.unitCostSnapshot !== null && li.unitCostSnapshot !== undefined ? roundHalala(Number(li.unitCostSnapshot)) : null,
        costSnapshotAt: li.costSnapshotAt || (li.unitCostSnapshot !== null && li.unitCostSnapshot !== undefined ? new Date() : null),
        sourcingWarehouseId: li.sourcingWarehouseId || null,
      };
    });

    const grossTotal = roundHalala(subtotal + vatTotal);

    if (quote.client) {
      const creditCheck = await checkCustomerCreditLimit(tx, quote.client, grossTotal);
      if (!creditCheck.ok && body.overrideCreditLimit === true && hasPermission(role,"finance","approve") && String(body.overrideReason || "").trim()) {
        await logAudit("CREDIT_OVERRIDE","Client",quote.client.id,`Quote ${transactionId}: ${body.overrideReason}`,actor,tx);
      } else if (!creditCheck.ok) {
        throw httpError(
          `Customer credit limit exceeded. Limit: SAR ${creditCheck.creditLimit.toFixed(2)}, Projected: SAR ${creditCheck.projectedExposure.toFixed(2)}.`,
          409,
          "CREDIT_LIMIT_EXCEEDED"
        );
      }
    }

    const wh = body?.warehouseId
      ? await tx.warehouse.findUnique({ where: { id: String(body.warehouseId) } })
      : await ensureDefaultWarehouseTx(tx);
    if (!wh) throw httpError("Selected fulfillment warehouse not found.", 404);

    const code = await generateCode("SalesOrder", "sales", undefined, tx);
    const commRate = Math.max(0, Number(body?.commissionRate ?? 2.5));
    const commAmount = roundHalala(subtotal * (commRate / 100));

    const order = await tx.salesOrder.create({
      data: {
        code,
        clientId: quote.clientId,
        rfqId: quote.rfqId || null,
        transactionId: quote.id,
        proposalId: quote.proposalId || null,
        contractId: body?.contractId || null,
        clientPoNumber: body?.clientPoNumber ? String(body.clientPoNumber).trim() : null,
        warehouseId: wh.id,
        salespersonName: body?.salespersonName || actor?.name || actor?.email || role,
        commissionRate: commRate,
        commissionAmount: commAmount,
        expectedDeliveryDate: body?.expectedDeliveryDate ? new Date(body.expectedDeliveryDate) : null,
        status: "DRAFT",
        fulfillmentMode: "STOCK_ONLY",
        procurementStatus: "NONE",
        subtotal,
        discountTotal: 0,
        vatTotal,
        grossTotal,
        notes: body?.notes || `Converted from Commercial Quote ${quote.code}: ${quote.subject}`,
        items: { create: preparedItems },
      },
      include: {
        client: true,
        rfq: { select: { id: true, code: true, title: true, enquiryCategory: true } },
        transaction: { select: { id: true, code: true, subject: true, status: true } },
        warehouse: true,
        items: { include: { material: true, preferredVendor: { select: { id: true, code: true, name: true } } } },
      },
    });

    await tx.transactionHeader.update({
      where: { id: quote.id },
      data: { status: "Converted" },
    });

    if (quote.rfqId) {
      await tx.rfq.update({
        where: { id: quote.rfqId },
        data: { status: "Closed Won" },
      });
    }

    await logAudit(
      "CREATE",
      "SalesOrder",
      order.id,
      `Converted Commercial Quote ${quote.code} into Sales Order ${order.code} (${preparedItems.length} lines, Gross SAR ${grossTotal.toFixed(2)})${order.clientPoNumber ? ` | Client PO: ${order.clientPoNumber}` : ""}`,
      actor || role,
      tx
    );

    return order;
  });
}

// ============================================================================
// 3. BACK-TO-BACK PO GENERATION FROM SALES ORDER SHORTAGES
// ============================================================================

export async function generateBackToBackPosFromSalesOrder(
  salesOrderId: string,
  body: any,
  actor: any,
  role: string
) {
  const deliveryModeRaw = String(body?.deliveryMode || "BACK_TO_BACK_SALES").trim().toUpperCase();
  if (!["BACK_TO_BACK_SALES", "DROP_SHIP"].includes(deliveryModeRaw)) {
    throw httpError("deliveryMode must be 'BACK_TO_BACK_SALES' or 'DROP_SHIP'.", 400);
  }
  const deliveryMode = deliveryModeRaw as "BACK_TO_BACK_SALES" | "DROP_SHIP";
  const vendorOverrides: Record<string, string> =
    body?.vendorOverrides && typeof body.vendorOverrides === "object" ? body.vendorOverrides : {};
  const defaultVendorId = body?.defaultVendorId ? String(body.defaultVendorId).trim() : null;
  const defaultSupplierName = body?.defaultSupplierName ? String(body.defaultSupplierName).trim() : null;

  const txResult = await withSerializableTransaction(async (tx) => {
    await tx.salesOrder.updateMany({ where: { id: salesOrderId }, data: { id: salesOrderId } });
    const order = await tx.salesOrder.findUnique({
      where: { id: salesOrderId },
      include: {
        client: true,
        items: {
          include: {
            material: true,
            preferredVendor: true,
            poItems: { include: { po: true } },
          },
        },
      },
    });
    if (!order) throw httpError("Sales Order not found.", 404);
    if (!["CONFIRMED", "PARTIALLY_DELIVERED"].includes(order.status)) {
      throw httpError(
        `Sales Order ${order.code} must be CONFIRMED or PARTIALLY_DELIVERED before generating Back-to-Back POs (current: ${order.status}).`,
        400,
        "INVALID_SO_STATUS"
      );
    }

    type ShortageLine = {
      soItem: (typeof order.items)[number];
      shortageQty: number;
      unitCost: number;
      vendorId: string | null;
      supplierName: string;
    };

    const shortageLines: ShortageLine[] = [];
    let hasAnyReserved = false;

    for (const item of order.items) {
      if (item.reservedQuantity > 0) hasAnyReserved = true;
      if (item.material && item.material.itemType === "SERVICE" && !body?.includeServices) {
        continue;
      }

      const openPoQty = item.poItems
        .filter((pi) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status))
        .reduce((sum, pi) => sum + Math.max(0, Number(pi.quantity || 0) - Number(pi.receivedQuantity || 0)), 0);

      const netDeliveredQty = roundHalala(Math.max(0, Number(item.deliveredQuantity || 0) - Number(item.returnedQuantity || 0)));
      const shortageQty = roundHalala(
        Math.max(0, Number(item.quantity) - netDeliveredQty - Number(item.reservedQuantity) - openPoQty)
      );
      if (shortageQty <= 0.0001) continue;

      const chosenVendorId = vendorOverrides[item.id] || item.preferredVendorId || defaultVendorId || null;
      let resolvedVendor: { id: string; name: string } | null = null;
      if (chosenVendorId) {
        resolvedVendor = await tx.client.findUnique({
          where: { id: chosenVendorId },
          select: { id: true, name: true },
        });
      }
      const supplierName = resolvedVendor?.name || defaultSupplierName || "General Material Supplier";
      const unitCost = roundHalala(
        Number(item.estimatedUnitCost) > 0
          ? Number(item.estimatedUnitCost)
          : Number(item.material?.unitCost || 0)
      );

      shortageLines.push({
        soItem: item,
        shortageQty,
        unitCost,
        vendorId: resolvedVendor?.id || null,
        supplierName,
      });
    }

    if (shortageLines.length === 0) {
      throw httpError(
        "No uncovered stock shortages found on this Sales Order. All items are already reserved, covered by open POs, or delivered.",
        400,
        "NO_SHORTAGES"
      );
    }

    // Group shortages by supplier (vendorId or supplierName)
    const groups = new Map<string, { vendorId: string | null; supplierName: string; lines: ShortageLine[] }>();
    for (const line of shortageLines) {
      const key = line.vendorId ? `id:${line.vendorId}` : `name:${line.supplierName.toLowerCase()}`;
      if (!groups.has(key)) {
        groups.set(key, { vendorId: line.vendorId, supplierName: line.supplierName, lines: [] });
      }
      groups.get(key)!.lines.push(line);
    }

    const createdPos: any[] = [];
    for (const group of groups.values()) {
      const poCode = await generateCode("PO", "procurement", undefined, tx);
      const totalAmount = roundHalala(
        group.lines.reduce((sum, ln) => sum + ln.shortageQty * ln.unitCost, 0)
      );

      const po = await projectOperation(tx, "purchaseOrder", "create", {
        data: {
          code: poCode,
          salesOrderId: order.id,
          rfqId: order.rfqId || null,
          vendorId: group.vendorId,
          supplierName: group.supplierName,
          deliveryMode,
          totalAmount,
          status: "DRAFT",
        },
      });

      for (const ln of group.lines) {
        await tx.poItem.create({
          data: {
            poId: po.id,
            salesOrderItemId: ln.soItem.id,
            materialId: ln.soItem.materialId || null,
            description: ln.soItem.description,
            quantity: ln.shortageQty,
            unitPrice: ln.unitCost,
            receivedQuantity: 0,
          },
        });
      }

      const hydrated = await tx.purchaseOrder.findUnique({
        where: { id: po.id },
        include: {
          items: true,
          vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
        },
      });
      createdPos.push(hydrated);

      await logAudit(
        "CREATE",
        "PurchaseOrder",
        po.id,
        `Generated Back-to-Back Draft PO ${po.code} (${deliveryMode}) for Sales Order ${order.code} -> ${group.supplierName} (SAR ${totalAmount.toFixed(2)})`,
        actor || role,
        tx
      );
    }

    const nextFulfillmentMode =
      deliveryMode === "DROP_SHIP"
        ? "DROP_SHIP"
        : hasAnyReserved
          ? "MIXED"
          : "BACK_TO_BACK";

    await tx.salesOrder.update({
      where: { id: order.id },
      data: {
        fulfillmentMode: nextFulfillmentMode,
        procurementStatus: "PO_ISSUED",
      },
    });

    return {
      salesOrderId: order.id,
      salesOrderCode: order.code,
      clientName: order.client.name,
      deliveryMode,
      fulfillmentMode: nextFulfillmentMode,
      procurementStatus: "PO_ISSUED",
      createdPos,
    };
  });

  await sendNotification(
    "Procurement Manager",
    `Back-to-Back PO Draft Ready (${txResult.salesOrderCode})`,
    `${txResult.createdPos.length} Draft PO(s) generated for Sales Order ${txResult.salesOrderCode} (${txResult.clientName}) — awaiting Procurement approval.`
  );

  return {
    salesOrderId: txResult.salesOrderId,
    salesOrderCode: txResult.salesOrderCode,
    deliveryMode: txResult.deliveryMode,
    fulfillmentMode: txResult.fulfillmentMode,
    procurementStatus: txResult.procurementStatus,
    createdPos: txResult.createdPos,
  };
}

// ============================================================================
// 4. SHARED RECOMPUTATION OF SALES ORDER PROCUREMENT STATUS
// ============================================================================

export async function recomputeSalesOrderProcurementStatus(salesOrderId: string, tx: any) {
  const order = await tx.salesOrder.findUnique({
    where: { id: salesOrderId },
    include: {
      items: {
        include: {
          material: true,
          poItems: { include: { po: true } },
        },
      },
      purchaseOrders: true,
    },
  });
  if (!order) return null;

  const physicalItems = order.items.filter((it: any) => !it.material || it.material.itemType === "PRODUCT");
  if (physicalItems.length === 0) return order.procurementStatus;

  let allReadyOrDelivered = true;
  let anyOpenPo = false;
  let anyReceived = false;
  let anyUncoveredShortage = false;

  for (const item of physicalItems) {
    const netDeliveredQty = roundHalala(Math.max(0, Number(item.deliveredQuantity || 0) - Number(item.returnedQuantity || 0)));
    const coveredByStockOrDelivery = roundHalala(Number(item.reservedQuantity || 0) + netDeliveredQty);
    const openPoQty = item.poItems
      .filter((pi: any) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status))
      .reduce((sum: number, pi: any) => sum + Math.max(0, Number(pi.quantity || 0) - Number(pi.receivedQuantity || 0)), 0);
    if (openPoQty > 0.0001) anyOpenPo = true;
    if (Number(item.procuredQuantity || 0) > 0.0001) anyReceived = true;

    if (coveredByStockOrDelivery < Number(item.quantity) - 0.0001) {
      allReadyOrDelivered = false;
      if (coveredByStockOrDelivery + openPoQty < Number(item.quantity) - 0.0001) {
        anyUncoveredShortage = true;
      }
    }
  }

  let nextStatus = "NONE";
  if (allReadyOrDelivered) {
    nextStatus = order.purchaseOrders.length > 0 || anyReceived ? "READY_TO_DISPATCH" : "NONE";
  } else if (anyReceived) {
    nextStatus = "PARTIALLY_RECEIVED";
  } else if (anyOpenPo) {
    nextStatus = "PO_ISSUED";
  } else if (anyUncoveredShortage) {
    nextStatus = "SHORTAGE_DETECTED";
  }

  await tx.salesOrder.update({
    where: { id: salesOrderId },
    data: { procurementStatus: nextStatus },
  });
  return nextStatus;
}

// ============================================================================
// 5. FULL END-TO-END FULFILLMENT CHAIN & REALIZED DEAL MARGIN VIEW
// ============================================================================

export async function getSalesOrderFulfillmentChain(salesOrderId: string) {
  const order = await prisma.salesOrder.findUnique({
    where: { id: salesOrderId },
    include: {
      client: true,
      warehouse: true,
      rfq: {
        include: {
          vendorBids: {
            include: {
              vendor: { select: { id: true, code: true, name: true } },
              material: { select: { id: true, code: true, name: true, unit: true } },
            },
            orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }],
          },
        },
      },
      transaction: { include: { financialSummary: true } },
      proposal: true,
      contract: true,
      items: {
        include: {
          material: true,
          preferredVendor: { select: { id: true, code: true, name: true } },
          poItems: {
            include: {
              po: { select: { id: true, code: true, status: true, deliveryMode: true, supplierName: true } },
              grnItems: true,
            },
          },
        },
      },
      purchaseOrders: {
        include: {
          vendor: { select: { id: true, code: true, name: true } },
          items: { include: { material: { select: { id: true, weightKg: true } } } },
          charges: {
            include: { supplier: { select: { id: true, code: true, name: true } } },
            orderBy: { createdAt: "asc" },
          },
          grns: {
            include: {
              items: true,
              charges: true,
            },
            orderBy: { receivedDate: "desc" },
          },
          vendorBills: true,
          purchaseReturns: {
            include: { items: true, vendorCredit: true },
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      stockTransfers: {
        include: {
          material: { select: { id: true, code: true, name: true, unit: true } },
          fromWarehouse: { select: { id: true, code: true, name: true } },
          toWarehouse: { select: { id: true, code: true, name: true } },
          inTransitItems: true,
        },
        orderBy: { createdAt: "desc" },
      },
      deliveryNotes: {
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          items: true,
        },
        orderBy: { createdAt: "desc" },
      },
      salesReturns: {
        include: {
          creditNote: { select: { id: true, code: true, status: true, amount: true, vatAmount: true, grossAmount: true, isIssued: true } },
          items: true,
        },
        orderBy: { createdAt: "desc" },
      },
      invoices: {
        include: { payments: true },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!order) throw httpError("Sales Order not found.", 404);

  const materialIds = Array.from(
    new Set(order.items.map((it) => it.materialId).filter((id): id is string => Boolean(id)))
  );
  const allWarehouseStocks = materialIds.length > 0
    ? await prisma.warehouseStock.findMany({
        where: { materialId: { in: materialIds } },
        include: { warehouse: { select: { id: true, code: true, name: true, isActive: true } } },
      })
    : [];

  const lineFulfillment = order.items.map((item) => {
    const stocks = item.materialId
      ? allWarehouseStocks.filter((ws) => ws.materialId === item.materialId && ws.warehouse.isActive)
      : [];
    const assignedWhStock = stocks.find((s) => s.warehouseId === order.warehouseId);
    const assignedWhAvailable = assignedWhStock
      ? roundHalala(Math.max(0, assignedWhStock.quantity - assignedWhStock.reservedQuantity))
      : 0;

    const openPoQty = item.poItems
      .filter((pi) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status))
      .reduce((sum, pi) => sum + Math.max(0, Number(pi.quantity || 0) - Number(pi.receivedQuantity || 0)), 0);

    const inTransitQty = roundHalala(
      (order.stockTransfers || [])
        .filter((tr) => {
          if (!["DISPATCHED", "IN_TRANSIT_DISCREPANCY"].includes(tr.status)) return false;
          if (tr.salesOrderItemId) return tr.salesOrderItemId === item.id;
          return tr.materialId === item.materialId;
        })
        .reduce((sum, tr) => {
          const itemTransit = (tr.inTransitItems || []).reduce(
            (s, row) => s + Number(row.inTransitQuantity || 0),
            0
          );
          return sum + itemTransit;
        }, 0)
    );

    const netDeliveredQty = roundHalala(Math.max(0, Number(item.deliveredQuantity || 0) - Number(item.returnedQuantity || 0)));
    const uncoveredShortageQty = roundHalala(
      Math.max(0, item.quantity - netDeliveredQty - item.reservedQuantity - openPoQty)
    );

    const transferSuggestions = uncoveredShortageQty > 0 && order.warehouseId
      ? stocks
          .filter((s) => s.warehouseId !== order.warehouseId && s.quantity - s.reservedQuantity > 0)
          .map((s) => {
            const availableQty = roundHalala(s.quantity - s.reservedQuantity);
            return {
              fromWarehouseId: s.warehouseId,
              fromWarehouseCode: s.warehouse.code,
              fromWarehouseName: s.warehouse.name,
              toWarehouseId: order.warehouseId,
              availableQty,
              suggestedTransferQty: roundHalala(Math.min(availableQty, uncoveredShortageQty)),
            };
          })
      : [];

    const activePoItems = item.poItems.filter((pi) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status));
    const lineGrnItems = activePoItems.flatMap((pi) => pi.grnItems || []);
    const grnReceivedQty = lineGrnItems.reduce((s, gi) => s + Number(gi.receivedQuantity || 0), 0);
    const grnTotalLanded = lineGrnItems.reduce((s, gi) => s + Number(gi.totalLandedValue || 0), 0);
    const grnAllocatedCharges = roundHalala(
      lineGrnItems.reduce((s, gi) => s + Number(gi.allocatedCharges || 0), 0)
    );
    const lineLandedUnitCost =
      grnReceivedQty > 0
        ? roundHalala(grnTotalLanded / grnReceivedQty)
        : assignedWhStock?.avgUnitCost
          ? roundHalala(assignedWhStock.avgUnitCost)
          : roundHalala(item.estimatedUnitCost || item.material?.unitCost || 0);

    return {
      salesOrderItemId: item.id,
      materialId: item.materialId,
      materialCode: item.material?.code || null,
      description: item.description,
      orderedQty: item.quantity,
      reservedQty: item.reservedQuantity,
      inTransitQty,
      procuredQty: item.procuredQuantity,
      openPoQty: roundHalala(openPoQty),
      deliveredQty: item.deliveredQuantity,
      returnedQty: item.returnedQuantity || 0,
      netDeliveredQty,
      invoicedQty: item.invoicedQuantity,
      uncoveredShortageQty,
      assignedWhAvailable,
      estimatedUnitCost: item.estimatedUnitCost,
      landedUnitCost: lineLandedUnitCost,
      allocatedLandedCharges: grnAllocatedCharges,
      sellingUnitPrice: item.unitPrice,
      preferredVendor: item.preferredVendor,
      transferSuggestions,
    };
  });

  // Compute live Deal Economics & Realized Margin (including landed-cost charges and late COGS adjustments)
  const orderRevenueExVat = roundHalala(order.subtotal);
  const quotedRevenueExVat = roundHalala(order.transaction?.financialSummary?.totalRevenueExVat ?? order.subtotal);
  const activeInvoices = order.invoices.filter((inv) => inv.status !== "CANCELLED");
  const invoicedRevenueExVat = roundHalala(activeInvoices.reduce((s, inv) => s + Number(inv.amount || 0), 0));
  const invoicedGrossIncVat = roundHalala(activeInvoices.reduce((s, inv) => s + Number(inv.grossAmount || 0), 0));
  const collectedCash = roundHalala(
    activeInvoices.reduce(
      (s, inv) => s + inv.payments.reduce((ps, p) => ps + Number(p.amount || 0), 0),
      0
    )
  );

  const estimatedCostExVat = roundHalala(
    order.items.reduce(
      (s, it) => s + Number(it.quantity) * Number(it.estimatedUnitCost || it.material?.unitCost || 0),
      0
    )
  );
  const enrichedPurchaseOrders = order.purchaseOrders.map((po) => enrichPurchaseOrderWithLandedCosts(po));
  const activePos = enrichedPurchaseOrders.filter((po) => !["CANCELLED", "REJECTED"].includes(po.status));
  const committedPoGoodsExVat = roundHalala(activePos.reduce((s, po) => s + Number(po.totalAmount || 0), 0));
  const totalLandedChargesExVat = roundHalala(
    activePos.reduce((s, po) => s + Number(po.landedCostSummary?.totalAllocatedCharges || 0), 0)
  );
  const committedPoCostExVat = roundHalala(committedPoGoodsExVat + totalLandedChargesExVat);

  const lateCogsAdjustmentExVat = roundHalala(
    activePos.reduce(
      (sum, po) =>
        sum +
        (po.grns || []).reduce(
          (gSum, grn) =>
            gSum +
            (grn.charges || [])
              .filter((c) => c.status === "APPLIED")
              .reduce((cSum, c) => cSum + Number(c.expensedCogsAmount || 0), 0),
          0
        ),
      0
    )
  );

  const approvedVendorBills = activePos.flatMap((po) =>
    po.vendorBills.filter((vb) => ["APPROVED", "PAID"].includes(vb.status))
  );
  const vendorBilledExVat = roundHalala(
    approvedVendorBills.reduce((s, vb) => s + Number(vb.subtotal ?? vb.totalAmount ?? 0), 0)
  );
  const deliveryNotesCogsExVat = roundHalala(
    order.deliveryNotes
      .filter((dn) => ["DELIVERED", "INVOICED"].includes(dn.status))
      .reduce((s, dn) => s + Number(dn.totalCogs || 0), 0)
  );
  const actualCogsExVat = roundHalala(deliveryNotesCogsExVat + lateCogsAdjustmentExVat);

  const expectedGrossProfit = roundHalala(orderRevenueExVat - estimatedCostExVat);
  const expectedMarginPct =
    orderRevenueExVat > 0 ? roundHalala((expectedGrossProfit / orderRevenueExVat) * 100) : 0;

  const realizedRevenueBase = invoicedRevenueExVat > 0 ? invoicedRevenueExVat : orderRevenueExVat;
  const realizedCostBase =
    actualCogsExVat > 0
      ? actualCogsExVat
      : vendorBilledExVat > 0
        ? roundHalala(vendorBilledExVat + totalLandedChargesExVat)
        : committedPoCostExVat;
  const realizedGrossProfit = roundHalala(realizedRevenueBase - realizedCostBase);
  const realizedMarginPct =
    realizedRevenueBase > 0 ? roundHalala((realizedGrossProfit / realizedRevenueBase) * 100) : 0;

  // 8-stage stepper status
  const totalGrns = activePos.reduce((s, po) => s + po.grns.length, 0);
  const allPosDelivered = activePos.length > 0 && activePos.every((po) => ["DELIVERED", "FULLY_RECEIVED"].includes(po.status));
  const deliveredDns = order.deliveryNotes.filter((dn) => ["DELIVERED", "INVOICED"].includes(dn.status));
  const issuedInvoices = activeInvoices.filter((inv) => inv.isIssued);

  const stages = [
    { key: "ENQUIRY", label: "Material RFQ", status: order.rfq ? "DONE" : "SKIPPED", ref: order.rfq?.code || null },
    {
      key: "VENDOR_BIDS",
      label: "Supplier Bids",
      status: order.rfq?.vendorBids?.some((b) => b.isSelected) ? "DONE" : order.rfq?.vendorBids?.length ? "IN_PROGRESS" : "SKIPPED",
      ref: order.rfq?.vendorBids?.length ? `${order.rfq.vendorBids.length} bids` : null,
    },
    { key: "QUOTATION", label: "BoQ Quote", status: order.transaction ? "DONE" : "SKIPPED", ref: order.transaction?.code || null },
    {
      key: "SALES_ORDER",
      label: "Sales Order",
      status: order.status === "DRAFT" ? "IN_PROGRESS" : order.status === "CANCELLED" ? "CANCELLED" : "DONE",
      ref: order.code,
    },
    {
      key: "PROCUREMENT_PO",
      label: "Back-to-Back PO",
      status:
        activePos.length > 0
          ? "DONE"
          : lineFulfillment.some((l) => l.uncoveredShortageQty > 0)
            ? "PENDING"
            : "SKIPPED",
      ref: activePos.map((p) => p.code).join(", ") || null,
    },
    {
      key: "GOODS_RECEIPT",
      label: "GRN & WAC",
      status:
        activePos.length === 0
          ? "SKIPPED"
          : allPosDelivered
            ? "DONE"
            : totalGrns > 0
              ? "IN_PROGRESS"
              : "PENDING",
      ref: totalGrns > 0 ? `${totalGrns} GRN(s)` : null,
    },
    {
      key: "CLIENT_DELIVERY",
      label: "Client Delivery",
      status:
        order.status === "DELIVERED" || order.status === "INVOICED"
          ? "DONE"
          : deliveredDns.length > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: deliveredDns.map((d) => d.code).join(", ") || null,
    },
    {
      key: "BILLING_MARGIN",
      label: "ZATCA & Margin",
      status:
        issuedInvoices.length > 0
          ? "DONE"
          : activeInvoices.length > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: activeInvoices.map((i) => i.code).join(", ") || null,
    },
  ];

  return {
    salesOrder: {
      ...order,
      purchaseOrders: enrichedPurchaseOrders,
    },
    lineFulfillment,
    stages,
    economics: {
      quotedRevenueExVat,
      orderRevenueExVat,
      invoicedRevenueExVat,
      invoicedGrossIncVat,
      collectedCash,
      estimatedCostExVat,
      committedPoGoodsExVat,
      totalLandedChargesExVat,
      committedPoCostExVat,
      vendorBilledExVat,
      deliveryNotesCogsExVat,
      lateCogsAdjustmentExVat,
      actualCogsExVat,
      expectedGrossProfit,
      expectedMarginPct,
      realizedGrossProfit,
      realizedMarginPct,
    },
  };
}
