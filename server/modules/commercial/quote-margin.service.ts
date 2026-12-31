import crypto from "node:crypto";
import {
  prisma,
  roundHalala,
  getSystemSettings,
  logAudit,
  isSameActor,
} from "../../utils";

export interface QuoteLineMarginResult {
  lineItemId: string;
  itemNumber: number;
  materialId: string | null;
  materialCode: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  costBasis: string | null;
  costEstimated: boolean;
  marginPct: number;
  requiredMinMarginPct: number;
  minMarginSource: "MATERIAL" | "SYSTEM_SETTING";
  belowMinimum: boolean;
}

export interface QuoteMarginEvaluation {
  transactionId: string;
  overallMarginPct: number;
  requiredMinMarginPct: number;
  overallBelowMinimum: boolean;
  totalRevenueExVat: number;
  totalCostExVat: number;
  lines: QuoteLineMarginResult[];
  failingLines: QuoteLineMarginResult[];
  requiresMarginApproval: boolean;
  hasValidApproval: boolean;
  activeApproval: any | null;
  snapshotFingerprint: string;
}

function httpError(message: string, httpStatus: number, code?: string, extra?: Record<string, any>) {
  const err: any = new Error(message);
  err.httpStatus = httpStatus;
  if (code) err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

export function isQuoteCreatorStrict(
  createdBy: string | null | undefined,
  actor: { id?: string; email?: string; name?: string; role?: string } | null | undefined,
  role?: string
): boolean {
  const creator = String(createdBy || "").trim().toLowerCase();
  if (!creator) return false;
  const candidates = [actor?.id, actor?.email, actor?.name]
    .filter((v): v is string => Boolean(v && String(v).trim()))
    .map((v) => String(v).trim().toLowerCase());
  if (candidates.includes(creator)) return true;
  // Also delegate to isSameActor for any composite "Name <email>" formats (no role/Admin bypass).
  if (actor && isSameActor(createdBy, actor, role)) return true;
  return false;
}

/**
 * Evaluates per-line and overall gross margin for a commercial quotation (TransactionHeader).
 *
 * Per-line formula:
 *   marginPct = (unitPrice - unitCost) / unitPrice * 100
 * Uses the line's stored `unitCostSnapshot` (Group 1) when present; otherwise falls back to
 * current warehouse WAC (or material list unitCost / line costPricePerUnitExVat) and marks
 * `costEstimated = true`.
 *
 * Effective line minimum = Material.minMarginPct ?? SystemSettings.tradingMinMarginPct (default 5%).
 * Overall minimum = SystemSettings.tradingMinMarginPct.
 */
export async function evaluateQuoteMargin(
  transactionId: string,
  db: any = prisma
): Promise<QuoteMarginEvaluation> {
  const txHeader = await db.transactionHeader.findUnique({
    where: { id: transactionId },
    include: {
      lineItems: {
        orderBy: { itemNumber: "asc" },
        include: {
          material: {
            select: {
              id: true,
              code: true,
              name: true,
              unitCost: true,
              floorPrice: true,
              minMarginPct: true,
            },
          },
        },
      },
      marginApprovals: {
        where: { status: "ACTIVE" },
        orderBy: { approvedAt: "desc" },
      },
    },
  });

  if (!txHeader) {
    throw httpError("Quotation not found", 404);
  }

  const settings = await getSystemSettings(db);
  const rawDefaultMin = Number(settings?.tradingMinMarginPct);
  const defaultMinMarginPct = Number.isFinite(rawDefaultMin) ? rawDefaultMin : 5;

  const lineItems: any[] = Array.isArray(txHeader.lineItems) ? txHeader.lineItems : [];

  // Pre-fetch current WAC for lines without a stored cost snapshot
  const missingSnapshotMaterialIds = Array.from(
    new Set(
      lineItems
        .filter((li) => (li.unitCostSnapshot === null || li.unitCostSnapshot === undefined) && li.materialId)
        .map((li) => String(li.materialId))
    )
  );

  const wacByWhMat = new Map<string, number>();
  const weightedWacByMat = new Map<string, number>();
  let defaultWarehouseId: string | null = null;

  if (missingSnapshotMaterialIds.length > 0) {
    const [defaultWh, stocks] = await Promise.all([
      db.warehouse.findFirst({ where: { isDefault: true }, select: { id: true } }),
      db.warehouseStock.findMany({
        where: { materialId: { in: missingSnapshotMaterialIds } },
        select: { warehouseId: true, materialId: true, quantity: true, avgUnitCost: true },
      }),
    ]);
    defaultWarehouseId = defaultWh?.id || null;

    const accumByMat = new Map<string, { qty: number; value: number; fallbackCost: number }>();
    for (const s of stocks) {
      const avg = Number(s.avgUnitCost) || 0;
      const qty = Number(s.quantity) || 0;
      if (avg > 0) {
        wacByWhMat.set(`${s.warehouseId}:${s.materialId}`, avg);
      }
      const prev = accumByMat.get(s.materialId) || { qty: 0, value: 0, fallbackCost: 0 };
      if (qty > 0 && avg > 0) {
        prev.qty += qty;
        prev.value += qty * avg;
      }
      if (avg > 0 && prev.fallbackCost === 0) {
        prev.fallbackCost = avg;
      }
      accumByMat.set(s.materialId, prev);
    }
    for (const [matId, acc] of accumByMat.entries()) {
      if (acc.qty > 0) {
        weightedWacByMat.set(matId, roundHalala(acc.value / acc.qty));
      } else if (acc.fallbackCost > 0) {
        weightedWacByMat.set(matId, roundHalala(acc.fallbackCost));
      }
    }
  }

  let totalRevenueExVat = 0;
  let totalCostExVat = 0;
  const lines: QuoteLineMarginResult[] = [];
  const fingerprintParts: string[] = [`overallMin:${defaultMinMarginPct}`];

  for (const li of lineItems) {
    const qty = Math.max(0, Number(li.quantity) || 0);
    const unitPrice = roundHalala(Number(li.sellingPricePerUnitExVat) || 0);

    let unitCost: number;
    let costEstimated = false;

    if (li.unitCostSnapshot !== null && li.unitCostSnapshot !== undefined && Number.isFinite(Number(li.unitCostSnapshot))) {
      unitCost = roundHalala(Number(li.unitCostSnapshot));
      costEstimated = false;
    } else {
      costEstimated = true;
      let resolvedWac = 0;
      if (li.materialId) {
        if (li.sourcingWarehouseId) {
          resolvedWac = wacByWhMat.get(`${li.sourcingWarehouseId}:${li.materialId}`) || 0;
        }
        if (resolvedWac <= 0 && defaultWarehouseId) {
          resolvedWac = wacByWhMat.get(`${defaultWarehouseId}:${li.materialId}`) || 0;
        }
        if (resolvedWac <= 0) {
          resolvedWac = weightedWacByMat.get(li.materialId) || 0;
        }
        if (resolvedWac <= 0 && li.material?.unitCost != null && Number(li.material.unitCost) > 0) {
          resolvedWac = Number(li.material.unitCost);
        }
      }
      if (resolvedWac <= 0) {
        resolvedWac = Number(li.costPricePerUnitExVat) || 0;
      }
      unitCost = roundHalala(resolvedWac);
    }

    const lineRevenue = roundHalala(qty * unitPrice);
    const lineCost = roundHalala(qty * unitCost);
    totalRevenueExVat = roundHalala(totalRevenueExVat + lineRevenue);
    totalCostExVat = roundHalala(totalCostExVat + lineCost);

    const marginPct =
      unitPrice > 0
        ? roundHalala(((unitPrice - unitCost) / unitPrice) * 100)
        : unitCost > 0
        ? -100
        : 0;

    const hasMaterialOverride =
      li.material?.minMarginPct !== null &&
      li.material?.minMarginPct !== undefined &&
      Number.isFinite(Number(li.material.minMarginPct));
    const requiredMinMarginPct = hasMaterialOverride
      ? Number(li.material.minMarginPct)
      : defaultMinMarginPct;
    const minMarginSource: "MATERIAL" | "SYSTEM_SETTING" = hasMaterialOverride
      ? "MATERIAL"
      : "SYSTEM_SETTING";

    const belowMinimum = marginPct + 0.0001 < requiredMinMarginPct;

    lines.push({
      lineItemId: li.id,
      itemNumber: li.itemNumber,
      materialId: li.materialId || null,
      materialCode: li.material?.code || null,
      description: li.description,
      quantity: qty,
      unitPrice,
      unitCost,
      costBasis: li.costBasis || null,
      costEstimated,
      marginPct,
      requiredMinMarginPct,
      minMarginSource,
      belowMinimum,
    });

    const snapIso = li.costSnapshotAt ? new Date(li.costSnapshotAt).toISOString() : "ESTIMATED";
    fingerprintParts.push(
      [
        li.id,
        li.itemNumber,
        li.materialId || "",
        qty,
        unitPrice.toFixed(2),
        unitCost.toFixed(2),
        snapIso,
        requiredMinMarginPct.toFixed(2),
      ].join("|")
    );
  }

  const overallMarginPct =
    totalRevenueExVat > 0
      ? roundHalala(((totalRevenueExVat - totalCostExVat) / totalRevenueExVat) * 100)
      : totalCostExVat > 0
      ? -100
      : 0;

  const overallBelowMinimum = overallMarginPct + 0.0001 < defaultMinMarginPct;
  const failingLines = lines.filter((l) => l.belowMinimum);
  const requiresMarginApproval = failingLines.length > 0 || overallBelowMinimum;

  const snapshotFingerprint = crypto
    .createHash("sha256")
    .update(fingerprintParts.join("\n"))
    .digest("hex");

  const activeApprovals: any[] = Array.isArray(txHeader.marginApprovals)
    ? txHeader.marginApprovals
    : [];
  const matchingApproval =
    activeApprovals.find((a) => a.status === "ACTIVE" && a.snapshotFingerprint === snapshotFingerprint) ||
    null;

  return {
    transactionId,
    overallMarginPct,
    requiredMinMarginPct: defaultMinMarginPct,
    overallBelowMinimum,
    totalRevenueExVat,
    totalCostExVat,
    lines,
    failingLines,
    requiresMarginApproval,
    hasValidApproval: Boolean(matchingApproval),
    activeApproval: matchingApproval,
    snapshotFingerprint,
  };
}

/**
 * Approves a below-margin quotation inside an active serializable/idempotent transaction.
 * Enforces strict Maker-Checker SoD (creator cannot approve, even as Admin), stores the
 * `QuoteMarginApproval` record, writes an audit entry, and advances the quote to
 * `Pending Approval` so it proceeds through normal commercial approval/send flow.
 */
export async function approveQuoteMarginTx(
  tx: any,
  params: {
    transactionId: string;
    reason: string;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { transactionId, reason, actor, role } = params;
  const trimmedReason = String(reason || "").trim();
  if (trimmedReason.length < 10 || trimmedReason.length > 500) {
    throw httpError("Approval reason must be between 10 and 500 characters.", 400, "INVALID_REASON");
  }

  // Acquire write lock on header
  await tx.transactionHeader.updateMany({
    where: { id: transactionId },
    data: { id: transactionId },
  });

  const txHeader = await tx.transactionHeader.findUnique({
    where: { id: transactionId },
    include: {
      lineItems: true,
      versions: { orderBy: { revisionNumber: "desc" } },
    },
  });

  if (!txHeader) {
    throw httpError("Quotation not found", 404);
  }

  if (txHeader.status !== "NEEDS_MARGIN_APPROVAL") {
    throw httpError(
      `Quotation ${txHeader.code} is in '${txHeader.status}' status and does not currently await margin approval.`,
      409,
      "INVALID_STATUS"
    );
  }

  if (!txHeader.lineItems || txHeader.lineItems.length === 0) {
    throw httpError("Cannot approve margin on a quotation with zero line items.", 400);
  }

  // Strict Separation of Duties: quote creator cannot approve margin override (NO Admin bypass)
  if (isQuoteCreatorStrict(txHeader.createdBy, actor, role)) {
    throw httpError(
      "Separation of Duties violation: The quote creator cannot approve a margin override on their own quotation.",
      403,
      "SOD_VIOLATION"
    );
  }

  const evaluation = await evaluateQuoteMargin(transactionId, tx);

  // Void any superseded active margin approvals before recording the new one
  await tx.quoteMarginApproval.updateMany({
    where: { transactionId, status: "ACTIVE" },
    data: {
      status: "VOIDED",
      voidedAt: new Date(),
      voidReason: "Superseded by newer margin approval",
    },
  });

  const approverEmail = actor?.email || actor?.name || role || "SYSTEM";
  const approval = await tx.quoteMarginApproval.create({
    data: {
      transactionId,
      approverId: actor?.id || null,
      approverEmail,
      approverName: actor?.name || null,
      reason: trimmedReason,
      overallMarginPct: evaluation.overallMarginPct,
      requiredMinMarginPct: evaluation.requiredMinMarginPct,
      lineMarginsJson: JSON.stringify(evaluation.lines),
      snapshotFingerprint: evaluation.snapshotFingerprint,
      status: "ACTIVE",
      approvedAt: new Date(),
    },
  });

  // Transition quote into Pending Approval so it continues through the normal approval/send flow
  const latestVer = txHeader.versions?.[0];
  if (latestVer) {
    await tx.transactionVersion.update({
      where: { id: latestVer.id },
      data: { status: "Pending Approval", isLocked: true },
    });
  } else {
    await tx.transactionVersion.create({
      data: {
        transactionId,
        versionCode: `${txHeader.code}-REV${txHeader.revisionCount}`,
        revisionNumber: txHeader.revisionCount,
        status: "Pending Approval",
        isLocked: true,
        createdBy: approverEmail,
      },
    });
  }

  await tx.transactionHeader.update({
    where: { id: transactionId },
    data: { status: "Pending Approval" },
  });

  await logAudit(
    "APPROVE_MARGIN",
    "QuoteMarginApproval",
    approval.id,
    `Margin override approved for quotation ${txHeader.code} by ${approverEmail} (overall ${evaluation.overallMarginPct}% vs min ${evaluation.requiredMinMarginPct}%, ${evaluation.failingLines.length} below-min line(s)). Reason: ${trimmedReason}`,
    actor || role,
    tx
  );

  return {
    approval,
    evaluation: {
      ...evaluation,
      hasValidApproval: true,
      activeApproval: approval,
    },
    quoteCode: txHeader.code,
    quoteSubject: txHeader.subject,
  };
}

/**
 * Voids any active QuoteMarginApproval rows when a quote's cost snapshot or BoQ lines change.
 * If an approval was voided (or the quote was already pending approval) and the refreshed
 * margins are below minimum, transitions the quote back to `NEEDS_MARGIN_APPROVAL`.
 */
export async function voidActiveMarginApprovalsTx(
  tx: any,
  transactionId: string,
  voidReason: string,
  actor: any
): Promise<{ voidedCount: number; statusChangedToNeedsMargin: boolean; evaluation: QuoteMarginEvaluation | null }> {
  const activeApprovals = await tx.quoteMarginApproval.findMany({
    where: { transactionId, status: "ACTIVE" },
  });

  if (activeApprovals.length === 0) {
    return { voidedCount: 0, statusChangedToNeedsMargin: false, evaluation: null };
  }

  const now = new Date();
  await tx.quoteMarginApproval.updateMany({
    where: { transactionId, status: "ACTIVE" },
    data: {
      status: "VOIDED",
      voidedAt: now,
      voidReason,
    },
  });

  const txHeader = await tx.transactionHeader.findUnique({
    where: { id: transactionId },
    include: { versions: { orderBy: { revisionNumber: "desc" } } },
  });

  for (const appr of activeApprovals) {
    await logAudit(
      "VOID_MARGIN_APPROVAL",
      "QuoteMarginApproval",
      appr.id,
      `Voided margin approval on quotation ${txHeader?.code || transactionId}: ${voidReason}`,
      actor,
      tx
    );
  }

  const evaluation = await evaluateQuoteMargin(transactionId, tx);
  let statusChangedToNeedsMargin = false;

  if (
    txHeader &&
    evaluation.requiresMarginApproval &&
    !["Approved", "Converted", "Expired"].includes(txHeader.status)
  ) {
    await tx.transactionHeader.update({
      where: { id: transactionId },
      data: { status: "NEEDS_MARGIN_APPROVAL" },
    });
    const latestVer = txHeader.versions?.[0];
    if (latestVer) {
      await tx.transactionVersion.update({
        where: { id: latestVer.id },
        data: { status: "NEEDS_MARGIN_APPROVAL", isLocked: false },
      });
    }
    statusChangedToNeedsMargin = true;
  }

  return {
    voidedCount: activeApprovals.length,
    statusChangedToNeedsMargin,
    evaluation,
  };
}
