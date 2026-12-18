/** Preserve the application's existing two-decimal rounding behavior. */
export function roundHalala(val: number | string | null | undefined): number {
  const num = Number(val) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/** Format an amount as 'SAR 1,234.50' with Latin digits; returns an em dash for missing or invalid values. */
export function formatSar(value: number | string | null | undefined, lang?: string): string {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  const locale = lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num);
  return `SAR ${formatted}`;
}
