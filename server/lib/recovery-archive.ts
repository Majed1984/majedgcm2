import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
/** Staging is private and streamed: archive size does not set the process's heap requirement. */
export async function stageRecoveryArchive(archive:string) {
 if(!archive||(/^[a-z][a-z0-9+.-]*:/i.test(archive)&&!(process.platform==='win32'&&/^[a-z]:[\\/]/i.test(archive))))throw new Error('A local archive path is required; connection URLs are not backup archives.');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gcm-recovery-archive-')),file=path.join(dir,'database.snapshot');
 const hash=crypto.createHash('sha256');let bytes=0;
 try {
  const meter=new Transform({transform(chunk,_encoding,done){bytes+=chunk.length;hash.update(chunk);done(null,chunk);}});
  const output=fs.createWriteStream(file,{flags:'wx',mode:0o600});
  if(archive.endsWith('.gz'))await pipeline(fs.createReadStream(archive),zlib.createGunzip(),meter,output);
  else await pipeline(fs.createReadStream(archive),meter,output);
  const fd=fs.openSync(file,'r'),prefix=Buffer.alloc(Math.min(bytes,4096));try{fs.readSync(fd,prefix);}finally{fs.closeSync(fd);}
  const format=prefix.subarray(0,16).toString().startsWith('SQLite format 3\0')?'sqlite':prefix.toString().includes('PostgreSQL database dump')?'postgresql':null;
  if(!format)throw new Error('Unsupported or invalid database archive.');
  return {file,format,bytes,sha256:hash.digest('hex'),cleanup:()=>fs.rmSync(dir,{recursive:true,force:true})};
 }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
}
export async function checkSqliteIntegrity(file:string) {
 const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(file,{readOnly:true});
 try {
  const integrity=db.prepare('PRAGMA integrity_check').all();
  if(integrity.length!==1||integrity[0].integrity_check!=='ok')throw new Error('SQLite archive integrity check failed.');
  if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('SQLite archive has foreign-key violations.');
 }finally{db.close();}
}
