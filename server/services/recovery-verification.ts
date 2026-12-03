import crypto from 'node:crypto';
import {Prisma} from '@prisma/client';
import {DocumentStorage, documentMetadata, deletionPending, StorageReference} from './document-storage';

export interface RecoveryInventory {
 version: 1;
 createdAt: string;
 schemaSha256: string;
 tables: Record<string,{rows:number;sha256:string}>;
 documents: {id:string;ownerSha256:string;referenceSha256:string;sha256:string;bytes:number;state:'ACTIVE'|'DELETION_PENDING'}[];
}
export function canonical(value:any):string {
 if(value instanceof Date)return JSON.stringify({date:value.toISOString()});
 if(typeof value==='bigint')return JSON.stringify({bigint:value.toString()});
 if(Buffer.isBuffer(value)||value instanceof Uint8Array)return JSON.stringify({bytes:Buffer.from(value).toString('base64')});
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
const sha=(value:any)=>crypto.createHash('sha256').update(canonical(value)).digest('hex');
const owners:Record<string,string>={project:'Project',milestone:'Milestone',stage:'Stage',worker:'Worker',employee:'Worker',personnel:'Worker',equipment:'Equipment',fleet:'Equipment',contract:'Contract',client:'Client',customer:'Client',invoice:'FinanceInvoice',financeinvoice:'FinanceInvoice',vendorbill:'VendorBill',purchaseorder:'PurchaseOrder',rfq:'Rfq',proposal:'Proposal',manpowerrequirement:'ManpowerRequirement'};
const models=Prisma.dmmf.datamodel.models;
export const schemaFingerprint=()=>sha(models.map(m=>({name:m.name,fields:m.fields.filter(f=>f.kind!=='object').map(f=>({name:f.name,type:f.type,required:f.isRequired,list:f.isList}))})));
export type RestoredDocumentMap=Record<string,StorageReference>;
export interface RecoveryReadOptions {
 storage: DocumentStorage;
 provider?: "sqlite"|"postgresql";
 /** Overrides are reads of an isolated restored copy; they do not rewrite DB ownership or metadata. */
 restoredReferences?: RestoredDocumentMap;
}
/** Call with a frozen snapshot / isolated recovery database, never an active application connection. */
export async function captureRecoveryInventory(db:any, options:RecoveryReadOptions):Promise<RecoveryInventory> {
 const provider=options.provider||'sqlite';
 let catalog:any,tableNames:string[];
 if(provider==='sqlite'){
  catalog=await db.$queryRawUnsafe("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name");tableNames=catalog.filter((r:any)=>r.type==='table').map((r:any)=>r.name);
 }else{
  const columns=await db.$queryRawUnsafe("SELECT table_name,column_name,ordinal_position,data_type,udt_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position");
  const indexes=await db.$queryRawUnsafe("SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname");
  const constraints=await db.$queryRawUnsafe("SELECT c.relname AS table_name,k.conname,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname,k.conname");
  const triggers=await db.$queryRawUnsafe("SELECT c.relname AS table_name,t.tgname,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY c.relname,t.tgname");
  tableNames=(await db.$queryRawUnsafe("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).map((r:any)=>r.tablename);catalog={columns,indexes,constraints,triggers};
 }
 const supported=new Set(models.map(m=>m.dbName||m.name));
 if(tableNames.some(t=>!supported.has(t)&&t!=='_prisma_migrations'))throw new Error('Recovery inventory found non-model tables requiring an explicit reviewed handler.');
 const result:RecoveryInventory={version:1,createdAt:new Date().toISOString(),schemaSha256:sha({modelSchema:schemaFingerprint(),catalog}),tables:{},documents:[]};
 if(tableNames.includes('_prisma_migrations')){const history=await db.$queryRawUnsafe('SELECT * FROM "_prisma_migrations" ORDER BY id');result.tables._prisma_migrations={rows:history.length,sha256:sha(history)};}
 for(const model of models) {
  const keys=model.fields.filter(f=>f.isId).map(f=>f.name);
  if(keys.length!==1)throw new Error(`Recovery inventory requires a reviewed cursor for ${model.name}.`);
  const key=model.fields.find(f=>f.name===keys[0])!.dbName||keys[0],table=model.dbName||model.name;
  if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)||!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table))throw new Error('Recovery inventory requires reviewed SQL identifiers.');
  const hash=crypto.createHash('sha256');let count=0,last:any;
  while(true) {
   // Read every physical column, including legacy columns absent from the current ORM model.
   const rows=await db.$queryRawUnsafe(`SELECT * FROM "${table}"${last===undefined?'':` WHERE "${key}" > ${provider==='postgresql'?'$1':'?'}`} ORDER BY "${key}" ASC LIMIT 250`,...(last===undefined?[]:[last]));
   if(!rows.length)break;
   for(const row of rows){hash.update(canonical(row)+'\n');count++;}
   last=rows.at(-1)[key];
  }
  result.tables[model.name]={rows:count,sha256:hash.digest('hex')};
 }
 const resolvedOwners=new Set<string>();let last:string|undefined;
 while(true) {
  const docs=await db.document.findMany({take:100,orderBy:{id:'asc'},...(last?{where:{id:{gt:last}}}:{})});
  if(!docs.length)break;
  for(const doc of docs) {
   const ref=documentMetadata(doc),owner={entityType:doc.entityType,entityId:doc.entityId,projectId:doc.projectId},ownerKey=canonical(owner);
   const pending=deletionPending(doc);
   if(!pending&&!resolvedOwners.has(ownerKey)) {
    const modelName=owners[String(doc.entityType||'').replace(/[\s_-]/g,'').toLowerCase()];
    const model=models.find(m=>m.name===modelName);
    if(!model||!doc.entityId)throw new Error(`Unresolved document ownership: ${doc.id}.`);
    const where={OR:[{id:doc.entityId},...(model.fields.some(f=>f.name==='code')?[{code:doc.entityId}]:[])]};
    const select=modelName==='Stage'?{id:true,milestone:{select:{projectId:true}}}:modelName==='Milestone'?{id:true,projectId:true}:{id:true};
    const resolved=await db[modelName![0].toLowerCase()+modelName!.slice(1)].findFirst({where,select});
    if(!resolved)throw new Error(`Missing document owner: ${doc.id}.`);
    const ownerProject=modelName==='Project'?resolved.id:modelName==='Stage'?resolved.milestone?.projectId:modelName==='Milestone'?resolved.projectId:null;
    if(ownerProject&&ownerProject!==doc.projectId)throw new Error(`Conflicting document project ownership: ${doc.id}.`);
    resolvedOwners.add(ownerKey);
   }
   if(pending){result.documents.push({id:doc.id,ownerSha256:sha(owner),referenceSha256:sha(ref),sha256:'',bytes:0,state:'DELETION_PENDING'});continue;}
   if(!/^[a-f0-9]{64}$/.test(ref.sha256||'')||!Number.isSafeInteger(ref.byteLength)||Number(ref.byteLength)<1)throw new Error(`Document requires checksum/size migration before recovery acceptance: ${doc.id}.`);
   const mapped=options.restoredReferences?.[doc.id];
   if(mapped&&(mapped.sha256!==ref.sha256||mapped.byteLength!==ref.byteLength))throw new Error(`Restored reference changes expected document integrity: ${doc.id}.`);
   const bytes=await options.storage.read({...doc,uploadMetadata:JSON.stringify(mapped||ref)});
   result.documents.push({id:doc.id,ownerSha256:sha(owner),referenceSha256:sha(ref),sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,state:'ACTIVE'});
  }
  last=docs.at(-1).id;
 }
 return result;
}
function signingKey(key:string){
 if(!/^[a-fA-F0-9]{64}$/.test(key)||new Set(key.toLowerCase()).size<10||key===process.env.JWT_SECRET||key===process.env.MFA_ENCRYPTION_KEY)throw new Error('RECOVERY_MANIFEST_KEY must be an independent random 32-byte hex secret.');
 return Buffer.from(key,'hex');
}
export function sealInventory(inventory:RecoveryInventory,key:string) {
 return {inventory,hmacSha256:crypto.createHmac('sha256',signingKey(key)).update('gcm-recovery-inventory:v1\0').update(canonical(inventory)).digest('hex')};
}
export function openInventory(sealed:any,key:string):RecoveryInventory {
 if(!sealed?.inventory||sealed.inventory.version!==1||!/^[a-f0-9]{64}$/.test(sealed.hmacSha256||''))throw new Error('Invalid recovery inventory envelope.');
 const expected=sealInventory(sealed.inventory,key).hmacSha256;
 if(!crypto.timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(sealed.hmacSha256,'hex')))throw new Error('Recovery inventory authentication failed.');
 return sealed.inventory;
}
export function compareRecoveryInventories(expected:RecoveryInventory,actual:RecoveryInventory) {
 const changedTables=[...new Set([...Object.keys(expected.tables),...Object.keys(actual.tables)])].filter(k=>canonical(expected.tables[k])!==canonical(actual.tables[k]));
 const documentsMatch=canonical(expected.documents)!==canonical(actual.documents)?false:true;
 return {passed:expected.schemaSha256===actual.schemaSha256&&changedTables.length===0&&documentsMatch,changedTables,documentsMatch,schemaMatches:expected.schemaSha256===actual.schemaSha256,tablesChecked:Object.keys(actual.tables).length,documentsChecked:actual.documents.filter(d=>d.state==='ACTIVE').length,pendingDeletions:actual.documents.filter(d=>d.state==='DELETION_PENDING').length};
}
