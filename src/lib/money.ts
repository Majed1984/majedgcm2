/** Preserve the application's existing two-decimal rounding behavior. */
export function roundHalala(val: number | string | null | undefined): number {
  const num = Number(val) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}
