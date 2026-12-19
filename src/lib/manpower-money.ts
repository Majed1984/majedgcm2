export function isMaskedValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  const s = String(val).trim().toLowerCase();
  return s === "restricted" || s === "***" || s === "محظور" || s === "مقيد";
}

export {getAuthenticatedRole as getSafeActiveRole} from "./authUtils";

export function formatManpowerMoney(
  val: unknown,
  options: { perHour?: boolean; isRtl?: boolean; fallback?: string } = {}
): string {
  const { perHour = false, isRtl = false, fallback = "SAR 0.00" } = options;
  if (isMaskedValue(val)) {
    return isRtl ? "محظور" : "Restricted";
  }
  if (val === null || val === undefined || val === "") {
    return perHour ? `${fallback}/hr` : fallback;
  }
  const num = typeof val === "number" ? val : parseFloat(String(val));
  if (!Number.isFinite(num)) {
    return isRtl ? "محظور" : "Restricted";
  }
  const formatted = `SAR ${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return perHour ? `${formatted}/hr` : formatted;
}

const CLEARED_UI_STATUSES = new Set([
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

export function isCheckpointClearedUi(status: unknown): boolean {
  if (!status) return false;
  return CLEARED_UI_STATUSES.has(String(status).trim().toUpperCase());
}
