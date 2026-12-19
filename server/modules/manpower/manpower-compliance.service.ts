const CLEARED_CHECKPOINT_VALUES = new Set([
  "CLEARED",
  "COMPLETED",
  "PASSED",
  "APPROVED",
  "ISSUED",
  "ARRIVED",
  "WAIVED",
  "CHECKED_IN",
  "ALLOCATED",
]);

export function isCheckpointCleared(status: string | null | undefined): boolean {
  if (!status) return false;
  return CLEARED_CHECKPOINT_VALUES.has(String(status).trim().toUpperCase());
}

/**
 * Normalizes legacy UI/API mobilization checkpoint values into canonical CLEARED/PENDING/IN_PROGRESS/FAILED/WAIVED
 * while remaining backward compatible when reading legacy records.
 */
export function normalizeCheckpointStatus(raw: string | null | undefined, fallback = "PENDING"): string {
  if (!raw) return fallback;
  const v = String(raw).trim().toUpperCase();
  if (["CLEARED", "COMPLETED", "PASSED", "APPROVED", "ISSUED", "ARRIVED", "CHECKED_IN"].includes(v)) {
    return "CLEARED";
  }
  if (["WAIVED", "NOT_REQUIRED"].includes(v)) return "WAIVED";
  if (["FAILED", "REJECTED", "EXPIRED"].includes(v)) return "FAILED";
  if (["IN_PROGRESS", "SCHEDULED", "ALLOCATED", "ASSIGNED", "IN_TRANSIT", "REQUESTED", "SUBMITTED"].includes(v)) {
    return "IN_PROGRESS";
  }
  return "PENDING";
}

export function computeMobilizationReadiness(rec: {
  transport_status?: string | null;
  accommodation_status?: string | null;
  site_access_status?: string | null;
  gate_pass_status?: string | null;
  safety_induction_status?: string | null;
  medical_clearance_status?: string | null;
  ppe_issue_status?: string | null;
}): { clearedCount: number; totalCount: number; readinessPct: number; allCleared: boolean } {
  const fields = [
    rec.transport_status,
    rec.accommodation_status,
    rec.site_access_status,
    rec.gate_pass_status,
    rec.safety_induction_status,
    rec.medical_clearance_status,
    rec.ppe_issue_status,
  ];
  const clearedCount = fields.filter((f) => isCheckpointCleared(f)).length;
  const totalCount = fields.length;
  const readinessPct = Math.round((clearedCount / totalCount) * 100);
  return { clearedCount, totalCount, readinessPct, allCleared: clearedCount === totalCount };
}

export interface ComplianceGateResult {
  status: "PASSED" | "BLOCKED";
  blockingReasons: string[];
  warnings: string[];
  checkedAt: string;
}

/**
 * Wave M5: Hard KSA Compliance Gate for Manpower Mobilization & Crew Activation.
 * Blocks deployment if:
 *  - Non-Saudi worker has an expired Iqama (Worker.iqama_expiry < now or EXPIRED/REVOKED IQAMA cert).
 *  - AJEER_SECONDMENT worker has an EXPIRED/REVOKED AJEER cert.
 *  - Any mandatory site certification present on the worker (MEDICAL, SAFETY_H2S, GATE_PASS) is EXPIRED or REVOKED.
 *  - Worker HR status is TERMINATED / SUSPENDED / ABSCONDED.
 */
export async function evaluateWorkerComplianceGate(
  db: any,
  workerId: string,
  referenceDate: Date = new Date(),
  options?: { requireExpiryDates?: boolean; operator?:boolean; loadedWorker?:any }
): Promise<ComplianceGateResult> {
  const worker = options?.loadedWorker ?? await db.worker.findUnique({
    where: { id: workerId },
    include: { certifications: true },
  });
  if (!worker) {
    return {
      status: "BLOCKED",
      blockingReasons: ["Worker record not found."],
      warnings: [],
      checkedAt: referenceDate.toISOString(),
    };
  }

  const blockingReasons: string[] = [];
  const warnings: string[] = [];
  const nowMs = referenceDate.getTime();
  const soonMs = nowMs + 30 * 24 * 60 * 60 * 1000;
  const requireExpiryDates = options?.requireExpiryDates === true;

  if (["TERMINATED", "SUSPENDED", "ABSCONDED", "INACTIVE", "BLACKLISTED"].includes(String(worker.status || "").toUpperCase())) {
    blockingReasons.push(`Worker HR status is '${worker.status}' and ineligible for site deployment.`);
  }

  // 1. Iqama check (5a: fail closed when empty for dispatchable non-Saudi workers, evaluated against assignment end date)
  if (!worker.isSaudiNational) {
    if (!worker.iqama_expiry) {
      if (requireExpiryDates) {
        blockingReasons.push("Iqama expiry date is missing (fail-closed for dispatchable non-Saudi workers).");
      }
    } else {
      const exp = new Date(worker.iqama_expiry).getTime();
      if (!Number.isFinite(exp)) blockingReasons.push("Invalid Iqama expiry date.");
      else if (exp < nowMs) {
        blockingReasons.push(`Iqama expired on ${new Date(worker.iqama_expiry).toISOString().slice(0, 10)}.`);
      } else if (exp <= soonMs) {
        warnings.push(`Iqama expiring within 30 days (${new Date(worker.iqama_expiry).toISOString().slice(0, 10)}).`);
      }
    }
  }

  // 2. Certification checks (IQAMA, AJEER, MEDICAL, SAFETY_H2S, GATE_PASS, TRADE_TUV, DRIVING_LICENSE)
  const certs = Array.isArray(worker.certifications) ? worker.certifications : [];
  const criticalTypes = new Set(["IQAMA", "AJEER", "MEDICAL", "SAFETY_H2S", "GATE_PASS"]);

  if(options?.operator) { criticalTypes.add("TRADE_TUV"); criticalTypes.add("DRIVING_LICENSE"); }
  for (const cert of certs) {
    const cType = String(cert.certType || "").toUpperCase();
    const cStatus = String(cert.status || "").toUpperCase();
    const expMs = cert.expiryDate ? new Date(cert.expiryDate).getTime() : null;
    const isExpired = cStatus === "EXPIRED" || (expMs !== null && expMs < nowMs);
    const isRevoked = cStatus === "REVOKED";

    if (isRevoked && criticalTypes.has(cType)) {
      blockingReasons.push(`${cType} certification (${cert.certNumber || cert.id}) is REVOKED.`);
    } else if (requireExpiryDates && criticalTypes.has(cType) && (expMs===null || !Number.isFinite(expMs))) {
      blockingReasons.push(cType+" certification expiry date missing or invalid.");
    } else if (isExpired && criticalTypes.has(cType)) {
      blockingReasons.push(
        `${cType} certification (${cert.certNumber || "N/A"}) expired on ${cert.expiryDate ? new Date(cert.expiryDate).toISOString().slice(0, 10) : "unknown date"}.`
      );
    } else if (expMs !== null && expMs <= soonMs) {
      warnings.push(`${cType} certification expires on ${new Date(cert.expiryDate).toISOString().slice(0, 10)}.`);
    }
  }

  // 3. AJEER sponsorship requirement
  if (String(worker.sponsorshipType || "").toUpperCase() === "AJEER_SECONDMENT") {
    const hasValidAjeer =
      Boolean(worker.ajeerPermitNumber) ||
      certs.some(
        (c: any) =>
          String(c.certType || "").toUpperCase() === "AJEER" &&
          String(c.status || "").toUpperCase() !== "REVOKED" &&
          (!c.expiryDate || new Date(c.expiryDate).getTime() >= nowMs)
      );
    if (!hasValidAjeer) {
      blockingReasons.push("AJEER_SECONDMENT worker requires an active Ajeer permit or valid AJEER certification.");
    }
  }

  return {
    status: blockingReasons.length > 0 ? "BLOCKED" : "PASSED",
    blockingReasons,
    warnings,
    checkedAt: referenceDate.toISOString(),
  };
}

/**
 * Bidirectional sync from WorkerCertification (certType = IQAMA) back to Worker.iqama_number / iqama_expiry
 * on POST, PUT, and DELETE so Worker master never drifts out of sync with certifications.
 */
export async function syncWorkerIqamaFromCerts(db: any, workerId: string): Promise<void> {
  const latestIqama = await db.workerCertification.findFirst({
    where: { workerId, certType: "IQAMA", status: { not: "REVOKED" } },
    orderBy: [{ expiryDate: "desc" }, { updatedAt: "desc" }],
  });
  if (latestIqama) {
    await db.worker.update({
      where: { id: workerId },
      data: {
        ...(latestIqama.certNumber ? { iqama_number: latestIqama.certNumber } : {}),
        ...(latestIqama.expiryDate ? { iqama_expiry: latestIqama.expiryDate } : {}),
      },
    });
  }
}
