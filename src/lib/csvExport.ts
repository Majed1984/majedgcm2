/**
 * Formula-injection safe CSV export helper with UTF-8 BOM for Excel/Arabic support.
 * Escapes leading =, +, -, @ (as well as tab/CR) to prevent spreadsheet formula execution.
 */

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[\t\r]*[=+\-@]/.test(str) || /^[\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportCsvSafe(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  const safeName = filename.toLowerCase().endsWith(".csv") ? filename : `${filename}.csv`;
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  const csvContent = `\uFEFF${lines.join("\r\n")}`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
