import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DocumentStorage, documentStoragePolicy } from './services/document-storage';
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true }))); });
async function local() { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'document-storage-unit-')); dirs.push(dir); return { dir, storage: new DocumentStorage({ NODE_ENV: 'test', DOCUMENT_LOCAL_ROOT: dir }) }; }
function cloud() {
  const objects = new Map<string, { bytes: Buffer; generation: string; metadata: any }>(); let generation = 100;
  const calls: any[] = [];
  const client: any = { bucket: (bucket: string) => ({ file: (key: string, options: any = {}) => {
    calls.push({ bucket, key, options });
    const get = () => { const object = objects.get(key); if (!object || (options.generation && object.generation !== options.generation)) throw Object.assign(new Error('not found'), { code: 404 }); return object; };
    return { save: vi.fn(async (bytes: Buffer, opts: any) => { expect(opts.preconditionOpts.ifGenerationMatch).toBe(0); expect(opts.validation).toBe('crc32c'); objects.set(key, { bytes: Buffer.from(bytes), generation: String(++generation), metadata: opts.metadata.metadata }); }), getMetadata: vi.fn(async () => { const object = get(); return [{ generation: object.generation, size: object.bytes.length, metadata: object.metadata }]; }), download: vi.fn(async () => [get().bytes]), delete: vi.fn(async () => { try { get(); } catch (e: any) { if (e.code === 404) return; throw e; } expect(options.preconditionOpts.ifGenerationMatch).toBe(options.generation); objects.delete(key); }) };
  } }) };
  return { objects, client, calls, env: { NODE_ENV: 'production', GCS_BUCKET_NAME: 'private-erp-documents' } };
}
describe('durable document storage provider', () => {
  it('uses local files only for development/explicit preview and rejects invalid production policy', () => {
    expect(documentStoragePolicy({ NODE_ENV: 'production', GCS_BUCKET_NAME: 'private-erp-documents' })).toBe('gcs');
    expect(() => documentStoragePolicy({ NODE_ENV: 'production', DOCUMENT_STORAGE_PROVIDER: 'filesystem' })).toThrow('durable');
    expect(() => documentStoragePolicy({ NODE_ENV: 'production', GCS_BUCKET_NAME: 'my-gcs-bucket-name' })).toThrow('valid');
    expect(documentStoragePolicy({ NODE_ENV: 'production', GCM_ALLOW_EPHEMERAL_PREVIEW: 'true' })).toBe('filesystem');
  });
  it('round-trips bytes locally and rejects corruption, traversal and symlinks', async () => {
    const { dir, storage } = await local(); const bytes = Buffer.from('controlled document'); const ref = await storage.put(bytes, 'text/plain'); const doc = { code: 'DOC-UNIT', fileSize: bytes.length, uploadMetadata: JSON.stringify(ref) };
    expect(await storage.read(doc)).toEqual(bytes);
    await fs.writeFile(ref.storagePath!, Buffer.from('tampered document!!'));
    await expect(storage.read(doc)).rejects.toThrow('integrity');
    await expect(storage.read({ code: 'DOC-UNIT', uploadMetadata: JSON.stringify({ storageType: 'filesystem', storagePath: '/etc/passwd' }) })).rejects.toThrow('outside');
    const external = path.join(dir, 'external'); await fs.writeFile(external, 'external'); const link = path.join(dir, 'link.dat'); await fs.symlink(external, link);
    await expect(storage.read({ code: 'DOC-UNIT', uploadMetadata: JSON.stringify({ storageType: 'filesystem', storagePath: link }) })).rejects.toThrow('reference');
    await storage.remove(doc); await storage.remove(doc);
  });
  it('retrieves durable bytes from a second application instance without local files', async () => {
    const fixture = cloud(); const first = new DocumentStorage(fixture.env, fixture.client); const bytes = Buffer.from('same private object across instances');
    const ref = await first.put(bytes, 'text/plain'); expect(ref.generation).toBe('101'); expect(ref.storagePath).toBeUndefined();
    const second = new DocumentStorage(fixture.env, fixture.client); const doc = { code: 'DOC-GCS', fileSize: bytes.length, uploadMetadata: JSON.stringify(ref) };
    expect(await second.read(doc)).toEqual(bytes);
    expect(fixture.calls.at(-1).options.generation).toBe('101');
    await second.remove(doc); expect(fixture.objects.size).toBe(0);
  });
  it('never reads a replacement generation or returns bytes with a wrong checksum', async () => {
    const fixture = cloud(); const storage = new DocumentStorage(fixture.env, fixture.client); const ref = await storage.put(Buffer.from('original'), 'text/plain'); const doc = { code: 'DOC-GCS', uploadMetadata: JSON.stringify(ref) };
    fixture.objects.get(ref.objectKey!)!.bytes = Buffer.from('modified');
    await expect(storage.read(doc)).rejects.toThrow('integrity');
    fixture.objects.get(ref.objectKey!)!.generation = '999';
    await expect(storage.read(doc)).rejects.toMatchObject({ httpStatus: 404 });
    await storage.remove(doc); expect(fixture.objects.get(ref.objectKey!)!.generation).toBe('999');
  });
  it('does not fall back to local storage after cloud failure and bounds upload size', async () => {
    const { dir } = await local(); const client: any = { bucket: () => ({ file: () => ({ save: async () => { throw new Error('cloud unavailable'); } }) }) };
    const storage = new DocumentStorage({ NODE_ENV: 'production', GCS_BUCKET_NAME: 'private-erp-documents', DOCUMENT_LOCAL_ROOT: dir }, client);
    await expect(storage.put(Buffer.from('private'), 'text/plain')).rejects.toThrow('cloud unavailable'); expect(await fs.readdir(dir)).toEqual([]);
    await expect(storage.put(Buffer.alloc(10 * 1024 * 1024 + 1), 'text/plain')).rejects.toMatchObject({ httpStatus: 413 });
  });
  it('reads legacy local metadata without inventing a cloud or placeholder URL', async () => {
    const { dir, storage } = await local(); await fs.writeFile(path.join(dir, 'DOC-LEGACY.dat'), 'legacy');
    expect(await storage.read({ code: 'DOC-LEGACY' })).toEqual(Buffer.from('legacy'));
    await expect(storage.read({ code: 'DOC-MISSING' })).rejects.toMatchObject({ httpStatus: 404 });
  });
});
