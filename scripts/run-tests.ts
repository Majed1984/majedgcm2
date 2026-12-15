/** Run destructive workflow fixtures only against a disposable, runner-owned database. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gcm-regression-'));
const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test', DATABASE_URL: `file:${path.join(temp, 'fixture.db')}`, JWT_SECRET: 'test-suite-ephemeral-jwt-secret-for-vitest-only', AUTO_SEED: 'false' };
// Rust logging from a parent host must not alter Prisma test subprocess behavior.
delete env.RUST_LOG;
const bin = (name: string) => path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
function prepare(command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Test database preparation failed: ${path.basename(command)} ${args[0]} (${result.error?.message || result.status}).\n${result.stderr || ''}`);
}
try {
  const schema = fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8');
  if (!/provider\s*=\s*"sqlite"/.test(schema)) throw new Error('The regression fixture requires the development SQLite schema. PostgreSQL is verified by its dedicated harness.');
  const schemaPath = path.join(temp, 'schema.prisma');
  fs.writeFileSync(schemaPath, schema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, 'url = env("DATABASE_URL")'));
  prepare(bin('tsx'), ['scripts/generate-postgres-client.ts', '--if-needed', '--quiet']);
  prepare(bin('prisma'), ['db', 'push', '--skip-generate', '--schema', schemaPath]);
  prepare(bin('tsx'), ['--input-type=module', '-e', "import { AccountingAutomationService } from './server/services/accounting-automation.service.ts'; await AccountingAutomationService.ensureChartOfAccounts(); process.exit(0);"]);
  console.log('Regression tests use a clean disposable database (no demo seed data); configured application databases are excluded.');
  const result = spawnSync(bin('vitest'), ['run', '--no-file-parallelism', ...process.argv.slice(2)], { cwd: root, env, stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
  if (result.error) console.error(result.error.message);
} catch (error: any) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
