/** Destructive operations are limited to generated recovery DBs beside a disposable loopback CI DB. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {postgresConnection} from '../server/lib/postgres-connection';
import {gzipFile,restoreBackup} from './backup-db';
import {captureRecoveryInventory,compareRecoveryInventories} from '../server/services/recovery-verification';
import {DocumentStorage} from '../server/services/document-storage';
const run=promisify(execFile);
async function main() {
 const raw=process.env.NATIVE_TEST_POSTGRES_URL;
 if(!raw)throw new Error('NATIVE_TEST_POSTGRES_URL is required; configured application databases are excluded.');
 const connection=postgresConnection(raw);
 if(!['localhost','127.0.0.1','[::1]'].includes(connection.url.hostname)||!/^\/gcm_native_concurrency_[a-zA-Z0-9_]+$/.test(connection.url.pathname))throw new Error('Native recovery rehearsal requires the disposable loopback CI source database.');
 const require=createRequire(import.meta.url),{PrismaClient}=require(path.resolve('server/generated/prisma-postgres'));
 const source=new PrismaClient({datasources:{db:{url:raw}}});
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gcm-native-recovery-'));
 const names=['gcm_recovery_'+crypto.randomBytes(8).toString('hex'),'gcm_recovery_'+crypto.randomBytes(8).toString('hex')];
 const fixtureId=crypto.randomUUID();
 const clients:any[]=[];const created:string[]=[];
 try {
  const serverVersion=await source.$queryRawUnsafe("SHOW server_version_num");
  const clientVersion=await run("pg_dump",["--version"]);
  if(!clientVersion.stdout.includes(" "+Math.floor(Number(serverVersion[0].server_version_num)/10000)+"."))throw new Error("Native recovery rehearsal requires matching PostgreSQL client/server major versions.");
  // The preceding concurrency suite has stopped its app, leaving a frozen source fixture.
  if(await source.document.count())throw new Error('Native DB-only fixture unexpectedly contains document references; provide restored object mappings before combined acceptance.');
  const storage=new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:directory});
  const restoredStorage=new DocumentStorage({NODE_ENV:'test',DOCUMENT_LOCAL_ROOT:path.join(directory,'restored')});
  const bytes=crypto.randomBytes(512);
  const reference=await storage.put(bytes,'application/octet-stream');
  await source.$transaction([
    source.client.create({data:{id:fixtureId,code:fixtureId,name:'Disposable recovery owner'}}),
    source.document.create({data:{id:fixtureId,code:fixtureId,name:'Recovery sample',entityType:'CLIENT',entityId:fixtureId,
      fileSize:bytes.length,uploadMetadata:JSON.stringify(reference)}})
  ]);
  const expected=await captureRecoveryInventory(source,{storage,provider:"postgresql"});
  const dump=path.join(directory,'snapshot.sql');fs.closeSync(fs.openSync(dump,'wx',0o600));
  await run('pg_dump',['--clean','--if-exists','--no-owner','--no-privileges','--format=plain','-f',dump],{env:connection.env,timeout:120000,maxBuffer:1024*1024});
  const sqlBytes=fs.readFileSync(dump);const archive=path.join(directory,'snapshot.sql.gz');await gzipFile(dump,archive);
  for(const name of names){await source.$executeRawUnsafe(`CREATE DATABASE "${name}"`);created.push(name);}
  const target=(name:string)=>{const url=new URL(raw);url.pathname='/'+name;return url.toString();};
  const started=performance.now();await restoreBackup(archive,target(names[0]));
  const recovered=new PrismaClient({datasources:{db:{url:target(names[0])}}});clients.push(recovered);
  const sample=await source.document.findUniqueOrThrow({where:{id:fixtureId}});
  const restored=await restoredStorage.put(await storage.read(sample),'application/octet-stream');
  await storage.remove(sample);
  const actual=await captureRecoveryInventory(recovered,{storage:restoredStorage,restoredReferences:{[fixtureId]:restored},provider:"postgresql"}),comparison=compareRecoveryInventories(expected,actual);
  if(!comparison.passed)throw new Error('Native restored model data differs from its source snapshot.');
  let overwriteBlocked=false;try{await restoreBackup(archive,target(names[0]));}catch(e:any){overwriteBlocked=e.message.includes('COLLISION');}
  if(!overwriteBlocked)throw new Error('Existing recovery data was not protected.');
  const bad=path.join(directory,'invalid.sql');fs.writeFileSync(bad,Buffer.concat([sqlBytes,Buffer.from('\nSELECT recovery_missing_function_for_atomicity_check();\n')]),{mode:0o600});
  let failedRestore=false;try{await restoreBackup(bad,target(names[1]));}catch(e:any){failedRestore=e.message.includes('rolled back');}
  const failed=new PrismaClient({datasources:{db:{url:target(names[1])}}});clients.push(failed);
  const tables=await failed.$queryRawUnsafe("SELECT count(*)::int AS count FROM pg_tables WHERE schemaname='public'");
  if(!failedRestore||tables[0].count!==0)throw new Error('Failed native restore did not roll back atomically.');
  const result={passed:true,provider:'native-postgresql',tablesChecked:comparison.tablesChecked,modelDataAndBalancesMatch:true,existingTargetProtected:true,failedRestoreRolledBack:true,rehearsalElapsedMs:Math.round(performance.now()-started),documentRecovery:'ISOLATED_OBJECT_AND_OWNER_VERIFIED',documentsChecked:actual.documents.length,productionAcceptance:false};
  fs.mkdirSync('verification-artifacts',{recursive:true});fs.writeFileSync('verification-artifacts/native-recovery.json',JSON.stringify(result,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(result));
 }finally{for(const client of clients)await client.$disconnect();for(const name of created)await source.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`);await source.$transaction([
    source.document.deleteMany({where:{id:fixtureId,entityId:fixtureId}}),
    source.client.deleteMany({where:{id:fixtureId,code:fixtureId}})
  ]);await source.$disconnect();fs.rmSync(directory,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
