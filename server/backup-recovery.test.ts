import{beforeAll,afterAll,it,expect,vi}from'vitest';
const fixture=await vi.hoisted(async()=>{const{createIsolatedTestDatabase}=await import('./lib/test-isolated-database');return createIsolatedTestDatabase('backup-recovery');});
import fs from'node:fs';import os from'node:os';import path from'node:path';import crypto from'node:crypto';import zlib from'node:zlib';import{DatabaseSync}from'node:sqlite';import{PrismaClient}from'@prisma/client';
import{createSqliteSnapshot}from'./lib/sqlite-snapshot';import{gzipFile,restoreBackup,pruneOldBackups}from'../scripts/backup-db';import{verifyBackup}from'../scripts/verify-backup';import{DocumentStorage}from'./services/document-storage';import{captureRecoveryInventory,sealInventory,openInventory,compareRecoveryInventories}from'./services/recovery-verification';import{postgresConnection}from'./lib/postgres-connection';
const db=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL!}}});let root:string,original:string,restored:string,archive:string,inventoryFile:string,sourceInventory:any,doc:any;const key=crypto.randomBytes(32).toString('hex');
beforeAll(async()=>{
 root=fs.mkdtempSync(path.join(os.tmpdir(),'gcm-recovery-tests-'));original=path.join(root,'original-documents');restored=path.join(root,'restored-documents');fs.mkdirSync(restored,{mode:0o700});
 const p=await db.project.create({data:{code:'RECOVERY-PROJECT',title:'Restored project'}});await db.account.create({data:{code:'RECOVERY-ACCOUNT',name:'Snapshot balance',nameAr:'رصيد الاختبار',type:'ASSET',category:'CASH',balance:100}});
 const storage=new DocumentStorage({NODE_ENV:'test',DOCUMENT_STORAGE_PROVIDER:'filesystem',DOCUMENT_LOCAL_ROOT:original});const ref=await storage.put(Buffer.from('preserved signed site specification'),'text/plain');
 doc=await db.document.create({data:{code:'RECOVERY-DOCUMENT',name:'Site specification',entityType:'Project',entityId:p.id,projectId:p.id,fileSize:ref.byteLength,fileType:'text/plain',uploadMetadata:JSON.stringify(ref)}});
 const snapshot=path.join(root,'snapshot.db');await createSqliteSnapshot(process.env.DATABASE_URL!.replace(/^file:/,'').split('?')[0],snapshot);
 const frozen=new PrismaClient({datasources:{db:{url:'file:'+snapshot}}});try{sourceInventory=await captureRecoveryInventory(frozen,{storage});}finally{await frozen.$disconnect();}
 inventoryFile=path.join(root,'inventory.json');fs.writeFileSync(inventoryFile,JSON.stringify(sealInventory(sourceInventory,key)),{mode:0o600});archive=path.join(root,'snapshot.db.gz');await gzipFile(snapshot,archive);
 fs.copyFileSync(ref.storagePath!,path.join(restored,path.basename(ref.storagePath!)));fs.rmSync(original,{recursive:true,force:true});
},60000);
afterAll(async()=>{await db.$disconnect();fixture.cleanup();fs.rmSync(root,{recursive:true,force:true});});
it('captures committed WAL rows without checkpointing or closing the active writer',async()=>{
 const source=path.join(root,'wal-source.db'),snapshot=path.join(root,"wal' snapshot.db"),writer=new DatabaseSync(source);writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE Cash(id TEXT PRIMARY KEY, amount INTEGER); INSERT INTO Cash VALUES (\'committed\',350);');
 try{expect(fs.statSync(source+'-wal').size).toBeGreaterThan(0);await createSqliteSnapshot(source,snapshot);const recovered=new DatabaseSync(snapshot,{readOnly:true});try{expect(recovered.prepare('SELECT amount FROM Cash').get()!.amount).toBe(350);expect(recovered.prepare('PRAGMA integrity_check').get()!.integrity_check).toBe('ok');}finally{recovered.close();}await expect(createSqliteSnapshot(source,snapshot)).rejects.toThrow();}finally{writer.close();}
});
it('publishes concurrent archives exclusively and preserves sources/previous archives on failure',async()=>{
 const a=path.join(root,'gzip-a'),b=path.join(root,'gzip-b'),target=path.join(root,'exclusive.db.gz');fs.writeFileSync(a,'first snapshot');fs.writeFileSync(b,'second snapshot');const results=await Promise.allSettled([gzipFile(a,target,false),gzipFile(b,target,false)]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(['first snapshot','second snapshot']).toContain(zlib.gunzipSync(fs.readFileSync(target)).toString());expect(fs.existsSync(a)&&fs.existsSync(b)).toBe(true);expect(fs.readdirSync(root).filter(n=>n.includes('.partial-'))).toHaveLength(0);expect(fs.statSync(target).mode&0o077).toBe(0);
});
it('restores only into a new file and rejects live aliases, symlinks and non-recovery PostgreSQL names',async()=>{
 const target=path.join(root,'restored.db');const result=await restoreBackup(archive,target);expect(result.success).toBe(true);const before=fs.readFileSync(target);await expect(restoreBackup(archive,'file:'+target)).rejects.toThrow('COLLISION');const link=path.join(root,'alias.db');fs.symlinkSync(target,link);await expect(restoreBackup(archive,link)).rejects.toThrow('COLLISION');expect(fs.readFileSync(target).equals(before)).toBe(true);
 const sql=path.join(root,'unrestored.sql');fs.writeFileSync(sql,'-- PostgreSQL database dump\nCREATE TABLE sample(id TEXT);');await expect(restoreBackup(sql,'postgresql://operator:private@localhost/app')).rejects.toThrow('ISOLATED_RESTORE');await expect(verifyBackup(sql)).rejects.toThrow('NATIVE_RESTORE_REQUIRED');
});
it('verifies all actual tables and copied document bytes against a signed snapshot inventory after originals disappear',async()=>{
 expect(fs.existsSync(original)).toBe(false);expect(Object.keys(sourceInventory.tables)).toHaveLength(115);
 await expect(verifyBackup(archive,{documentRoot:restored,inventoryFile,manifestKey:key})).resolves.toBe(true);
 await expect(verifyBackup(archive)).rejects.toThrow('RESTORED_DOCUMENTS_REQUIRED');
 const tampered=JSON.parse(fs.readFileSync(inventoryFile,'utf8'));tampered.inventory.tables.Account.rows++;expect(()=>openInventory(tampered,key)).toThrow('authentication');
});
it('fails closed for missing or corrupt document bytes, invalid metadata and orphaned ownership',async()=>{
 const ref=JSON.parse(doc.uploadMetadata),file=path.join(restored,path.basename(ref.storagePath)),bytes=fs.readFileSync(file);fs.unlinkSync(file);
 try{await expect(verifyBackup(archive,{documentRoot:restored,inventoryFile,manifestKey:key})).rejects.toThrow('unavailable');fs.writeFileSync(file,Buffer.alloc(bytes.length,0));await expect(verifyBackup(archive,{documentRoot:restored,inventoryFile,manifestKey:key})).rejects.toThrow('integrity');}finally{fs.writeFileSync(file,bytes);}
 await db.document.update({where:{id:doc.id},data:{entityId:'missing-owner'}});try{await expect(captureRecoveryInventory(db,{storage:new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:restored})})).rejects.toThrow('Missing document owner');}finally{await db.document.update({where:{id:doc.id},data:{entityId:doc.entityId}});}
});
it('detects changed financial values even when every table row count is unchanged',async()=>{
 const target=path.join(root,'financial-restore.db');await restoreBackup(archive,target);const recovery=new PrismaClient({datasources:{db:{url:'file:'+target}}});try{await recovery.account.update({where:{code:'RECOVERY-ACCOUNT'},data:{balance:350}});const ref=JSON.parse(doc.uploadMetadata),mapped={...ref,storagePath:path.join(restored,path.basename(ref.storagePath))};const actual=await captureRecoveryInventory(recovery,{storage:new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:restored}),restoredReferences:{[doc.id]:mapped}});expect(actual.tables.Account.rows).toBe(sourceInventory.tables.Account.rows);const comparison=compareRecoveryInventories(sourceInventory,actual);expect(comparison.passed).toBe(false);expect(comparison.changedTables).toContain('Account');}finally{await recovery.$disconnect();}
});
it('keeps credentials out of process arguments and skips symlinks/partial files during retention',()=>{
 const connection=postgresConnection('postgresql://recovery:private%40password@127.0.0.1:5432/gcm_recovery_fixture?sslmode=require&schema=public');expect(connection.env.PGPASSWORD).toBe('private@password');expect(connection.env.PGSSLMODE).toBe('require');expect(()=>postgresConnection('postgresql://user:secret@localhost/db?host=production')).toThrow('Unsupported');
 const dir=path.join(root,'retention');fs.mkdirSync(dir);const old=path.join(dir,'gcm-erp-backup-old.db.gz'),secret=path.join(root,'keep-me');fs.writeFileSync(old,'old');fs.utimesSync(old,0,0);fs.writeFileSync(secret,'preserve');fs.symlinkSync(secret,path.join(dir,'gcm-erp-backup-link.db.gz'));fs.writeFileSync(path.join(dir,'gcm-erp-backup-in-progress.db.gz.partial'),'retain');expect(pruneOldBackups(dir).pruned).toEqual(['gcm-erp-backup-old.db.gz']);expect(fs.readFileSync(secret,'utf8')).toBe('preserve');expect(()=>pruneOldBackups(dir,0)).toThrow('positive');
});
it('rejects a forged SQLite header and invalid document metadata; records pending deletions without claiming their bytes exist',async()=>{
 const fake=path.join(root,'fake.db');fs.writeFileSync(fake,Buffer.concat([Buffer.from('SQLite format 3\0'),Buffer.alloc(256)]));await expect(verifyBackup(fake)).rejects.toThrow();
 await db.document.update({where:{id:doc.id},data:{uploadMetadata:'{invalid'}});
 try{await expect(captureRecoveryInventory(db,{storage:new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:restored})})).rejects.toThrow('metadata');}
 finally{await db.document.update({where:{id:doc.id},data:{uploadMetadata:doc.uploadMetadata}});}
 const ref=JSON.parse(doc.uploadMetadata);await db.document.update({where:{id:doc.id},data:{uploadMetadata:JSON.stringify({...ref,deletionPending:true}),entityId:'already-deleted-owner',projectId:null}});
 try{const pending=await captureRecoveryInventory(db,{storage:new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:restored})});expect(pending.documents).toHaveLength(1);expect(pending.documents[0].state).toBe('DELETION_PENDING');expect(pending.documents[0].bytes).toBe(0);expect(pending.tables.Document.rows).toBe(1);}
 finally{await db.document.update({where:{id:doc.id},data:{uploadMetadata:doc.uploadMetadata,entityId:doc.entityId,projectId:doc.projectId}});}
});
it('covers legacy columns outside the ORM and detects schema/index changes',async()=>{
 const target=path.join(root,'legacy-column-restore.db');await restoreBackup(archive,target);const recovery=new PrismaClient({datasources:{db:{url:'file:'+target}}});
 try{await recovery.$executeRawUnsafe('ALTER TABLE "Account" ADD COLUMN "legacyRecoveryNote" TEXT');const ref=JSON.parse(doc.uploadMetadata),mapped={...ref,storagePath:path.join(restored,path.basename(ref.storagePath))},options={storage:new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:restored}),restoredReferences:{[doc.id]:mapped}};
  const before=await captureRecoveryInventory(recovery,options);await recovery.$executeRawUnsafe('UPDATE "Account" SET "legacyRecoveryNote"=? WHERE code=?','preserved legacy accounting context','RECOVERY-ACCOUNT');const changed=await captureRecoveryInventory(recovery,options);const comparison=compareRecoveryInventories(before,changed);expect(comparison.schemaMatches).toBe(true);expect(comparison.changedTables).toEqual(['Account']);
  await recovery.$executeRawUnsafe('CREATE INDEX recovery_account_index ON "Account"(balance)');const schemaChanged=await captureRecoveryInventory(recovery,options);expect(compareRecoveryInventories(changed,schemaChanged).schemaMatches).toBe(false);
 }finally{await recovery.$disconnect();}
});
