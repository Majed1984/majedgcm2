export type ClientScopeType = "LOCAL" | "INTERNATIONAL";

export const CLIENT_TYPE_OPTIONS: ReadonlyArray<{
  value: ClientScopeType;
  label: string;
  arabicLabel: string;
}> = [
  { value: "LOCAL", label: "Local", arabicLabel: "محلي" },
  { value: "INTERNATIONAL", label: "International", arabicLabel: "دولي" },
];

export const VENDOR_PARTNER_TYPES = new Set(["VENDOR", "SUBCONTRACTOR"]);

export function isVendorPartnerType(type: unknown): boolean {
  return typeof type === "string" && VENDOR_PARTNER_TYPES.has(type);
}

export function isClientEntityType(type: unknown): boolean {
  if (!type || typeof type !== "string") return true;
  return !VENDOR_PARTNER_TYPES.has(type);
}

export function isSaudiCountry(country: unknown): boolean {
  if (!country || typeof country !== "string") return true;
  const normalized = country.trim().toUpperCase();
  return normalized === "" || normalized === "SA" || normalized === "KSA" || normalized === "SAUDI ARABIA";
}

export function resolveClientScope(client: { type?: unknown; country?: unknown } | null | undefined): ClientScopeType | null {
  if (!client || !isClientEntityType(client.type)) return null;
  if (client.type === "INTERNATIONAL") return "INTERNATIONAL";
  if (client.type === "LOCAL") return "LOCAL";
  return isSaudiCountry(client.country) ? "LOCAL" : "INTERNATIONAL";
}

export function formatClientTypeLabel(type: unknown, country?: unknown): string {
  if (type === "VENDOR") return "Vendor";
  if (type === "SUBCONTRACTOR") return "Subcontractor";
  if (type === "BOTH") return "Client & Vendor";
  const scope = resolveClientScope({ type, country });
  if (scope === "INTERNATIONAL") return "International Client";
  return "Local Client";
}
