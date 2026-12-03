/** Consistent live SQLite snapshots; raw .db copies omit uncheckpointed WAL transactions. */
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
export async function createSqliteSnapshot(source: string, destination: string): Promise<void> {
 const original=fs.realpathSync(source),target=path.resolve(destination);
 if(!fs.statSync(original).isFile())throw new Error('SQLite snapshot source must be an existing regular file.');
 fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
 const fd=fs.openSync(target,'wx',0o600);fs.closeSync(fd);
 const db=new PrismaClient({datasources:{db:{url:`file:${original}?connection_limit=1`}}});
 try {
  await db.$queryRawUnsafe('PRAGMA busy_timeout = 15000');
  await db.$executeRawUnsafe('VACUUM INTO ?',target);
  const file=fs.openSync(target,'r');try{fs.fsyncSync(file);}finally{fs.closeSync(file);}
 }catch(error){fs.rmSync(target,{force:true});throw error;}finally{await db.$disconnect();}
}
