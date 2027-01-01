import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../server/utils";
import {
  computeInventoryReconciliation,
  type InventoryReconciliationReport,
} from "../server/modules/inventory/inventory-reconciliation.service";

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatInventoryReconciliationCsv(report: InventoryReconciliationReport): string {
  const headers = [
    "materialCode",
    "materialName",
    "onHandQty",
    "onHandValue",
    "inTransitQty",
    "inTransitValue",
    "totalSubledgerValue",
    "difference",
    "reasons",
  ];
  const lines = [
    `# asOfDate=${report.asOfDate} gl1300=${report.totals.glInventory1300.toFixed(2)} gl1310=${report.totals.glInTransit1310.toFixed(2)} subledgerOnHand=${report.totals.subledgerOnHandTotal.toFixed(2)} subledgerInTransit=${report.totals.subledgerInTransitTotal.toFixed(2)} onHandDiff=${report.totals.onHandDifference.toFixed(2)} inTransitDiff=${report.totals.inTransitDifference.toFixed(2)} totalDiff=${report.totals.totalDifference.toFixed(2)} isReconciled=${report.isReconciled}`,
    headers.join(","),
  ];
  for (const row of report.discrepancies) {
    lines.push(
      [
        row.materialCode,
        row.materialName,
        row.onHandQty.toFixed(2),
        row.onHandValue.toFixed(2),
        row.inTransitQty.toFixed(2),
        row.inTransitValue.toFixed(2),
        row.totalSubledgerValue.toFixed(2),
        row.difference.toFixed(2),
        row.reasons.join("|"),
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return `${lines.join("\n")}\n`;
}

export function parseReconciliationArgs(argv: string[]): { asOfDate?: string; format: "csv" | "json" } {
  let asOfDate: string | undefined;
  let format: "csv" | "json" = "csv";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--as-of=")) {
      asOfDate = arg.slice("--as-of=".length).trim();
    } else if (arg === "--as-of") {
      asOfDate = (argv[++i] || "").trim();
      if (!asOfDate) throw new Error("Missing value for --as-of");
    } else if (arg.startsWith("--format=")) {
      const val = arg.slice("--format=".length).trim().toLowerCase();
      if (val !== "csv" && val !== "json") throw new Error(`Invalid --format value: ${val}`);
      format = val;
    } else if (arg === "--format") {
      const val = (argv[++i] || "").trim().toLowerCase();
      if (val !== "csv" && val !== "json") throw new Error(`Invalid --format value: ${val}`);
      format = val;
    }
  }
  return { asOfDate, format };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  let parsed: { asOfDate?: string; format: "csv" | "json" };
  try {
    parsed = parseReconciliationArgs(process.argv.slice(2));
  } catch (err: any) {
    console.error(err?.message || err);
    process.exit(2);
  }

  computeInventoryReconciliation(prisma, { asOfDate: parsed.asOfDate || null })
    .then((report) => {
      if (parsed.format === "json") {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(formatInventoryReconciliationCsv(report));
      }
      if (!report.isReconciled) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error("Failed to generate inventory reconciliation report:", err?.message || err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
