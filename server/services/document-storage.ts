import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { MAX_DOCUMENT_BYTES } from '../../src/lib/document-policy';

export const storageError = (message: string, httpStatus = 503) => Object.assign(new Error(message), { httpStatus });
export type StorageReference = { storageType: 'filesystem' | 'gcs'; sha256?: string; md5?: string; byteLength?: number; storagePath?: string; bucket?: string; objectKey?: string; generation?: string; deletionPending?: boolean; deletionRequestedAt?: string };
export function documentMetadata(doc: { uploadMetadata?: string | null }): StorageReference {
  if (!doc.uploadMetadata) return { storageType: 'filesystem' };
  try { const value = JSON.parse(doc.uploadMetadata); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid"); return value; } catch { throw storageError('Document storage metadata is invalid.'); }
}
export function deletionPending(doc: { uploadMetadata?: string | null }): boolean {
  try { return documentMetadata(doc).deletionPending === true; } catch { return false; }
}
export function documentStoragePolicy(env = process.env): 'filesystem' | 'gcs' {
  const production = env.NODE_ENV === 'production' && env.GCM_ALLOW_EPHEMERAL_PREVIEW !== 'true';
  const provider = env.DOCUMENT_STORAGE_PROVIDER || (production ? 'gcs' : 'filesystem');
  if (!['gcs', 'filesystem'].includes(provider) || (production && provider !== 'gcs')) throw storageError('Production documents require durable GCS storage.');
  if (provider === 'gcs' && (!env.GCS_BUCKET_NAME || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(env.GCS_BUCKET_NAME) || env.GCS_BUCKET_NAME === 'my-gcs-bucket-name')) throw storageError('Configure a valid document storage bucket.');
  return provider as 'filesystem' | 'gcs';
}
export class DocumentStorage {
  constructor(private env: NodeJS.ProcessEnv = process.env, private client?: any) {}
  private async cloud() {
    if (this.client) return this.client;
    const modName = '@google-cloud/storage';
    const mod: any = await import(modName);
    const StorageCtor = mod?.Storage || mod?.default?.Storage;
    if (!StorageCtor) throw storageError('GCS storage client package is not installed.');
    this.client = new StorageCtor({ retryOptions: { maxRetries: 2, totalTimeout: 30 } });
    return this.client;
  }
  private root() { return path.resolve(this.env.DOCUMENT_LOCAL_ROOT || path.join(process.cwd(), 'uploads', 'documents')); }
  private async localPath(ref: StorageReference, code: string) {
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(code)) throw storageError('Invalid document storage reference.');
    const root = this.root(); const target = path.resolve(ref.storagePath || path.join(root, `${code}.dat`));
    if (path.dirname(target) !== root || !target.endsWith('.dat')) throw storageError('Document file is outside its storage directory.');
    try {
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink() || path.dirname(await fs.realpath(target)) !== await fs.realpath(root)) throw storageError('Invalid document file reference.');
    } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    return target;
  }
  private async object(ref: StorageReference) {
    if (!ref.bucket || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(ref.bucket) || !/^documents\/[a-f0-9-]{36}\.dat$/.test(ref.objectKey || '') || !/^\d+$/.test(ref.generation || '')) throw storageError('Invalid durable document reference.');
    return (await this.cloud()).bucket(ref.bucket).file(ref.objectKey!, { generation: ref.generation, preconditionOpts: { ifGenerationMatch: ref.generation } });
  }
  async put(bytes: Buffer, contentType: string): Promise<StorageReference> {
    if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) throw storageError('Documents must contain 1 byte to 10 MiB.', 413);
    const provider = documentStoragePolicy(this.env);
    const ref: StorageReference = { storageType: provider, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), md5: crypto.createHash('md5').update(bytes).digest('hex'), byteLength: bytes.length };
    const key = crypto.randomUUID() + '.dat';
    if (provider === 'filesystem') {
      await fs.mkdir(this.root(), { recursive: true });
      ref.storagePath = path.join(this.root(), key);
      await fs.writeFile(ref.storagePath, bytes, { flag: 'wx', mode: 0o600 });
    } else {
      ref.bucket = this.env.GCS_BUCKET_NAME!; ref.objectKey = `documents/${key}`;
      const file = (await this.cloud()).bucket(ref.bucket).file(ref.objectKey);
      await file.save(bytes, { resumable: false, validation: 'crc32c', preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType, cacheControl: 'private, no-store', metadata: { sha256: ref.sha256! } } });
      try {
        // The upload response identifies the exact created version; do not replace it with a later version.
        const meta = file.metadata?.generation ? file.metadata : (await file.getMetadata())[0];
        if (meta.generation) ref.generation = String(meta.generation);
        if (!ref.generation || Number(meta.size) !== bytes.length || meta.metadata?.sha256 !== ref.sha256) throw storageError('Stored object metadata could not be verified.');
      } catch (error) {
        if (ref.generation) {
          try { await (await this.object(ref)).delete({ ignoreNotFound: true }); }
          catch { console.error('Unreferenced upload needs storage review.', { objectKey: ref.objectKey }); }
        } else console.error('Upload response could not be verified; inspect unreferenced objects.', { objectKey: ref.objectKey });
        throw error;
      }
    }
    return ref;
  }
  async read(doc: { code: string; fileSize?: number | null; uploadMetadata?: string | null }): Promise<Buffer> {
    const ref = documentMetadata(doc); let bytes: Buffer;
    const checkSize = (size: number) => {
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_DOCUMENT_BYTES) throw storageError('Document size is unsupported.', 413);
      if ((ref.byteLength !== undefined && size !== ref.byteLength) || (doc.fileSize != null && size !== doc.fileSize)) throw storageError('Document integrity verification failed.');
    };
    try {
      if (ref.storageType === 'gcs') {
        const file = await this.object(ref); const [meta] = await file.getMetadata(); if (String(meta.generation) !== ref.generation) throw storageError('Document generation verification failed.'); checkSize(Number(meta.size));
        [bytes] = await file.download({ validation: 'crc32c' });
      } else if (!ref.storageType || ref.storageType === 'filesystem') {
        const target = await this.localPath(ref, doc.code); checkSize((await fs.stat(target)).size); bytes = await fs.readFile(target);
      } else throw storageError('Unknown document storage provider.');
    } catch (error: any) {
      if (error.code === 'ENOENT' || error.code === 404) throw storageError('Document bytes are unavailable. Contact document control for recovery.', 404);
      throw error;
    }
    checkSize(bytes.length);
    if (ref.sha256 && crypto.createHash('sha256').update(bytes).digest('hex') !== ref.sha256) throw storageError('Document integrity verification failed.');
    return bytes;
  }
  async remove(doc: { code: string; uploadMetadata?: string | null }) {
    const ref = documentMetadata(doc);
    if (ref.storageType === 'gcs') await (await this.object(ref)).delete({ ignoreNotFound: true });
    else if (!ref.storageType || ref.storageType === 'filesystem') {
      try { await fs.unlink(await this.localPath(ref, doc.code)); } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    } else throw storageError('Unknown document storage provider.');
  }
}
export const documentStorage = new DocumentStorage();
