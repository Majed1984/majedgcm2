/** Inspect actual restored SQLite rows and document bytes. PostgreSQL dumps require a native restore. */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {PrismaClient} from '@prisma/client';
import {stageRecoveryArchive,checkSqliteIntegrity} from '../server/lib/recovery-archive';
import {DocumentStorage,StorageReference,deletionPending} from '../server/services/document-storage';
import {captureRecoveryInventory,sealInventory,openInventory,compareRecoveryInventories,RecoveryInventory} from '../server/services/recovery-verification';
export interface BackupVerificationOptions {documentRoot?:string;restoredReferences?:Record<string,StorageReference>;inventoryFile?:string;writeInventoryFile?:string;manifestKey?:string;}
export async function verifyBackup(targetPath?:string,options:BackupVerificationOptions={}):Promise<boolean> {
 if(!targetPath)throw new Error('An explicit backup archive is required; a recent filename is not proof of a valid recovery point.');
 const staged=await stageRecoveryArchive(targetPath);
 let db:PrismaClient|undefined;
 try {
  if(staged.format!=='sqlite')throw new Error('NATIVE_RESTORE_REQUIRED: Restore the PostgreSQL dump into an empty isolated recovery database and run native table/digest and document recovery verification. A SQL header is not data parity.');
  await checkSqliteIntegrity(staged.file);
  db=new PrismaClient({datasources:{db:{url:`file:${staged.file}?connection_limit=1`}}});
  let active=0,lastDoc:string|undefined;
  while(true){const page=await db.document.findMany({take:100,select:{id:true,uploadMetadata:true},orderBy:{id:'asc'},...(lastDoc?{where:{id:{gt:lastDoc}}}:{})});if(!page.length)break;active+=page.filter(d=>!deletionPending(d)).length;lastDoc=page.at(-1)!.id;}
  if(active>0&&!options.documentRoot&&!options.restoredReferences)throw new Error('RESTORED_DOCUMENTS_REQUIRED: Provide a restored document directory or explicit generation-bound restored references.');
  let references=options.restoredReferences;
  if(options.documentRoot) {
   const root=fs.realpathSync(options.documentRoot);
   references={...references};let last:string|undefined;
   while(true){const docs=await db.document.findMany({take:100,orderBy:{id:'asc'},...(last?{where:{id:{gt:last}}}:{})});if(!docs.length)break;
    for(const doc of docs){if(references[doc.id])continue;let ref:any;try{ref=JSON.parse(doc.uploadMetadata||'{}');}catch{throw new Error('Invalid document metadata.');}if(ref.deletionPending)continue;
     if(ref.storageType!=='filesystem'||typeof ref.storagePath!=='string'||!/^[-a-zA-Z0-9_]+\.dat$/.test(path.basename(ref.storagePath)))throw new Error('Non-local documents require explicit restored-generation mappings.');
     references[doc.id]={...ref,storagePath:path.join(root,path.basename(ref.storagePath))};}
    last=docs.at(-1)!.id;
   }
  }
  const actual=await captureRecoveryInventory(db,{storage:new DocumentStorage({...process.env,NODE_ENV:'test',DOCUMENT_STORAGE_PROVIDER:'filesystem',DOCUMENT_LOCAL_ROOT:options.documentRoot?fs.realpathSync(options.documentRoot):path.dirname(staged.file)}),restoredReferences:references});
  let comparison:ReturnType<typeof compareRecoveryInventories>|undefined;
  if(options.inventoryFile){const expected=openInventory(JSON.parse(fs.readFileSync(options.inventoryFile,'utf8')),options.manifestKey||'');comparison=compareRecoveryInventories(expected,actual);if(!comparison.passed){console.error(JSON.stringify({archiveVerified:false,...comparison}));return false;}}
  if(options.writeInventoryFile){const sealed=sealInventory(actual,options.manifestKey||'');fs.writeFileSync(options.writeInventoryFile,JSON.stringify(sealed,null,2)+'\n',{flag:'wx',mode:0o600});}
  console.log(JSON.stringify({archiveVerified:true,sourceParity:comparison?'VERIFIED_AGAINST_AUTHENTICATED_INVENTORY':'NOT_EVALUATED',tablesChecked:Object.keys(actual.tables).length,rowsChecked:Object.values(actual.tables).reduce((s,t)=>s+t.rows,0),documentsChecked:actual.documents.filter(d=>d.state==='ACTIVE').length,pendingDeletions:actual.documents.filter(d=>d.state==='DELETION_PENDING').length,snapshotSha256:staged.sha256,productionAcceptance:false}));return true;
 }finally{await db?.$disconnect();staged.cleanup();}
}
if(['verify-backup.ts','verify-backup.js'].includes(path.basename(process.argv[1]||''))) {
 let parsed:ReturnType<typeof parseArgs>;
 try{parsed=parseArgs({options:{archive:{type:'string'},file:{type:'string'},path:{type:'string'},'document-root':{type:'string'},'object-map':{type:'string'},inventory:{type:'string'},'write-inventory':{type:'string'},help:{type:'boolean'}},allowPositionals:true,strict:true});}
 catch{console.error('Invalid verification arguments. Use --help for supported options.');process.exit(1);}
 const v=parsed.values as Record<string,string|boolean|undefined>;
 if(v.help){console.log('verify-backup --archive /absolute/backup.db.gz [--document-root /isolated/documents] [--object-map /private/restored-references.json] [--inventory /private/signed.json | --write-inventory /private/signed.json]. Set RECOVERY_MANIFEST_KEY in the secret environment for inventory authentication. PostgreSQL SQL archives require a native isolated restore.');process.exit(0);}
 if(parsed.positionals.length>1){console.error('Specify exactly one archive.');process.exit(1);}
 let refs:Record<string,StorageReference>|undefined;
 try {if(v['object-map'])refs=JSON.parse(fs.readFileSync(String(v['object-map']),'utf8'));}
 catch{console.error('Invalid restored object-map file.');process.exit(1);}
 verifyBackup(String(v.archive||v.file||v.path||parsed.positionals[0]||''),{documentRoot:v['document-root'] as string,restoredReferences:refs,inventoryFile:v.inventory as string,writeInventoryFile:v['write-inventory'] as string,manifestKey:process.env.RECOVERY_MANIFEST_KEY}).then(ok=>{process.exitCode=ok?0:1;}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
