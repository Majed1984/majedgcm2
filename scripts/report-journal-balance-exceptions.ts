import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma, roundHalala } from "../server/utils";

export interface JournalBalanceExceptionReportRow {
  journalEntryId: string;
  code: string;
  entryDate: string;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  lineCount: number;
  detectedAt: string;
  resolvedAt: string;
  resolvedById: string;
  resolutionNote: string;
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatJournalBalanceExceptionsCsv(rows: JournalBalanceExceptionReportRow[]): string {
  const headers = [
    "journalEntryId",
    "code",
    "entryDate",
    "totalDebit",
    "totalCredit",
    "difference",
    "lineCount",
    "detectedAt",
    "resolvedAt",
    "resolvedById",
    "resolutionNote",
  ];
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.journalEntryId,
        row.code,
        row.entryDate,
        row.totalDebit.toFixed(2),
        row.totalCredit.toFixed(2),
        row.difference.toFixed(2),
        row.lineCount,
        row.detectedAt,
        row.resolvedAt,
        row.resolvedById,
        row.resolutionNote,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return `${lines.join("\n")}\n`;
}

export interface JournalBalanceExceptionReportOptions {
  unresolvedOlderThanDays?: number;
  now?: Date;
}

export function parseUnresolvedOlderThanArg(argv: string[]): number | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--unresolved-older-than=")) {
      const raw = arg.slice("--unresolved-older-than=".length).trim();
      const days = Number(raw);
      if (!raw || !Number.isFinite(days) || days < 0) {
        throw new Error(`Invalid --unresolved-older-than value: ${raw}`);
      }
      return days;
    }
    if (arg === "--unresolved-older-than") {
      const raw = (argv[i + 1] || "").trim();
      const days = Number(raw);
      if (!raw || !Number.isFinite(days) || days < 0) {
        throw new Error(`Invalid --unresolved-older-than value: ${raw}`);
      }
      return days;
    }
  }
  return undefined;
}

export async function reportJournalBalanceExceptions(
  db = prisma,
  options: JournalBalanceExceptionReportOptions = {}
): Promise<JournalBalanceExceptionReportRow[]> {
  const now = options.now ?? new Date();
  const where: any = {};
  if (options.unresolvedOlderThanDays !== undefined) {
    const cutoff = new Date(now.getTime() - options.unresolvedOlderThanDays * 24 * 60 * 60 * 1000);
    where.resolvedAt = null;
    where.detectedAt = { lt: cutoff };
  }

  const exceptions = await db.journalBalanceException.findMany({
    where,
    orderBy: [{ detectedAt: "asc" }, { journalEntryId: "asc" }],
  });
  const entryIds = exceptions.map((e) => e.journalEntryId);
  const entries =
    entryIds.length > 0
      ? await db.journalEntry.findMany({
          where: { id: { in: entryIds } },
          select: { id: true, code: true, entryDate: true },
        })
      : [];
  const entryMap = new Map(entries.map((e) => [e.id, e]));

  return exceptions.map((ex) => {
    const entry = entryMap.get(ex.journalEntryId);
    const totalDebit = roundHalala(Number(ex.totalDebit || 0));
    const totalCredit = roundHalala(Number(ex.totalCredit || 0));
    return {
      journalEntryId: ex.journalEntryId,
      code: ex.code || entry?.code || "",
      entryDate: entry?.entryDate ? new Date(entry.entryDate).toISOString() : "",
      totalDebit,
      totalCredit,
      difference: roundHalala(totalDebit - totalCredit),
      lineCount: ex.lineCount,
      detectedAt: ex.detectedAt ? new Date(ex.detectedAt).toISOString() : "",
      resolvedAt: ex.resolvedAt ? new Date(ex.resolvedAt).toISOString() : "",
      resolvedById: ex.resolvedById || "",
      resolutionNote: ex.resolutionNote || "",
    };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  let unresolvedOlderThanDays: number | undefined;
  try {
    unresolvedOlderThanDays = parseUnresolvedOlderThanArg(process.argv.slice(2));
  } catch (err: any) {
    console.error(err?.message || err);
    process.exit(2);
  }

  reportJournalBalanceExceptions(prisma, { unresolvedOlderThanDays })
    .then((rows) => {
      process.stdout.write(formatJournalBalanceExceptionsCsv(rows));
      if (unresolvedOlderThanDays !== undefined && rows.length > 0) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error("Failed to generate JournalBalanceException report:", err?.message || err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
