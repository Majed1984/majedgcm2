/**
 * Fleet Compliance, Categorization & Operator Eligibility Service (Wave F3)
 *
 * Centralizes KSA industrial compliance rules (Istimara, Fahas MVPI, TUV/Aramco Lifting Cert,
 * Fleet Insurance) and certified operator dispatch gating against Manpower Worker & WorkerCertification.
 */

export function normalizeEquipmentCategory(rawType: string | null | undefined): string {
  const t = String(rawType || "").toLowerCase();
  if (
    t.includes("crane") ||
    t.includes("lift") ||
    t.includes("boom") ||
    t.includes("forklift") ||
    t.includes("hoist") ||
    t.includes("telehandler") ||
    t.includes("scissor") ||
    t.includes("lifting")
  ) {
    return "Lifting & Cranes";
  }
  if (
    t.includes("excavator") ||
    t.includes("loader") ||
    t.includes("dozer") ||
    t.includes("grader") ||
    t.includes("roller") ||
    t.includes("compactor") ||
    t.includes("backhoe") ||
    t.includes("earthmoving") ||
    t.includes("bobcat") ||
    t.includes("skid")
  ) {
    return "Earthmoving";
  }
  if (
    t.includes("truck") ||
    t.includes("tanker") ||
    t.includes("tipper") ||
    t.includes("trailer") ||
    t.includes("flatbed") ||
    t.includes("lowbed") ||
    t.includes("bus") ||
    t.includes("pickup") ||
    t.includes("van") ||
    t.includes("transport")
  ) {
    return "Transport & Haulage";
  }
  if (
    t.includes("generator") ||
    t.includes("compressor") ||
    t.includes("welding") ||
    t.includes("tower light") ||
    t.includes("light tower") ||
    t.includes("pump") ||
    t.includes("power")
  ) {
    return "Power & Air";
  }
  return "Site Support";
}

export function parseOptionalComplianceDate(val: unknown): Date | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === "") return null;
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

export interface FleetComplianceAlert {
  equipmentId: string;
  equipmentCode: string;
  equipmentName: string;
  plateNumber: string | null;
  docType: string;
  docLabel: string;
  expiryDate: string;
  daysRemaining: number;
  severity: "EXPIRED" | "EXPIRING_SOON" | "VALID";
}

export function buildFleetComplianceAlerts(equipmentList: any[], now: Date) {
  const docDefs: Array<{ field: string; label: string }> = [
    { field: "istimaraExpiry", label: "Istimara (Vehicle Registration)" },
    { field: "fahasExpiry", label: "Fahas (MVPI Inspection)" },
    { field: "tuvCertExpiry", label: "TUV / Aramco Lifting Cert" },
    { field: "insuranceExpiry", label: "Fleet Insurance Policy" },
  ];
  const alerts: FleetComplianceAlert[] = [];

  let expiredCount = 0;
  let expiringSoonCount = 0;
  const assetsWithAlert = new Set<string>();

  for (const eq of equipmentList) {
    if (eq.status === "OUT_OF_SERVICE") continue;
    for (const def of docDefs) {
      const raw = eq[def.field];
      if (!raw) continue;
      const exp = new Date(raw);
      if (Number.isNaN(exp.getTime())) continue;
      const daysRemaining = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      let severity: "EXPIRED" | "EXPIRING_SOON" | "VALID" = "VALID";
      if (daysRemaining < 0) {
        severity = "EXPIRED";
        expiredCount += 1;
        assetsWithAlert.add(eq.id);
      } else if (daysRemaining <= 30) {
        severity = "EXPIRING_SOON";
        expiringSoonCount += 1;
        assetsWithAlert.add(eq.id);
      }
      if (severity !== "VALID") {
        alerts.push({
          equipmentId: eq.id,
          equipmentCode: eq.code,
          equipmentName: eq.name,
          plateNumber: eq.plateNumber || null,
          docType: def.field,
          docLabel: def.label,
          expiryDate: exp.toISOString().split("T")[0],
          daysRemaining,
          severity,
        });
      }
    }
  }

  alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return {
    summary: {
      expiredCount,
      expiringSoonCount,
      assetsWithAlerts: assetsWithAlert.size,
      totalActiveAssets: equipmentList.filter((e) => e.status !== "OUT_OF_SERVICE").length,
    },
    alerts,
  };
}

export interface DispatchComplianceGateResult {
  allowed: boolean;
  status: "COMPLIANT" | "EXPIRING_SOON" | "NON_COMPLIANT";
  blockingReasons: string[];
  warnings: string[];
}

/**
 * Evaluates whether an equipment asset passes the KSA Pre-Dispatch Compliance Gate.
 * - Expired Istimara, Insurance, or TUV/Aramco Lifting Cert (for Lifting & Cranes) triggers a hard block.
 * - Expired Fahas (MVPI) triggers a block for Transport & Haulage and a warning otherwise.
 * - Any document expiring within 30 days triggers an actionable warning.
 */
export function evaluateDispatchComplianceGate(
  equipment: {
    code: string;
    name: string;
    type: string;
    istimaraExpiry?: Date | string | null;
    fahasExpiry?: Date | string | null;
    tuvCertExpiry?: Date | string | null;
    insuranceExpiry?: Date | string | null;
  },
  now: Date = new Date(),
  options?: { requireExpiryDates?: boolean }
): DispatchComplianceGateResult {
  const category = normalizeEquipmentCategory(equipment.type);
  const blockingReasons: string[] = [];
  const warnings: string[] = [];
  const requireExpiryDates = options?.requireExpiryDates === true;

  const checkDoc = (
    raw: Date | string | null | undefined,
    label: string,
    hardBlockOnExpiry: boolean
  ) => {
    if (!raw) {
      if (requireExpiryDates && hardBlockOnExpiry) {
        blockingReasons.push(`${label} expiry date is missing (fail-closed for dispatchable assets).`);
      }
      return;
    }
    const exp = new Date(raw);
    if (Number.isNaN(exp.getTime())) {
      if (requireExpiryDates && hardBlockOnExpiry) {
        blockingReasons.push(`${label} expiry date is invalid.`);
      }
      return;
    }
    const daysRemaining = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    const dateStr = exp.toISOString().split("T")[0];
    if (daysRemaining < 0) {
      const msg = `${label} expired on ${dateStr} (${Math.abs(daysRemaining)}d overdue)`;
      if (hardBlockOnExpiry) blockingReasons.push(msg);
      else warnings.push(msg);
    } else if (daysRemaining <= 30) {
      warnings.push(`${label} expires in ${daysRemaining}d (${dateStr})`);
    }
  };

  checkDoc(equipment.istimaraExpiry, "Istimara (Vehicle Registration)", true);
  checkDoc(equipment.insuranceExpiry, "Fleet Insurance Policy", true);
  checkDoc(equipment.tuvCertExpiry, "TUV / Aramco Lifting Cert", category === "Lifting & Cranes");
  checkDoc(equipment.fahasExpiry, "Fahas (MVPI Inspection)", category === "Transport & Haulage");

  const status: DispatchComplianceGateResult["status"] =
    blockingReasons.length > 0
      ? "NON_COMPLIANT"
      : warnings.length > 0
        ? "EXPIRING_SOON"
        : "COMPLIANT";

  return {
    allowed: blockingReasons.length === 0,
    status,
    blockingReasons,
    warnings,
  };
}

/**
 * Validates that a linked Manpower Worker is eligible to operate dispatched heavy machinery:
 * - Worker exists and is not TERMINATED
 * - Worker is not already actively assigned to another piece of heavy equipment
 * - Worker does not have expired operator/safety credentials (DRIVING_LICENSE, TRADE_TUV, IQAMA)
 */
export async function validateOperatorEligibility(
  tx: any,
  operatorWorkerId: string,
  options?: { excludeAssignmentId?: string; allowExpiredOverride?: boolean; now?: Date }
): Promise<{
  worker: { id: string; code: string; full_name: string; trade: string; status: string };
  warnings: string[];
}> {
  const worker = await tx.worker.findUnique({
    where: { id: operatorWorkerId },
    include: { certifications: true },
  });
  if (!worker) {
    throw Object.assign(new Error("Assigned operator worker not found."), {
      statusCode: 404,
      code: "OPERATOR_NOT_FOUND",
    });
  }
  if (String(worker.status || "").toUpperCase() === "TERMINATED") {
    throw Object.assign(
      new Error(`Cannot assign terminated worker ${worker.full_name} (${worker.code}) as equipment operator.`),
      { statusCode: 400, code: "OPERATOR_TERMINATED" }
    );
  }

  const activeOpAssignment = await tx.equipmentAssignment.findFirst({
    where: {
      operatorWorkerId,
      status: { in: ["ACTIVE", "Active"] },
      ...(options?.excludeAssignmentId ? { id: { not: options.excludeAssignmentId } } : {}),
    },
    include: { equipment: { select: { code: true, name: true } } },
  });
  if (activeOpAssignment) {
    throw Object.assign(
      new Error(
        `Operator ${worker.full_name} (${worker.code}) is already actively assigned to ${activeOpAssignment.equipment?.code || "another asset"} (${activeOpAssignment.code}).`
      ),
      { statusCode: 409, code: "OPERATOR_ALREADY_ASSIGNED" }
    );
  }

  // Wave M5: Bidirectional Cross-Module Guard — block dispatching an operator actively deployed in a Manpower Crew
  const activeManpowerCrew = await tx.deploymentGroupWorker.findFirst({
    where: { worker_id: operatorWorkerId, status: "ACTIVE" },
    include: { deployment_group: { select: { code: true, name: true } } },
  });
  if (activeManpowerCrew) {
    throw Object.assign(
      new Error(
        `Operator ${worker.full_name} (${worker.code}) is currently actively deployed in Manpower Crew ${activeManpowerCrew.deployment_group?.code || ""} (${activeManpowerCrew.deployment_group?.name || ""}). Release from crew before dispatching to Fleet.`
      ),
      { statusCode: 409, code: "OPERATOR_DEPLOYED_IN_MANPOWER" }
    );
  }

  const now = options?.now || new Date();
  const blockingCerts: string[] = [];
  const warnings: string[] = [];
  const criticalCertTypes = new Set(["DRIVING_LICENSE", "TRADE_TUV", "IQAMA"]);

  for (const cert of worker.certifications || []) {
    if (!cert.expiryDate) continue;
    const exp = new Date(cert.expiryDate);
    if (Number.isNaN(exp.getTime())) continue;
    const daysRem = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    const certLabel = `${cert.certType}${cert.certNumber ? ` (${cert.certNumber})` : ""}`;
    if (daysRem < 0 || cert.status === "EXPIRED" || cert.status === "REVOKED") {
      if (criticalCertTypes.has(String(cert.certType || "").toUpperCase())) {
        blockingCerts.push(`${certLabel} expired on ${exp.toISOString().split("T")[0]}`);
      } else {
        warnings.push(`${certLabel} expired on ${exp.toISOString().split("T")[0]}`);
      }
    } else if (daysRem <= 30) {
      warnings.push(`${certLabel} expires in ${daysRem}d`);
    }
  }

  if (blockingCerts.length > 0 && !options?.allowExpiredOverride) {
    throw Object.assign(
      new Error(
        `Operator ${worker.full_name} (${worker.code}) failed KSA qualification gate: ${blockingCerts.join("; ")}.`
      ),
      { statusCode: 409, code: "OPERATOR_CERT_EXPIRED", details: blockingCerts }
    );
  }

  return {
    worker: {
      id: worker.id,
      code: worker.code,
      full_name: worker.full_name,
      trade: worker.trade,
      status: worker.status,
    },
    warnings: [...blockingCerts, ...warnings],
  };
}
