import fs from "fs";
import path from "path";

export interface UnindexedFk {
  model: string;
  tableName: string;
  fields: string[];
  columns: string[];
}

export interface ParsedModel {
  name: string;
  tableName: string;
  fieldColumnMap: Record<string, string>;
  indexedPrefixes: string[][];
  relationFks: string[][];
  startLine: number;
  endLine: number;
}

function parseFieldList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\(.*$/, "").trim())
    .filter(Boolean);
}

export function parsePrismaModels(schemaContent: string): ParsedModel[] {
  const lines = schemaContent.split(/\r?\n/);
  const models: ParsedModel[] = [];
  let current: ParsedModel | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!current) {
      const m = trimmed.match(/^model\s+([A-Za-z0-9_]+)\s*\{/);
      if (m) {
        current = {
          name: m[1],
          tableName: m[1],
          fieldColumnMap: {},
          indexedPrefixes: [],
          relationFks: [],
          startLine: i,
          endLine: i,
        };
      }
      continue;
    }

    if (trimmed === "}") {
      current.endLine = i;
      models.push(current);
      current = null;
      continue;
    }

    if (!trimmed || trimmed.startsWith("//")) continue;

    // Model-level @@map("table_name")
    const mapMatch = trimmed.match(/^@@map\(\s*"([^"]+)"\s*\)/);
    if (mapMatch) {
      current.tableName = mapMatch[1];
      continue;
    }

    // Model-level @@index([a, b]) / @@unique([a, b]) / @@id([a, b])
    const idxMatch = trimmed.match(/^@@(?:index|unique|id)\(\s*\[([^\]]+)\]/);
    if (idxMatch) {
      const fields = parseFieldList(idxMatch[1]);
      if (fields.length > 0) current.indexedPrefixes.push(fields);
      continue;
    }

    // Field declaration
    const fieldMatch = trimmed.match(/^([A-Za-z0-9_]+)\s+[A-Za-z0-9_]+/);
    if (fieldMatch) {
      const fieldName = fieldMatch[1];
      const colMap = trimmed.match(/@map\(\s*"([^"]+)"\s*\)/);
      current.fieldColumnMap[fieldName] = colMap ? colMap[1] : fieldName;

      if (/@id\b/.test(trimmed) || /@unique\b/.test(trimmed)) {
        current.indexedPrefixes.push([fieldName]);
      }

      const relMatch = trimmed.match(/@relation\([^)]*fields:\s*\[([^\]]+)\]/);
      if (relMatch) {
        const fkFields = parseFieldList(relMatch[1]);
        if (fkFields.length > 0) {
          current.relationFks.push(fkFields);
        }
      }
    }
  }

  return models;
}

export function findUnindexedForeignKeys(schemaContent: string): {
  totalRelationFks: number;
  unindexed: UnindexedFk[];
  models: ParsedModel[];
} {
  const models = parsePrismaModels(schemaContent);
  const unindexed: UnindexedFk[] = [];
  let totalRelationFks = 0;

  for (const model of models) {
    // Deduplicate identical FK tuples within the same model
    const seen = new Set<string>();
    for (const fkFields of model.relationFks) {
      const key = fkFields.join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      totalRelationFks++;

      const covered = model.indexedPrefixes.some((prefix) => {
        if (prefix.length < fkFields.length) return false;
        for (let i = 0; i < fkFields.length; i++) {
          if (prefix[i] !== fkFields[i]) return false;
        }
        return true;
      });

      if (!covered) {
        unindexed.push({
          model: model.name,
          tableName: model.tableName,
          fields: fkFields,
          columns: fkFields.map((f) => model.fieldColumnMap[f] || f),
        });
      }
    }
  }

  return { totalRelationFks, unindexed, models };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  const schemaPath = path.resolve(process.cwd(), "prisma", "schema.prisma");
  const content = fs.readFileSync(schemaPath, "utf8");
  const { totalRelationFks, unindexed } = findUnindexedForeignKeys(content);

  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ totalRelationFks, unindexedCount: unindexed.length, unindexed }, null, 2));
    process.exit(unindexed.length > 0 ? 1 : 0);
  }

  if (unindexed.length > 0) {
    console.error(`FAIL: Found ${unindexed.length} unindexed relation foreign key(s) out of ${totalRelationFks}:`);
    for (const u of unindexed) {
      console.error(`  - ${u.model}: [${u.fields.join(", ")}]`);
    }
    process.exit(1);
  }

  console.log(`OK: All ${totalRelationFks} relation foreign keys in prisma/schema.prisma are indexed.`);
}
