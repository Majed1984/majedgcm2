/**
 * Database Backup & Disaster Recovery Automation Script
 * 
 * Supports:
 * - PostgreSQL (Production): Executes pg_dump with --clean --if-exists --no-owner --no-privileges --format=plain
 *   and streams output into an automated Gzip-compressed archive (.sql.gz).
 * - SQLite (Development Fallback): Captures a consistent SQLite snapshot and compresses into an automated Gzip archive (.db.gz).
 * - Automated 30-Day Retention Policy: Prunes backups older than 30 days to prevent disk bloat.
 * - Off-Site Cloud Storage Sync: Streams backup archives to Google Cloud Storage (GCS) or S3-compatible
 *   storage and validates remote MD5 / SHA-256 checksum parity.
 * 
 * Usage:
 *   npm run backup-db
 *   npm run backup-db -- --cloud
 */

import 'dotenv/config';
import {stageRecoveryArchive,checkSqliteIntegrity} from '../server/lib/recovery-archive';
import {postgresConnection} from '../server/lib/postgres-connection';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createSqliteSnapshot} from '../server/lib/sqlite-snapshot';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { pipeline } from 'stream/promises';
import axios from 'axios';

function getTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const hours = pad(now.getHours());
  const minutes = pad(now.getMinutes());
  const seconds = pad(now.getSeconds());
  return `${year}-${month}-${day}-${hours}${minutes}${seconds}`;
}

/**
 * Calculates MD5 hex checksum of a local file
 */
export function calculateFileMd5(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('md5').update(buffer).digest('hex');
}

/**
 * Calculates SHA-256 hash of a local file
 */
export function calculateFileSha256(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Prunes backup files older than retentionDays (default: 30 days)
 */
export function pruneOldBackups(backupsDir: string, retentionDays: number = 30): { pruned: string[]; retained: string[] } {
  if(!Number.isFinite(retentionDays)||retentionDays<=0)throw new Error("Retention must be a positive number of days.");
  const now = Date.now();
  const maxAgeMs = retentionDays * 24 * 60 * 60 * 1000;
  const pruned: string[] = [];
  const retained: string[] = [];

  if (!fs.existsSync(backupsDir)) {
    return { pruned, retained };
  }

  const files = fs.readdirSync(backupsDir);
  for (const file of files) {
    if (!/^gcm-erp-backup-.*\.(db|sql)(\.gz)?$/.test(file)) continue;
    const filePath = path.join(backupsDir, file);
    try {
      const stats = fs.lstatSync(filePath);
      if(!stats.isFile()||stats.isSymbolicLink())continue;
      const ageMs = now - stats.mtimeMs;
      if (ageMs > maxAgeMs) {
        fs.unlinkSync(filePath);
        pruned.push(file);
      } else {
        retained.push(file);
      }
    } catch (e) {
      console.warn(`Could not evaluate file ${file} for pruning:`, e);
    }
  }

  return { pruned, retained };
}

/**
 * Gzips a source file to target destination and removes original if removeOriginal is true
 */
export async function gzipFile(sourcePath: string, targetGzPath: string, removeOriginal: boolean = true): Promise<void> {
  const temporary=`${targetGzPath}.partial-${crypto.randomUUID()}`;
  try {
    await pipeline(fs.createReadStream(sourcePath),zlib.createGzip({level:9}),fs.createWriteStream(temporary,{flags:'wx',mode:0o600}));
    const fd=fs.openSync(temporary,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    // Publish atomically without replacing an existing archive, including concurrent backups.
    fs.linkSync(temporary,targetGzPath);
    if(removeOriginal)fs.unlinkSync(sourcePath);
  }finally{fs.rmSync(temporary,{force:true});}
}

/**
 * Off-site cloud disaster recovery synchronization.
 * Never reports success without transferring the file and independently verifying the stored object.
 * Never derives remoteMd5 by copying localMd5.
 */
export async function uploadToCloudStorage(
  filePath: string,
  destinationName: string
): Promise<{ success: boolean; provider: string; remotePath: string; localMd5: string; remoteMd5: string; localSha256: string; remoteSha256?: string; message?: string }> {
  console.log("\n------------------------------------------------------------");
  console.log("☁️  GCM ERP - OFF-SITE CLOUD STORAGE DISASTER RECOVERY SYNC");
  console.log("------------------------------------------------------------");

  if (!fs.existsSync(filePath)) {
    throw new Error(`Backup archive does not exist at path: ${filePath}`);
  }

  const gcsBucket = process.env.GCS_BUCKET_NAME;
  const s3Bucket = process.env.S3_BUCKET_NAME;
  const remoteDir = process.env.BACKUP_REMOTE_DIR;
  const localMd5 = calculateFileMd5(filePath);
  const localSha256 = calculateFileSha256(filePath);
  const fileSize = fs.statSync(filePath).size;
  const sizeMb = (fileSize / (1024 * 1024)).toFixed(3);

  console.log(`Local Backup Archive: ${path.basename(filePath)} (${sizeMb} MB)`);
  console.log(`Local MD5 Checksum:   ${localMd5}`);
  console.log(`Local SHA-256 Hash:   ${localSha256}`);

  // 1. Mounted / Replicated Off-Site Directory Transport (e.g. Cloud Filestore / NFS / Testable DR Volume)
  if (remoteDir) {
    fs.mkdirSync(remoteDir, { recursive: true });
    const remotePath = path.join(remoteDir, destinationName);
    await pipeline(fs.createReadStream(filePath), fs.createWriteStream(remotePath));

    if (!fs.existsSync(remotePath)) {
      throw new Error(`Remote transfer failed: target object not found at ${remotePath}`);
    }

    // Independently read back the stored remote file and compute its hashes
    const remoteMd5 = calculateFileMd5(remotePath);
    const remoteSha256 = calculateFileSha256(remotePath);
    const remoteSize = fs.statSync(remotePath).size;

    if (remoteSize !== fileSize || remoteMd5 !== localMd5 || remoteSha256 !== localSha256) {
      throw new Error(
        `Remote checksum verification failed for ${remotePath}: localMd5=${localMd5}, remoteMd5=${remoteMd5}`
      );
    }

    return {
      success: true,
      provider: "Off-Site Replicated Volume",
      remotePath,
      localMd5,
      remoteMd5,
      localSha256,
      remoteSha256,
    };
  }

  // 2. Google Cloud Storage (GCS)
  if (gcsBucket) {
    const remotePath = `gs://${gcsBucket}/backups/${destinationName}`;
    console.log(`Target Cloud Provider: Google Cloud Storage (GCS)`);
    console.log(`Destination URI:       ${remotePath}`);

    if (process.env.GCS_UPLOAD_URL) {
      const fileBuffer = fs.readFileSync(filePath);
      const expectedBase64Md5 = Buffer.from(localMd5, "hex").toString("base64");

      const putResponse = await axios.put(process.env.GCS_UPLOAD_URL, fileBuffer, {
        headers: {
          "Content-Type": "application/gzip",
          "Content-Length": String(fileSize),
          "Content-MD5": expectedBase64Md5,
        },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });

      if (putResponse.status < 200 || putResponse.status >= 300) {
        throw new Error(`GCS upload failed with HTTP status ${putResponse.status}`);
      }

      // Independently verify remote object metadata/checksum via HEAD/GET or response headers
      let remoteMd5 = "";
      const googHash = String(putResponse.headers?.["x-goog-hash"] || "");
      const md5Match = googHash.match(/md5=([A-Za-z0-9+/=]+)/);
      if (md5Match && md5Match[1]) {
        remoteMd5 = Buffer.from(md5Match[1], "base64").toString("hex");
      } else if (putResponse.headers?.etag) {
        remoteMd5 = String(putResponse.headers.etag).replace(/"/g, "").trim();
      } else {
        const verifyUrl = process.env.GCS_VERIFY_URL || process.env.GCS_UPLOAD_URL;
        const verifyResponse = await axios.get(verifyUrl, { responseType: "arraybuffer" });
        const downloadedBuffer = Buffer.from(verifyResponse.data);
        remoteMd5 = crypto.createHash("md5").update(downloadedBuffer).digest("hex");
      }

      if (!remoteMd5 || remoteMd5 !== localMd5) {
        throw new Error(
          `GCS remote checksum mismatch: expected ${localMd5}, got ${remoteMd5 || "<empty>"}`
        );
      }

      return {
        success: true,
        provider: "Google Cloud Storage",
        remotePath,
        localMd5,
        remoteMd5,
        localSha256,
      };
    }

    // Attempt gsutil transfer + independent gsutil hash verification
    try {
      execFileSync("gsutil", ["-q", "cp", filePath, remotePath], { stdio: "pipe" });
      const statOutput = execFileSync("gsutil", ["stat", remotePath], { encoding: "utf-8" });
      const md5Base64Match = statOutput.match(/Hash\s+\(md5\):\s+([A-Za-z0-9+/=]+)/i);
      const md5HexMatch = statOutput.match(/Hash\s+\(md5\):\s+([a-fA-F0-9]{32})/i);
      let remoteMd5 = "";
      if (md5HexMatch && md5HexMatch[1]) {
        remoteMd5 = md5HexMatch[1].toLowerCase();
      } else if (md5Base64Match && md5Base64Match[1]) {
        remoteMd5 = Buffer.from(md5Base64Match[1], "base64").toString("hex").toLowerCase();
      }

      if (!remoteMd5 || remoteMd5 !== localMd5) {
        throw new Error(
          `GCS remote object verification failed for ${remotePath}: localMd5=${localMd5}, remoteMd5=${remoteMd5 || "missing"}`
        );
      }

      return {
        success: true,
        provider: "Google Cloud Storage",
        remotePath,
        localMd5,
        remoteMd5,
        localSha256,
      };
    } catch (err: any) {
      throw new Error(
        `Failed to transfer and verify backup to GCS (${remotePath}): ${err.message || err}`
      );
    }
  }

  // 3. AWS S3 / S3-Compatible Storage
  if (s3Bucket) {
    const remotePath = `s3://${s3Bucket}/backups/${destinationName}`;
    console.log(`Target Cloud Provider: AWS S3`);
    console.log(`Destination URI:       ${remotePath}`);

    if (process.env.S3_UPLOAD_URL) {
      const fileBuffer = fs.readFileSync(filePath);
      const putResponse = await axios.put(process.env.S3_UPLOAD_URL, fileBuffer, {
        headers: {
          "Content-Type": "application/gzip",
          "Content-Length": String(fileSize),
        },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });

      if (putResponse.status < 200 || putResponse.status >= 300) {
        throw new Error(`S3 upload failed with HTTP status ${putResponse.status}`);
      }

      let remoteMd5 = String(putResponse.headers?.etag || "").replace(/"/g, "").trim();
      if (!remoteMd5) {
        const verifyUrl = process.env.S3_VERIFY_URL || process.env.S3_UPLOAD_URL;
        const verifyResponse = await axios.get(verifyUrl, { responseType: "arraybuffer" });
        remoteMd5 = crypto.createHash("md5").update(Buffer.from(verifyResponse.data)).digest("hex");
      }

      if (remoteMd5 !== localMd5) {
        throw new Error(`S3 remote checksum mismatch: expected ${localMd5}, got ${remoteMd5}`);
      }

      return {
        success: true,
        provider: "AWS S3",
        remotePath,
        localMd5,
        remoteMd5,
        localSha256,
      };
    }

    try {
      const objectKey = `backups/${destinationName}`;
      execFileSync("aws", ["s3", "cp", filePath, remotePath, "--only-show-errors"], { stdio: "pipe" });
      const headJson = execFileSync(
        "aws",
        ["s3api", "head-object", "--bucket", s3Bucket, "--key", objectKey, "--output", "json"],
        { encoding: "utf-8" }
      );
      const parsed = JSON.parse(headJson);
      const remoteMd5 = String(parsed.ETag || "").replace(/"/g, "").trim().toLowerCase();

      if (!remoteMd5 || remoteMd5 !== localMd5) {
        throw new Error(
          `S3 remote object verification failed for ${remotePath}: localMd5=${localMd5}, remoteMd5=${remoteMd5 || "missing"}`
        );
      }

      return {
        success: true,
        provider: "AWS S3",
        remotePath,
        localMd5,
        remoteMd5,
        localSha256,
      };
    } catch (err: any) {
      throw new Error(
        `Failed to transfer and verify backup to S3 (${remotePath}): ${err.message || err}`
      );
    }
  }

  console.log(`ℹ️  No remote cloud bucket configured (GCS_BUCKET_NAME, S3_BUCKET_NAME, or BACKUP_REMOTE_DIR).`);
  return {
    success: false,
    provider: "None",
    remotePath: "",
    localMd5,
    remoteMd5: "",
    localSha256,
    message: "No remote cloud bucket configured (GCS_BUCKET_NAME, S3_BUCKET_NAME, or BACKUP_REMOTE_DIR)",
  };
}

/**
 * Restores a compressed or uncompressed backup archive (.db.gz, .db, .sql.gz, .sql)
 * to the specified target path or database URL and verifies structural integrity.
 */
export async function restoreBackup(
  backupFilePath: string,
  targetPathOrDatabaseUrl?: string
): Promise<{
  success: boolean;
  engine: "sqlite" | "postgresql";
  restoredTo: string;
  restoredBytes: number;
  sha256: string;
}> {
  if (!backupFilePath || !fs.existsSync(backupFilePath)) {
    throw new Error(`Backup archive not found: ${backupFilePath}`);
  }

  // Production safeguard: refuse to overwrite active DATABASE_URL without explicit isolated target
  if (!targetPathOrDatabaseUrl) {
    throw new Error(
      "ISOLATED_RESTORE_TARGET_REQUIRED: An explicit target database path or URL must be provided to restoreBackup to prevent accidental overwrite of live production databases."
    );
  }

  const liveDbUrl = process.env.DATABASE_URL || "";
  if (liveDbUrl && targetPathOrDatabaseUrl.trim() === liveDbUrl.trim()) {
    throw new Error(
      "RESTORE_TARGET_COLLISION: Target restore destination cannot be identical to active production DATABASE_URL. Specify an isolated staging or recovery target."
    );
  }

  const staged=await stageRecoveryArchive(backupFilePath);
  try {
    if(staged.format==='sqlite') {
      if(/^[a-z]+:/i.test(targetPathOrDatabaseUrl)&&!/^file:|^sqlite:\/\//i.test(targetPathOrDatabaseUrl))throw new Error('SQLite restore requires an explicit file destination.');
      const rawTarget=targetPathOrDatabaseUrl.replace(/^file:/,'').replace(/^sqlite:\/\//,'');
      if(!path.isAbsolute(rawTarget))throw new Error('An absolute, unused SQLite restore destination is required.');
      const target=path.resolve(rawTarget);
      if(/[?\0]/.test(target)||fs.existsSync(target)||fs.existsSync(target+'-wal')||fs.existsSync(target+'-shm'))throw new Error('RESTORE_TARGET_COLLISION: Restore requires a new, unused file destination.');
      await checkSqliteIntegrity(staged.file);
      fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
      const temp=target+'.restore-'+crypto.randomUUID();
      try {
        fs.copyFileSync(staged.file,temp,fs.constants.COPYFILE_EXCL);fs.chmodSync(temp,0o600);
        const fd=fs.openSync(temp,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        fs.linkSync(temp,target); // No replace: a race or symlink cannot overwrite an existing DB.
      }finally{fs.rmSync(temp,{force:true});}
      return{success:true,engine:'sqlite',restoredTo:target,restoredBytes:staged.bytes,sha256:staged.sha256};
    }
    const {url:target,env}=postgresConnection(targetPathOrDatabaseUrl);
    if(!['postgres:','postgresql:'].includes(target.protocol)||!/^\/gcm_recovery_[a-zA-Z0-9_]+$/.test(target.pathname))throw new Error('ISOLATED_RESTORE_TARGET_REQUIRED: Use an empty gcm_recovery_<name> PostgreSQL database.');
    // Pass credentials through environment, never process arguments or error output.

    const run=promisify(execFile);
    const inventory=await run('psql',['--no-psqlrc','-v','ON_ERROR_STOP=1','-At','-c',"SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S','f')) + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%') + (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%')"],{env,timeout:30000});
    if(inventory.stdout.trim()!=='0')throw new Error('RESTORE_TARGET_COLLISION: PostgreSQL recovery target is not empty.');
    try {await run('psql',['--no-psqlrc','--single-transaction','-v','ON_ERROR_STOP=1','-f',staged.file],{env,timeout:300000,maxBuffer:1024*1024});}
    catch {throw new Error('PostgreSQL restore failed; the recovery transaction was rolled back.');}
    return{success:true,engine:'postgresql',restoredTo:`postgresql://${target.hostname}:${target.port||'5432'}${target.pathname}`,restoredBytes:staged.bytes,sha256:staged.sha256};
  }finally{staged.cleanup();}
}

async function runBackup() {
  const args = process.argv.slice(2);
  let archiveToRestore: string | undefined;
  let targetDest: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--restore" && args[i + 1]) {
      archiveToRestore = args[i + 1];
      i++;
    } else if (arg.startsWith("--restore=")) {
      archiveToRestore = arg.substring("--restore=".length);
    } else if (arg === "--target" && args[i + 1]) {
      targetDest = args[i + 1];
      i++;
    } else if (arg.startsWith("--target=")) {
      targetDest = arg.substring("--target=".length);
    }
  }

  if (archiveToRestore) {
    const res = await restoreBackup(archiveToRestore, targetDest);
    console.log(`✅ RESTORE COMPLETED (${res.engine}): ${res.restoredTo} (${res.restoredBytes} bytes, SHA-256: ${res.sha256})`);
    process.exit(0);
  }
  console.log("============================================================");
  console.log("📦 GCM ERP - DATABASE BACKUP & DISASTER RECOVERY UTILITY");
  console.log("============================================================");

  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    console.error("❌ BACKUP FAILED: DATABASE_URL environment variable is not set.");
    console.error("Please configure DATABASE_URL before running database backups.");
    process.exit(1);
  }

  // Ensure backups directory exists
  const backupsDir = path.resolve(process.env.BACKUP_DIRECTORY || path.join(process.cwd(), 'backups'));
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  }

  const timestamp = getTimestamp()+"-"+crypto.randomUUID().slice(0,8);
  const shouldSyncCloud = process.env.NODE_ENV==='production' || process.argv.includes('--cloud') || Boolean(process.env.GCS_BUCKET_NAME || process.env.S3_BUCKET_NAME || process.env.BACKUP_REMOTE_DIR);

  // Detect database type
  const isPostgres = databaseUrl.startsWith('postgresql://') || databaseUrl.startsWith('postgres://');
  const isSqlite = databaseUrl.startsWith('file:') || databaseUrl.startsWith('sqlite:') || databaseUrl.includes('.db');

  if (isPostgres) {
    const rawDumpPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.sql`);
    const finalGzPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.sql.gz`);

    console.log(`Target Engine: PostgreSQL Database`);
    console.log(`Temporary Dump: ${rawDumpPath}`);
    console.log(`Compressed Target: ${finalGzPath}`);
    console.log(`Executing pg_dump with --clean --if-exists --no-owner --no-privileges --format=plain...`);

    try {
      fs.closeSync(fs.openSync(rawDumpPath,'wx',0o600));
      execFileSync('pg_dump', [
        '--clean',
        '--if-exists',
        '--no-owner',
        '--no-privileges',
        '--format=plain',
        '-f',
        rawDumpPath
      ], {
        stdio: 'inherit',
        env: postgresConnection(databaseUrl).env
      });

      console.log(`Applying high-ratio Gzip compression (.sql.gz)...`);
      await gzipFile(rawDumpPath, finalGzPath, true);

      const stats = fs.statSync(finalGzPath);
      const sizeMb = (stats.size / (1024 * 1024)).toFixed(3);

      console.log("\n============================================================");
      console.log("✅ POSTGRESQL BACKUP COMPLETED SUCCESSFULLY");
      console.log("============================================================");
      console.log(`📁 Archive: ${finalGzPath}`);
      console.log(`📊 Compressed Size: ${sizeMb} MB (${stats.size} bytes)`);
      console.log(`⏱️ Timestamp: ${timestamp}`);

      if (shouldSyncCloud) {
        const remote=await uploadToCloudStorage(finalGzPath,path.basename(finalGzPath));
        if(!remote.success)throw new Error('Off-site backup was not verified. Local recovery points retained.');
      }
      // Completed transfer; apply 30-day retention pruning
      console.log("\nApplying 30-day automated retention policy...");
      const { pruned, retained } = pruneOldBackups(backupsDir, 30);
      if (pruned.length > 0) {
        console.log(`🧹 Pruned ${pruned.length} backup file(s) older than 30 days:`);
        pruned.forEach(f => console.log(`   - Removed: ${f}`));
      } else {
        console.log(`✅ Retention policy up to date. No archives older than 30 days.`);
      }
      console.log(`📦 Active Retained Backups: ${retained.length} archives`);


      console.log("============================================================\n");
      process.exit(0);
    } catch (error: any) {
      console.error("\n============================================================");
      console.error("❌ POSTGRESQL BACKUP FAILED");
      console.error("============================================================");
      console.error("Error executing pg_dump:", error.message || error);
      console.error("\nTroubleshooting:");
      console.error("1. Ensure PostgreSQL client tools ('pg_dump') are installed and in PATH.");
      console.error("2. Verify that the DATABASE_URL connection string is reachable and valid.");
      console.error("3. Check database user permissions (CONNECT and SELECT required).");
      console.error("============================================================\n");
      process.exit(1);
    }
  } else if (isSqlite) {
    console.warn("\n⚠️  -------------------------------------------------------------");
    console.warn("⚠️  WARNING: DATABASE_URL points to a local SQLite database.");
    console.warn("⚠️  Backing up via a consistent SQLite snapshot is a DEVELOPMENT-ONLY fallback.");
    console.warn("⚠️  Production environments MUST use PostgreSQL with pg_dump.");
    console.warn("⚠️  -------------------------------------------------------------\n");

    let sqlitePath = databaseUrl.replace(/^file:/i, '').replace(/^sqlite:\/\//i, '').split('?')[0].trim();
    if (
      !sqlitePath ||
      sqlitePath === './dev.db' ||
      sqlitePath === 'dev.db' ||
      sqlitePath === './prisma/dev.db' ||
      sqlitePath === 'prisma/dev.db'
    ) {
      if (fs.existsSync(path.join(process.cwd(), 'prisma', 'dev.db'))) {
        sqlitePath = path.join(process.cwd(), 'prisma', 'dev.db');
      } else if (fs.existsSync(path.join(process.cwd(), 'dev.db'))) {
        sqlitePath = path.join(process.cwd(), 'dev.db');
      } else {
        sqlitePath = path.join(process.cwd(), 'prisma', 'dev.db');
      }
    } else if (!path.isAbsolute(sqlitePath)) {
      if (fs.existsSync(path.join(process.cwd(), sqlitePath))) {
        sqlitePath = path.join(process.cwd(), sqlitePath);
      } else if (fs.existsSync(path.join(process.cwd(), 'prisma', sqlitePath))) {
        sqlitePath = path.join(process.cwd(), 'prisma', sqlitePath);
      } else {
        sqlitePath = path.join(process.cwd(), sqlitePath);
      }
    }

    if (!fs.existsSync(sqlitePath)) {
      console.error(`❌ BACKUP FAILED: SQLite file '${sqlitePath}' does not exist.`);
      process.exit(1);
    }

    const tempCopyPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.db`);
    const finalGzPath = path.join(backupsDir, `gcm-erp-backup-${timestamp}.db.gz`);

    try {
      await createSqliteSnapshot(sqlitePath, tempCopyPath);
      console.log(`Compressing SQLite snapshot with Gzip (.db.gz)...`);
      await gzipFile(tempCopyPath, finalGzPath, true);

      const stats = fs.statSync(finalGzPath);
      const sizeMb = (stats.size / (1024 * 1024)).toFixed(3);

      console.log("============================================================");
      console.log("✅ SQLITE DEV BACKUP COMPLETED & COMPRESSED");
      console.log("============================================================");
      console.log(`📁 Archive: ${finalGzPath}`);
      console.log(`📊 Compressed Size: ${sizeMb} MB (${stats.size} bytes)`);
      console.log(`⏱️ Timestamp: ${timestamp}`);

      if (shouldSyncCloud) {
        const remote=await uploadToCloudStorage(finalGzPath,path.basename(finalGzPath));
        if(!remote.success)throw new Error('Off-site backup was not verified. Local recovery points retained.');
      }
      // Completed transfer; apply 30-day retention pruning
      console.log("\nApplying 30-day automated retention policy...");
      const { pruned, retained } = pruneOldBackups(backupsDir, 30);
      if (pruned.length > 0) {
        console.log(`🧹 Pruned ${pruned.length} backup file(s) older than 30 days:`);
        pruned.forEach(f => console.log(`   - Removed: ${f}`));
      } else {
        console.log(`✅ Retention policy up to date. No archives older than 30 days.`);
      }
      console.log(`📦 Active Retained Backups: ${retained.length} archives`);


      console.log("============================================================\n");
      process.exit(0);
    } catch (error: any) {
      console.error("❌ SQLITE BACKUP FAILED:", error.message || error);
      process.exit(1);
    }
  } else {
    console.error(`❌ BACKUP FAILED: Unrecognized connection string format in DATABASE_URL: ${databaseUrl}`);
    process.exit(1);
  }
}

// Execute if run directly
if (['backup-db.ts','backup-db.js'].includes(path.basename(process.argv[1]||''))) {
  runBackup();
}
