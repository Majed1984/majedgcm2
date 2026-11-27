import { format } from "date-fns";

export function formatSafe(dateVal: any, formatStr: string, fallback: string = "N/A"): string {
  if (!dateVal) return fallback;
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return fallback;
  try {
    return format(d, formatStr);
  } catch (err) {
    return fallback;
  }
}

export function formatLocaleSafe(dateVal: any, options?: Intl.DateTimeFormatOptions, fallback: string = "N/A"): string {
  if (!dateVal) return fallback;
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return fallback;
  try {
    return d.toLocaleDateString(undefined, options);
  } catch (err) {
    return fallback;
  }
}

export function formatLocaleStringSafe(dateVal: any, options?: Intl.DateTimeFormatOptions, fallback: string = "N/A"): string {
  if (!dateVal) return fallback;
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return fallback;
  try {
    return d.toLocaleString(undefined, options);
  } catch (err) {
    return fallback;
  }
}
