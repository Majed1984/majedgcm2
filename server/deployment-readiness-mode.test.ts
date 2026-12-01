import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./db', () => ({ prisma: { user: { count: vi.fn(async () => 1), findMany: vi.fn(async () => []) }, $queryRawUnsafe: vi.fn(async () => [{ value: 1 }]) } }));
import { runReadinessCheck } from '../scripts/production-readiness-check';
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
function setup() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', undefined);
  vi.stubEnv('ALLOW_DEV', 'false'); vi.stubEnv('ALLOW_DEV_DEPLOY', 'false');
  vi.stubEnv('DATABASE_URL', 'file:/tmp/readiness-mode-must-not-open.db');
  vi.stubEnv('JWT_SECRET', 'Zq7pL8vC5nB2aK9sD4fG6hJ3mR1tY0uW');
  for (const key of ['GEMINI_API_KEY', 'APP_URL', 'GCS_BUCKET_NAME']) vi.stubEnv(key, '');
  return log;
}
describe('deployment readiness mode', () => {
  it('requires production checks when NODE_ENV is absent instead of silently allowing SQLite', async () => {
    const log = setup();
    expect(await runReadinessCheck()).toBe(false);
    expect(log.mock.calls.flat().join('\n')).toContain('Production requires a managed PostgreSQL');
    expect(log.mock.calls.flat().join('\n')).not.toContain('DEV MODE: DATABASE_URL');
  });
  it('permits development only with an explicit opt-in', async () => {
    const log = setup();
    expect(await runReadinessCheck({ allowDev: true })).toBe(true);
    expect(log.mock.calls.flat().join('\n')).toContain('DEV MODE: DATABASE_URL');
    expect(log.mock.calls.flat().join('\n')).not.toContain('certified ready');
  });
});
