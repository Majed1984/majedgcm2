/** Copy legacy bytes to private GCS. Dry-run by default; never deletes the original file. */
import { pathToFileURL } from 'node:url';
import { prisma, withSerializableTransaction, logAudit } from '../server/utils';
import { DocumentStorage, documentMetadata, deletionPending, documentStoragePolicy } from '../server/services/document-storage';

export async function migrateDocumentStorage(apply = false) {
  if (apply && documentStoragePolicy() !== 'gcs') throw new Error('Apply requires DOCUMENT_STORAGE_PROVIDER=gcs and a valid GCS_BUCKET_NAME.');
  const storage = new DocumentStorage();
  const result = { mode: apply ? 'apply' : 'dry-run', eligible: 0, migrated: 0, missingOrFailed: 0, alreadyDurable: 0 };
  let cursor: string | undefined;
  while (true) {
    const docs = await prisma.document.findMany({ take: 100, orderBy: { id: 'asc' }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (!docs.length) break;
    for (const doc of docs) {
      let staged: any;
      try {
        if (deletionPending(doc)) continue;
        if (documentMetadata(doc).storageType === 'gcs') { result.alreadyDurable++; continue; }
        const bytes = await storage.read(doc); result.eligible++;
        if (!apply) continue;
        staged = await storage.put(bytes, doc.fileType || 'application/octet-stream');
        await withSerializableTransaction(async tx => {
          const claim = await tx.document.updateMany({ where: { id: doc.id, uploadMetadata: doc.uploadMetadata }, data: { uploadMetadata: JSON.stringify(staged), url: `/api/documents/${doc.id}/download?raw=true`, signedUrl: `/api/documents/${doc.id}/download?raw=true` } });
          if (claim.count !== 1) throw new Error('Document changed during migration.');
          await logAudit('STORAGE_MIGRATED', 'Document', doc.id, `Legacy bytes copied to durable storage for ${doc.code}; original file retained`, {id:'DOCUMENT_STORAGE_MIGRATION',name:'Storage migration'}, tx);
        });
        staged = undefined; result.migrated++;
      } catch {
        if (staged) {
          try { await storage.remove({ code: doc.code, uploadMetadata: JSON.stringify(staged) }); }
          catch { console.error(`Unreferenced object cleanup required for ${doc.code}.`); }
        }
        result.missingOrFailed++;
        console.error(`Document ${doc.code} requires storage review; original metadata and bytes were retained.`);
      }
    }
    cursor = docs.at(-1)!.id;
  }
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrateDocumentStorage(process.argv.includes('--apply')).then(result => {
    console.log(JSON.stringify(result)); if (result.missingOrFailed) process.exitCode = 1;
  }).catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
}
