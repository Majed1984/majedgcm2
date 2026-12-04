/**
 * Database Sync Verification Script
 * 
 * Why this exists:
 * During development, a Prisma model (ContractScopeRoute) was added to `schema.prisma` 
 * and endpoints were written for it. However, `npx prisma db push` was never run, 
 * leaving the live database without the table. This silently crashed endpoints 
 * attempting to interact with the missing table (Prisma P2021 Error).
 * 
 * This script iterates over every model defined in Prisma's generated DMMF 
 * and performs a lightweight `.count()` query against it. If any model's 
 * underlying table does not exist in the database, it catches the error and 
 * flags the missing table, ultimately failing the process.
 * 
 * Run this script as a pre-deployment step to guarantee that the database 
 * schema exactly matches the application's Prisma models.
 */

import { PrismaClient, Prisma } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import { prisma as defaultPrisma } from '../server/db';

export function parseMigrationColumns(migrationsRoot: string = path.join(process.cwd(), 'prisma', 'migrations')): Map<string, Set<string>> {
  const tableColumns = new Map<string, Set<string>>();
  if (!fs.existsSync(migrationsRoot)) return tableColumns;

  const dirs = fs
    .readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const dir of dirs) {
    const sqlPath = path.join(migrationsRoot, dir, 'migration.sql');
    if (!fs.existsSync(sqlPath)) continue;
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    // Parse CREATE TABLE [IF NOT EXISTS] "TableName" ( ... );
    const createRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s*\(([\s\S]*?)\);/gi;
    let match: RegExpExecArray | null;
    while ((match = createRegex.exec(sql)) !== null) {
      const tableName = match[1];
      const body = match[2];
      if (!tableColumns.has(tableName)) {
        tableColumns.set(tableName, new Set());
      }
      const cols = tableColumns.get(tableName)!;
      // Split CREATE TABLE body by top-level commas (handling both multi-line and single-line DDL)
      const items: string[] = [];
      let depth = 0;
      let current = '';
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        if (ch === ',' && depth === 0) {
          items.push(current);
          current = '';
        } else {
          current += ch;
        }
      }
      if (current.trim()) items.push(current);
      for (const rawItem of items) {
        const line = rawItem.trim();
        if (!line || /^CONSTRAINT\b/i.test(line) || /^PRIMARY\s+KEY\b/i.test(line) || /^FOREIGN\s+KEY\b/i.test(line) || /^UNIQUE\b/i.test(line) || /^CHECK\b/i.test(line)) {
          continue;
        }
        const colMatch = line.match(/^"?([A-Za-z_][A-Za-z0-9_]*)"?\s+/);
        if (colMatch) {
          cols.add(colMatch[1]);
        }
      }
    }

    // Parse ALTER TABLE "TableName" ADD COLUMN ...
    const alterBlocks = sql.split(/;/);
    for (const block of alterBlocks) {
      const alterTableMatch = block.match(/ALTER\s+TABLE\s+"([^"]+)"([\s\S]*)/i);
      if (!alterTableMatch) continue;
      const tableName = alterTableMatch[1];
      const rest = alterTableMatch[2];
      if (!tableColumns.has(tableName)) {
        tableColumns.set(tableName, new Set());
      }
      const cols = tableColumns.get(tableName)!;
      const addColRegex = /ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"([^"]+)"/gi;
      let addMatch: RegExpExecArray | null;
      while ((addMatch = addColRegex.exec(rest)) !== null) {
        cols.add(addMatch[1]);
      }
    }
  }

  return tableColumns;
}

export async function verifyDatabaseSync(
  prisma: PrismaClient = defaultPrisma,
  options?: { staticOnly?: boolean }
): Promise<{
  success: boolean;
  failedModels: string[];
  missingDbColumns: string[];
  missingMigrationColumns: string[];
}> {
  const staticOnly = Boolean(options?.staticOnly);
  console.log(
    staticOnly
      ? "Starting Static Migration SQL Schema Parity Verification (--static-only)..."
      : "Starting Database & Migration Schema Parity Verification..."
  );
  const models = Prisma.dmmf.datamodel.models;
  const failedModels: string[] = [];
  const missingDbColumns: string[] = [];
  const missingMigrationColumns: string[] = [];

  const migrationTableColumns = parseMigrationColumns();

  for (const model of models) {
    const delegateName = model.name.charAt(0).toLowerCase() + model.name.slice(1);
    const scalarFields = model.fields.filter((f) => f.kind === 'scalar');
    const selectAllScalars: Record<string, boolean> = {};
    for (const sf of scalarFields) {
      selectAllScalars[sf.name] = true;
    }

    // 1. Check live database table + all scalar columns via findFirst({ select }) unless staticOnly
    if (!staticOnly) {
      try {
        const delegate = (prisma as any)[delegateName];
        if (delegate && typeof delegate.findFirst === 'function') {
          await delegate.findFirst({ select: selectAllScalars });
        }
      } catch (e: any) {
        console.error(`❌ Live DB schema drift or missing column on model '${model.name}':`, e.message);
        failedModels.push(model.name);
        missingDbColumns.push(`${model.name}: ${e.message}`);
      }
    }

    // 2. Check PostgreSQL migration files parity against Prisma DMMF
    const dbTableName = model.dbName || model.name;
    const migCols = migrationTableColumns.get(dbTableName);
    if (!migCols) {
      missingMigrationColumns.push(`${dbTableName} (entire table missing from migrations)`);
    } else {
      for (const sf of scalarFields) {
        const colName = (sf as any).dbName || sf.name;
        if (!migCols.has(colName)) {
          missingMigrationColumns.push(`${dbTableName}.${colName}`);
        }
      }
    }
  }

  const success =
    failedModels.length === 0 &&
    missingDbColumns.length === 0 &&
    missingMigrationColumns.length === 0;

  return {
    success,
    failedModels,
    missingDbColumns,
    missingMigrationColumns,
  };
}

async function run() {
  const staticOnly = process.argv.includes('--static-only');
  const result = await verifyDatabaseSync(defaultPrisma, { staticOnly });

  if (result.success) {
    if (staticOnly) {
      console.log(`✅ All ${Prisma.dmmf.datamodel.models.length} Prisma models and all scalar columns are defined in PostgreSQL migrations!`);
    } else {
      console.log(`✅ All ${Prisma.dmmf.datamodel.models.length} Prisma models and all scalar columns match both the live database and PostgreSQL migrations!`);
    }
    process.exit(0);
  } else {
    console.error("\n============================================================");
    console.error("🚨 DATABASE / MIGRATION SCHEMA PARITY FAILED");
    console.error("============================================================");
    if (result.failedModels.length > 0) {
      console.error(`Models with live DB errors:\n- ${result.failedModels.join("\n- ")}`);
    }
    if (result.missingMigrationColumns.length > 0) {
      console.error(`Columns missing in PostgreSQL migrations:\n- ${result.missingMigrationColumns.join("\n- ")}`);
    }
    console.error("============================================================\n");
    process.exit(1);
  }
}

if (process.argv[1]?.includes('verify-db-sync')) {
  run().finally(() => defaultPrisma.$disconnect());
}

