#!/usr/bin/env tsx
// ==============================================================================
// GCM Smart ERP3 — Production Schema Switcher & Prisma Client Generator
// Converts prisma/schema.prisma between SQLite (Dev) and PostgreSQL (Production)
// ==============================================================================

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const schemaPath = path.resolve(process.cwd(), 'prisma/schema.prisma');
const args = process.argv.slice(2);
const isRevert = args.includes('--revert') || args.includes('--sqlite');

if (!fs.existsSync(schemaPath)) {
  console.error(`❌ Schema file not found at: ${schemaPath}`);
  process.exit(1);
}

let content = fs.readFileSync(schemaPath, 'utf-8');

if (isRevert) {
  console.log('🔄 Reverting prisma/schema.prisma to SQLite dev configuration...');
  content = content.replace(/provider\s*=\s*"postgresql"/g, 'provider = "sqlite"');
  content = content.replace(/url\s*=\s*env\("DATABASE_URL"\)/g, 'url      = "file:./dev.db"');
  fs.writeFileSync(schemaPath, content, 'utf-8');
  console.log('✅ Reverted datasource to SQLite (file:./dev.db).');
} else {
  console.log('🚀 Preparing prisma/schema.prisma for PostgreSQL production deployment...');
  content = content.replace(/provider\s*=\s*"sqlite"/g, 'provider = "postgresql"');
  content = content.replace(/url\s*=\s*"file:[^"]*"/g, 'url      = env("DATABASE_URL")');
  fs.writeFileSync(schemaPath, content, 'utf-8');
  console.log('✅ Configured datasource for PostgreSQL (env("DATABASE_URL")).');
}

console.log('📦 Executing npx prisma generate...');
try {
  execSync('npx prisma generate', { stdio: 'inherit' });
  console.log('✅ Prisma client generation completed successfully.');
} catch (error: any) {
  console.error('❌ Failed to execute prisma generate:', error.message);
  process.exit(1);
}
