import { beforeAll, beforeEach, afterAll, afterEach, describe, expect, it, vi } from 'vitest';
const fixture = await vi.hoisted(async () => {
  process.env.JWT_SECRET = 'document-migration-test-secret-2026';
  const { createIsolatedTestDatabase } = await import('./lib/test-isolated-database');
  return createIsolatedTestDatabase('document-migration');
});
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prisma } from './utils';
import { DocumentStorage } from './services/document-storage';
import { migrateDocumentStorage } from '../scripts/migrate-document-storage';
let root: string, seq = 0;
beforeAll(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'document-migration-files-')); vi.stubEnv('DOCUMENT_LOCAL_ROOT', root); vi.stubEnv('DOCUMENT_STORAGE_PROVIDER', 'gcs'); vi.stubEnv('GCS_BUCKET_NAME', 'private-migration-documents'); });
beforeEach(async () => { await prisma.document.deleteMany(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { vi.unstubAllEnvs(); await prisma.$disconnect(); fixture.cleanup(); await fs.rm(root, { recursive: true, force: true }); });
async function legacy(missing = false) {
  const code = `DOC-MIGRATE-${++seq}`; const file = path.join(root, `${code}.dat`);
  if (!missing) await fs.writeFile(file, 'legacy source');
  const doc = await prisma.document.create({ data: { code, name: 'Legacy file', entityType: 'General', entityId: 'fixture', fileSize: 13, uploadMetadata: JSON.stringify({ storageType: 'filesystem', storagePath: file, byteLength: 13 }) } });
  return { doc, file };
}
const durable = { storageType: 'gcs', bucket: 'private-migration-documents', objectKey: 'documents/00000000-0000-4000-8000-000000000001.dat', generation: '123', byteLength: 13, sha256: 'b'.repeat(64) };
describe('legacy document migration', () => {
  it('defaults to dry-run, reports missing source bytes and changes no records', async () => {
    const { doc, file } = await legacy(); await legacy(true); const put = vi.spyOn(DocumentStorage.prototype, 'put');
    expect(await migrateDocumentStorage()).toMatchObject({ mode: 'dry-run', eligible: 1, migrated: 0, missingOrFailed: 1 });
    expect(put).not.toHaveBeenCalled(); expect((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).uploadMetadata).toBe(doc.uploadMetadata); expect(await fs.readFile(file, 'utf8')).toBe('legacy source');
  });
  it('requires durable configuration for apply and retains local files on successful audited migration', async () => {
    vi.stubEnv('DOCUMENT_STORAGE_PROVIDER', 'filesystem'); await expect(migrateDocumentStorage(true)).rejects.toThrow('requires'); vi.stubEnv('DOCUMENT_STORAGE_PROVIDER', 'gcs');
    const { doc, file } = await legacy(); const put = vi.spyOn(DocumentStorage.prototype, 'put').mockResolvedValue(durable as any);
    expect(await migrateDocumentStorage(true)).toMatchObject({ migrated: 1, missingOrFailed: 0 });
    expect(JSON.parse((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).uploadMetadata!)).toMatchObject(durable);
    expect(await fs.readFile(file, 'utf8')).toBe('legacy source'); expect(await prisma.auditLog.count({ where: { entityId: doc.id, action: 'STORAGE_MIGRATED', actorId: 'DOCUMENT_STORAGE_MIGRATION' } })).toBe(1);
    put.mockClear(); expect(await migrateDocumentStorage(true)).toMatchObject({ alreadyDurable: 1, migrated: 0 }); expect(put).not.toHaveBeenCalled();
  });
  it('restores original metadata and compensates the staged object if migration audit fails', async () => {
    const { doc, file } = await legacy(); vi.spyOn(DocumentStorage.prototype, 'put').mockResolvedValue(durable as any); const remove = vi.spyOn(DocumentStorage.prototype, 'remove').mockResolvedValue();
    await prisma.$executeRawUnsafe(`CREATE TRIGGER document_migration_audit_failure BEFORE INSERT ON AuditLog WHEN NEW.action = 'STORAGE_MIGRATED' BEGIN SELECT RAISE(ABORT, 'forced migration audit failure'); END`);
    try { expect(await migrateDocumentStorage(true)).toMatchObject({ migrated: 0, missingOrFailed: 1 }); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER document_migration_audit_failure'); }
    expect(remove).toHaveBeenCalledOnce(); expect((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).uploadMetadata).toBe(doc.uploadMetadata); expect(await fs.readFile(file, 'utf8')).toBe('legacy source');
  });
  it('does not overwrite a concurrent deletion request', async () => {
    const { doc } = await legacy(); const metadata = JSON.stringify({ ...JSON.parse(doc.uploadMetadata!), deletionPending: true });
    vi.spyOn(DocumentStorage.prototype, 'put').mockImplementationOnce(async () => { await prisma.document.update({ where: { id: doc.id }, data: { uploadMetadata: metadata } }); return durable as any; });
    const remove = vi.spyOn(DocumentStorage.prototype, 'remove').mockResolvedValue();
    expect(await migrateDocumentStorage(true)).toMatchObject({ migrated: 0, missingOrFailed: 1 }); expect(remove).toHaveBeenCalledOnce(); expect((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).uploadMetadata).toBe(metadata);
  });
});
