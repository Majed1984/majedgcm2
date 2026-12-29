import { hasPermission, roundHalala } from "../utils";
import { finiteNumber, projectFault } from "./project-controls";

export const DEFAULT_CLAIM_RETENTION_RATE = 10;

export interface ClaimRetentionPolicyResult {
  retentionRate: number;
  defaultRetentionRate: number;
  isOverride: boolean;
  overrideReason: string | null;
  overriddenById: string | null;
}

/**
 * Resolves the authoritative default retention rate for a project:
 * ProjectCloseoutChecklist.retentionPct when configured (0..100), otherwise 10%.
 */
export async function resolveProjectRetentionRate(tx: any, projectId: string): Promise<number> {
  const checklist = await tx.projectCloseoutChecklist.findUnique({
    where: { projectId },
    select: { retentionPct: true },
  });
  const pct = checklist?.retentionPct;
  return pct !== null && pct !== undefined && Number.isFinite(Number(pct)) && Number(pct) >= 0 && Number(pct) <= 100
    ? Number(pct)
    : DEFAULT_CLAIM_RETENTION_RATE;
}

/**
 * Single shared retention policy check for ALL project claim creation routes
 * (measurement queue, cumulative IPC, BOQ-generated IPC).
 * - Uses the project's default retention rate when omitted.
 * - Requires projects:approve OR finance:approve whenever retentionRate deviates from the project default.
 * - Validates optional retentionOverrideReason (trimmed string, max 500 chars; rejects blank string if supplied).
 */
export async function resolveClaimRetentionPolicy(
  tx: any,
  projectId: string,
  body: { retentionRate?: unknown; retentionOverrideReason?: unknown },
  actor: any
): Promise<ClaimRetentionPolicyResult> {
  const defaultRetentionRate = await resolveProjectRetentionRate(tx, projectId);
  const rawRate = body?.retentionRate;
  const hasExplicitRate = rawRate !== undefined && rawRate !== null && rawRate !== "";
  const retentionRate = hasExplicitRate
    ? finiteNumber(rawRate, "retentionRate", 100)
    : defaultRetentionRate;

  const isOverride = Math.abs(retentionRate - defaultRetentionRate) > 1e-6;

  let overrideReason: string | null = null;
  if (body?.retentionOverrideReason !== undefined && body?.retentionOverrideReason !== null) {
    if (typeof body.retentionOverrideReason !== "string") {
      throw projectFault("retentionOverrideReason must be a text string.", 400, "INVALID_RETENTION_OVERRIDE_REASON");
    }
    const trimmed = body.retentionOverrideReason.trim();
    if (trimmed.length > 500) {
      throw projectFault("retentionOverrideReason must be at most 500 characters.", 400, "INVALID_RETENTION_OVERRIDE_REASON");
    }
    if (isOverride && body.retentionOverrideReason.length > 0 && trimmed.length === 0) {
      throw projectFault("retentionOverrideReason cannot be blank whitespace.", 400, "INVALID_RETENTION_OVERRIDE_REASON");
    }
    overrideReason = trimmed || null;
  }

  if (isOverride) {
    const canOverride =
      hasPermission(actor?.role, "projects", "approve") ||
      hasPermission(actor?.role, "finance", "approve");
    if (!canOverride) {
      throw projectFault(
        "Retention rate deviations require project or finance approval authority.",
        403,
        "RETENTION_OVERRIDE_FORBIDDEN"
      );
    }
    return {
      retentionRate,
      defaultRetentionRate,
      isOverride: true,
      overrideReason,
      overriddenById: actor?.id ? String(actor.id) : null,
    };
  }

  return {
    retentionRate,
    defaultRetentionRate,
    isOverride: false,
    overrideReason: null,
    overriddenById: null,
  };
}

export interface RetentionTarget {
  contractId?: string | null;
  projectId?: string | null;
  excludeClaimId?: string | null;
  excludeLedgerId?: string | null;
}

export interface RetentionSummary {
  contractId: string | null;
  projectIds: string[];
  heldFromClaims: number;
  releasedFromClaims: number;
  heldFromLedger: number;
  releasedFromLedger: number;
  totalHeld: number;
  totalReleased: number;
  available: number;
}

/**
 * Shared single source of truth for available contract/project retention across BOTH:
 * 1. Project InvoiceRequest claims (retentionDeducted on APPROVED/INVOICED claims minus RETENTION_RELEASE claims)
 * 2. ContractBillingLedger rows (manual/legacy IPC_PROGRESS retentionHeld minus RETENTION_RELEASE amount)
 *
 * Auto-synced ContractBillingLedger rows whose `invoiceId` belongs to a FinanceInvoice linked to a counted
 * InvoiceRequest are deduplicated so invoiced claims are never counted twice.
 */
export async function getAvailableRetention(
  tx: any,
  target: string | RetentionTarget
): Promise<RetentionSummary> {
  let contractId: string | null = null;
  let projectId: string | null = null;
  let excludeClaimId: string | null = null;
  let excludeLedgerId: string | null = null;

  if (typeof target === "string") {
    const trimmed = target.trim();
    const contract = await tx.contract.findUnique({
      where: { id: trimmed },
      select: { id: true },
    });
    if (contract) {
      contractId = contract.id;
    } else {
      const proj = await tx.project.findUnique({
        where: { id: trimmed },
        select: { id: true, contractId: true },
      });
      if (proj) {
        projectId = proj.id;
        contractId = proj.contractId || null;
      }
    }
  } else {
    contractId = target.contractId ? String(target.contractId).trim() : null;
    projectId = target.projectId ? String(target.projectId).trim() : null;
    excludeClaimId = target.excludeClaimId ? String(target.excludeClaimId).trim() : null;
    excludeLedgerId = target.excludeLedgerId ? String(target.excludeLedgerId).trim() : null;

    if (projectId && !contractId) {
      const proj = await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, contractId: true },
      });
      if (proj?.contractId) {
        contractId = proj.contractId;
      }
    }
  }

  const projectIdSet = new Set<string>();
  if (projectId) {
    projectIdSet.add(projectId);
  }
  if (contractId) {
    const linkedProjects = await tx.project.findMany({
      where: { contractId },
      select: { id: true },
    });
    for (const p of linkedProjects) {
      projectIdSet.add(p.id);
    }
  }
  const projectIds = Array.from(projectIdSet);

  let heldFromClaims = 0;
  let releasedFromClaims = 0;
  const syncedInvoiceIds = new Set<string>();

  if (projectIds.length > 0) {
    const claims = await tx.invoiceRequest.findMany({
      where: {
        projectId: { in: projectIds },
        status: { not: "REJECTED" },
      },
      select: {
        id: true,
        requestType: true,
        status: true,
        retentionDeducted: true,
        amount: true,
        invoices: {
          where: { status: { not: "CANCELLED" } },
          select: { id: true },
        },
      },
    });

    for (const claim of claims) {
      for (const inv of claim.invoices || []) {
        if (inv?.id) {
          syncedInvoiceIds.add(inv.id);
        }
      }
      if (["APPROVED", "INVOICED"].includes(claim.status)) {
        heldFromClaims += Number(claim.retentionDeducted || 0);
      }
      if (claim.requestType === "RETENTION_RELEASE" && claim.id !== excludeClaimId) {
        releasedFromClaims += Number(claim.amount || 0);
      }
    }
  }

  let heldFromLedger = 0;
  let releasedFromLedger = 0;

  if (contractId) {
    const ledgerRows = await tx.contractBillingLedger.findMany({
      where: {
        contractId,
        status: { in: ["POSTED", "RELEASED"] },
      },
      select: {
        id: true,
        entryType: true,
        invoiceId: true,
        retentionHeld: true,
        amount: true,
      },
    });

    for (const row of ledgerRows) {
      if (excludeLedgerId && row.id === excludeLedgerId) continue;
      // Skip rows auto-synced from an already-counted InvoiceRequest invoice
      if (row.invoiceId && syncedInvoiceIds.has(row.invoiceId)) continue;
      if (row.entryType === "IPC_PROGRESS") {
        heldFromLedger += Number(row.retentionHeld || 0);
      } else if (row.entryType === "RETENTION_RELEASE") {
        releasedFromLedger += Number(row.amount || 0);
      }
    }
  }

  const totalHeld = roundHalala(heldFromClaims + heldFromLedger);
  const totalReleased = roundHalala(releasedFromClaims + releasedFromLedger);
  const available = roundHalala(Math.max(0, totalHeld - totalReleased));

  return {
    contractId,
    projectIds,
    heldFromClaims: roundHalala(heldFromClaims),
    releasedFromClaims: roundHalala(releasedFromClaims),
    heldFromLedger: roundHalala(heldFromLedger),
    releasedFromLedger: roundHalala(releasedFromLedger),
    totalHeld,
    totalReleased,
    available,
  };
}

/**
 * Verifies that final acceptance (FAC) is APPROVED on the project closeout checklist.
 * Used as a mandatory gate before releasing retention.
 */
export async function assertFinalAcceptanceApproved(
  tx: any,
  projectId: string
): Promise<void> {
  const checklist = await tx.projectCloseoutChecklist.findUnique({
    where: { projectId },
    select: {
      finalAcceptanceStatus: true,
      contractVerified: true,
      punchListClosed: true,
      asBuiltDocsApproved: true,
    },
  });
  if (!checklist || checklist.finalAcceptanceStatus !== "APPROVED") {
    throw Object.assign(
      new Error("Retention release requires Final Acceptance (FAC) approval on the project closeout checklist."),
      { httpStatus: 409, code: "FINAL_ACCEPTANCE_REQUIRED" }
    );
  }
}
