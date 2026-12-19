#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 — Production Schema Switcher & Prisma Client Generator
// Converts prisma/schema.prisma between SQLite (Dev) and PostgreSQL (Production)
// ==============================================================================

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { generatePostgresPrismaClient, postgresNativeTypes } from './generate-postgres-client';

const schemaPath = path.resolve(process.cwd(), 'prisma/schema.prisma');
const args = process.argv.slice(2);
const isRevert = args.includes('--revert') || args.includes('--sqlite');
const skipGenerate = args.includes('--no-generate');

let outputPath = schemaPath;
const outputFlagIdx = args.indexOf('--output');
if (outputFlagIdx !== -1) {
  const target = args[outputFlagIdx + 1];
  if (!target || target.startsWith('--')) {
    console.error('❌ --output requires a destination file path.');
    process.exit(1);
  }
  outputPath = path.resolve(process.cwd(), target);
}

if (!fs.existsSync(schemaPath)) {
  console.error(`❌ Schema file not found at: ${schemaPath}`);
  process.exit(1);
}

let content = fs.readFileSync(schemaPath, 'utf-8');

if (isRevert) {
  content = content.replaceAll(" @db.Timestamp(6)", " // @pgTimestamp6");
  console.log(`🔄 Writing SQLite dev schema configuration to ${outputPath}...`);
  content = content.replace(/provider\s*=\s*"postgresql"/g, 'provider = "sqlite"');
  content = content.replace(/url\s*=\s*env\("DATABASE_URL"\)/g, 'url      = "file:./dev.db"');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, content, 'utf-8');
  console.log('✅ Configured datasource for SQLite (file:./dev.db).');
} else {
  content = postgresNativeTypes(content);
  console.log(`🚀 Writing PostgreSQL production schema configuration to ${outputPath}...`);
  content = content.replace(/provider\s*=\s*"sqlite"/g, 'provider = "postgresql"');
  content = content.replace(/url\s*=\s*"file:[^"]*"/g, 'url      = env("DATABASE_URL")');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, content, 'utf-8');
  console.log('✅ Configured datasource for PostgreSQL (env("DATABASE_URL")).');
}

if (skipGenerate) {
  console.log('ℹ️  Skipping Prisma client generation (--no-generate).');
  process.exit(0);
}

console.log('📦 Executing npx prisma generate for default @prisma/client and server/generated/prisma-postgres...');
try {
  execSync(`npx prisma generate --schema "${outputPath}"`, { stdio: 'inherit' });
  generatePostgresPrismaClient({ force: true });
  console.log('✅ Prisma client generation completed successfully for both @prisma/client and server/generated/prisma-postgres.');
} catch (error: any) {
  console.error('❌ Failed to execute prisma generate:', error.message);
  process.exit(1);
}


