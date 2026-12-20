// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import { paymentIdentity } from "./services/payroll-identity";
import "./test-env-setup";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import childProcess, { spawn, ChildProcess } from "child_process";
import { createRequire } from "module";
import jwt from "jsonwebtoken";
import { PrismaClient } from "@prisma/client";
import {
  createDisposablePostgresServer,
  runPrismaMigrateDeploy,
  DisposablePostgresServer,
} from "./lib/pglite-tcp-server";
import { ensurePlatformNativePostgresClient } from "../scripts/generate-postgres-client";

const TEST_JWT_SECRET = "task1-payroll-atomicity-test-jwt-secret-key-2026-32bytes";

interface SpawnedPayrollWorker {
  proc: ChildProcess;
  baseUrl: string;
  pid: number;
  getLogs: () => string;
  stop: () => Promise<void>;
}

function signAuthHeader(user: { id: string; email: string; name: string; role: string }) {
  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    TEST_JWT_SECRET,
    { expiresIn: "1h" }
  );
  return `Bearer ${token}`;
}

function createDisposableSqliteDb(prefix: string): {
  dir: string;
  dbPath: string;
  dbUrl: string;
  cleanup: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  try {
    const dbPath = path.join(dir, "payroll-test.db");
    const tempSchemaPath = path.join(dir, "schema.prisma");
    const baseSchema = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    const rewritten = baseSchema.replace(/url\s*=\s*("[^"]*"|env\([^)]*\))/, `url = "file:${dbPath}"`);
    fs.writeFileSync(tempSchemaPath, rewritten, "utf8");

    const localPrismaBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "prisma.cmd" : "prisma"
    );
    const useDirectBin = fs.existsSync(localPrismaBin);
    childProcess.execFileSync(
      useDirectBin ? localPrismaBin : "npx",
      useDirectBin
        ? ["db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath]
        : ["prisma", "db", "push", "--skip-generate", "--accept-data-loss", "--schema", tempSchemaPath],
      {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
        stdio: "pipe",
      }
    );

    return {
      dir,
      dbPath,
      dbUrl: `file:${dbPath}`,
      cleanup: () => {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    throw err;
  }
}

function spawnPayrollWorker(databaseUrl: string, instanceName: string): Promise<SpawnedPayrollWorker> {
  return new Promise((resolve, reject) => {
    const workerScript = path.join(process.cwd(), "server", "lib", "test-payroll-worker.ts");
    const localTsxBin = path.join(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsx.cmd" : "tsx"
    );
    const cmd = fs.existsSync(localTsxBin) ? localTsxBin : "npx";
    const args = fs.existsSync(localTsxBin) ? [workerScript] : ["tsx", workerScript];

    const proc = spawn(cmd, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        JWT_SECRET: TEST_JWT_SECRET,
        CRON_SECRET: "task1-payroll-atomicity-cron-secret-2026-32bytes",
        WORKER_INSTANCE_ID: instanceName,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    let resolved = false;

    const getLogs = () => `[${instanceName} pid=${proc.pid}]\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`;

    const timeout = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        reject(new Error(`Worker ${instanceName} startup timed out.\n${getLogs()}`));
      }
    }, 20000);

    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
    });

    proc.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString();
      const match = stdoutBuf.match(/READY:(\d+):(\d+)/);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({
          proc,
          baseUrl: `http://127.0.0.1:${Number(match[1])}/api/payroll`,
          pid: Number(match[2]),
          getLogs,
          stop: () =>
            new Promise<void>((resStop) => {
              if (proc.killed || proc.exitCode !== null) return resStop();
              proc.once("exit", () => resStop());
              proc.kill("SIGTERM");
              setTimeout(() => {
                if (proc.exitCode === null) proc.kill("SIGKILL");
                resStop();
              }, 2500).unref();
            }),
        });
      }
    });

    proc.once("exit", (code, signal) => {
      if (!resolved) {
        clearTimeout(timeout);
        reject(new Error(`Worker ${instanceName} exited early (code=${code}, signal=${signal}).\n${getLogs()}`));
      }
    });

    proc.once("error", (err) => {
      if (!resolved) {
        clearTimeout(timeout);
        reject(new Error(`Worker ${instanceName} error: ${err.message}\n${getLogs()}`));
      }
    });
  });
}

async function snapshotBatchState(db: any, batchId: string) {
  const [batch, payslips, journals, accounts, batchAudits, journalAudits] = await Promise.all([
    db.payrollBatch.findUnique({ where: { id: batchId } }),
    db.payslip.findMany({ where: { batchId }, orderBy: { code: "asc" } }),
    db.journalEntry.findMany({
      where: { referenceType: "PAYROLL_BATCH", referenceId: batchId },
      include: { lines: { include: { account: true }, orderBy: { id: "asc" } } },
      orderBy: { createdAt: "asc" },
    }),
    db.account.findMany({
      where: { code: { in: ["5010", "1010", "2020"] } },
      select: { code: true, balance: true, isActive: true, type: true },
      orderBy: { code: "asc" },
    }),
    db.auditLog.findMany({
      where: { entity: "PayrollBatch", entityId: batchId },
      orderBy: { createdAt: "asc" },
    }),
    db.auditLog.findMany({
      where: { entity: "JournalEntry" },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const journalIds = new Set(journals.map((j: any) => j.id));
  const relatedJournalAudits = journalAudits.filter((a: any) => journalIds.has(a.entityId));
  return {
    batch,
    payslips,
    journals,
    accounts,
    batchAudits,
    relatedJournalAudits,
    totalJournalAuditCount: journalAudits.length,
  };
}

interface BackendAdapter {
  label: string;
  setup: () => Promise<{
    db: any;
    workerA: SpawnedPayrollWorker;
    workerB: SpawnedPayrollWorker;
    installJournalInsertFailureTrigger: () => Promise<void>;
    removeJournalInsertFailureTrigger: () => Promise<void>;
    installAccountUpdateFailureTrigger: () => Promise<void>;
    removeAccountUpdateFailureTrigger: () => Promise<void>;
    installAuditInsertFailureTrigger: () => Promise<void>;
    removeAuditInsertFailureTrigger: () => Promise<void>;
    teardown: () => Promise<void>;
  }>;
}

function registerPayrollAtomicitySuite(adapter: BackendAdapter) {
  describe(`Task 1 Payroll Payment & Ledger Atomicity [${adapter.label}]`, () => {
    let ctx: Awaited<ReturnType<BackendAdapter["setup"]>>;
    let financeUser: any;
    let adminUser: any;
    let hrUser: any;
    let viewerUser: any;
    let worker1: any;
    let worker2: any;
    let batchCounter = 0;

    async function seedBatch(status: string, totalAmount: number, label: string) {
      batchCounter += 1;
      const tag = `${batchCounter}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const halfA = Math.round((totalAmount * 0.6) * 100) / 100;
      const halfB = Math.round((totalAmount - halfA) * 100) / 100;
      return ctx.db.payrollBatch.create({
        data: {
          code: `PAY-ATOM-${tag}`,
          name: `${label} ${tag}`,
          status,
          totalAmount,
          createdBy: "HR / Payroll",
          approvedByUserId: status === "APPROVED" ? "independent-reviewer" : null,
          payslips: {
            create: [
              {
                code: `SLP-ATOM-${tag}-1`,
                workerId: worker1.id,
                paymentIdentityHash: status === "APPROVED" ? paymentIdentity(worker1) : null,
                regularHours: 160,
                overtimeHours: 10,
                basicSalary: halfA,
                overtimeSalary: 0,
                allowances: 0,
                deductions: 0,
                netSalary: halfA,
                status: status === "PAID" ? "PAID" : "PENDING",
              },
              {
                code: `SLP-ATOM-${tag}-2`,
                workerId: worker2.id,
                paymentIdentityHash: status === "APPROVED" ? paymentIdentity(worker2) : null,
                regularHours: 160,
                overtimeHours: 5,
                basicSalary: halfB,
                overtimeSalary: 0,
                allowances: 0,
                deductions: 0,
                netSalary: halfB,
                status: status === "PAID" ? "PAID" : "PENDING",
              },
            ],
          },
        },
        include: { payslips: true },
      });
    }

    beforeAll(async () => {
      ctx = await adapter.setup();

      await ctx.db.account.createMany({
        data: [
          {
            code: "5010",
            name: "Direct Operating & Labor Costs (COGS)",
            nameAr: "تكاليف التشغيل المباشرة والعمالة",
            type: "EXPENSE",
            category: "COGS",
            currency: "SAR",
            balance: 1000.0,
            isActive: true,
          },
          {
            code: "1010",
            name: "Cash and Bank Balances",
            nameAr: "النقد والأرصدة البنكية",
            type: "ASSET",
            category: "CURRENT_ASSETS",
            currency: "SAR",
            balance: 250000.0,
            isActive: true,
          },
        ],
      });

      [financeUser, adminUser, hrUser, viewerUser] = await Promise.all([
        ctx.db.user.create({
          data: {
            email: "finance.atomicity@gcm.sa",
            name: "Adel Al-Qarni",
            passwordHash: "hashed-test-only",
            role: "Finance Manager",
            isActive: true,
          },
        }),
        ctx.db.user.create({
          data: {
            email: "admin.atomicity@gcm.sa",
            name: "System Administrator",
            passwordHash: "hashed-test-only",
            role: "Admin",
            isActive: true,
          },
        }),
        ctx.db.user.create({
          data: {
            email: "hr.atomicity@gcm.sa",
            name: "Nadia Al-Bishi",
            passwordHash: "hashed-test-only",
            role: "HR / Payroll",
            isActive: true,
          },
        }),
        ctx.db.user.create({
          data: {
            email: "viewer.atomicity@gcm.sa",
            name: "External Auditor",
            passwordHash: "hashed-test-only",
            role: "Viewer",
            isActive: true,
          },
        }),
      ]);

      [worker1, worker2] = await Promise.all([
        ctx.db.worker.create({
          data: {
            code: "WRK-ATOM-001",
            first_name: "Khalid",
            last_name: "Al-Otaibi",
            full_name: "Khalid Al-Otaibi",
            status: "ACTIVE",
          },
        }),
        ctx.db.worker.create({
          data: {
            code: "WRK-ATOM-002",
            first_name: "Omar",
            last_name: "Al-Harbi",
            full_name: "Omar Al-Harbi",
            status: "ACTIVE",
          },
        }),
      ]);
    }, 60000);

    afterAll(async () => {
      if (ctx) {
        await ctx.teardown();
      }
    }, 30000);

    it("rejects missing and inactive banks, posts to the selected ledger exactly once", async () => {
      const batch=await seedBatch("APPROVED",800,"Bank validation");
      const ledger=await ctx.db.account.create({data:{code:"BANK-"+batch.id,name:"Payroll bank",nameAr:"بنك",type:"ASSET",category:"CURRENT_ASSETS"}});
      const bank=await ctx.db.bankAccount.create({data:{code:"PAY-"+batch.id,bankName:"Bank",accountName:"Payroll",accountNumber:"123",glAccountId:ledger.id,currentBalance:1000,isActive:false}});
      const pay=(bankAccountId:string)=>fetch(ctx.workerA.baseUrl+"/batches/"+batch.id,{method:"PUT",headers:{"Content-Type":"application/json",Authorization:signAuthHeader(financeUser)},body:JSON.stringify({status:"PAID",paymentMethod:"WPS",bankAccountId})});
      const before=await snapshotBatchState(ctx.db,batch.id);
      for(const id of ["missing-bank",bank.id]){
        expect((await pay(id)).status).toBe(400);
        expect(await snapshotBatchState(ctx.db,batch.id)).toEqual(before);
      }
      await ctx.db.bankAccount.update({where:{id:bank.id},data:{isActive:true}});
      const paid=await pay(bank.id);
      expect(paid.status).toBe(200);
      expect((await paid.json()).paymentBankAccountId).toBe(bank.id);
      expect((await pay(bank.id)).status).toBe(409);
      expect((await ctx.db.bankAccount.findUniqueOrThrow({where:{id:bank.id}})).currentBalance).toBe(200);
      expect((await ctx.db.account.findUniqueOrThrow({where:{id:ledger.id}})).balance).toBe(-800);
    });

    it("A. Authorized successful payment atomically updates batch, payslips, balanced GL journal/lines, account balances, and actor-attributed audits", async () => {
      const batch = await seedBatch("APPROVED", 6750.5, "Scenario A Success");
      const before = await snapshotBatchState(ctx.db, batch.id);
      const before5010 = before.accounts.find((a: any) => a.code === "5010")!.balance;
      const before1010 = before.accounts.find((a: any) => a.code === "1010")!.balance;

      const res = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(financeUser),
        },
        body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.status).toBe("PAID");
      expect(body.journalEntryId).toBeTruthy();
      expect(body.journalEntryCode).toMatch(/^JV-PAY-/);

      const after = await snapshotBatchState(ctx.db, batch.id);
      expect(after.batch.status).toBe("PAID");
      expect(after.payslips).toHaveLength(2);
      expect(after.payslips.every((p: any) => p.status === "PAID" && p.paymentMethod === "WPS")).toBe(true);

      // Journal header & balanced lines
      expect(after.journals).toHaveLength(1);
      const jv = after.journals[0];
      expect(jv.status).toBe("POSTED");
      expect(jv.referenceType).toBe("PAYROLL_BATCH");
      expect(jv.referenceId).toBe(batch.id);
      expect(jv.totalDebit).toBe(6750.5);
      expect(jv.totalCredit).toBe(6750.5);
      expect(jv.lines).toHaveLength(2);

      const debitLine = jv.lines.find((l: any) => l.account.code === "5010");
      const creditLine = jv.lines.find((l: any) => l.account.code === "1010");
      expect(debitLine?.debit).toBe(6750.5);
      expect(debitLine?.credit).toBe(0);
      expect(creditLine?.debit).toBe(0);
      expect(creditLine?.credit).toBe(6750.5);

      // Account balances updated per normal-balance rules (5010 EXPENSE +amount, 1010 ASSET -amount)
      const after5010 = after.accounts.find((a: any) => a.code === "5010")!.balance;
      const after1010 = after.accounts.find((a: any) => a.code === "1010")!.balance;
      expect(after5010).toBeCloseTo(before5010 + 6750.5, 2);
      expect(after1010).toBeCloseTo(before1010 - 6750.5, 2);

      // Audit logs for both PayrollBatch and JournalEntry contain authenticated actor identity
      expect(after.batchAudits).toHaveLength(1);
      expect(after.batchAudits[0].details).toContain(financeUser.name);
      expect(after.batchAudits[0].details).toContain(financeUser.email);
      expect(after.batchAudits[0].details).toContain(financeUser.id);
      expect(after.batchAudits[0].details).toContain("Finance Manager");

      expect(after.relatedJournalAudits).toHaveLength(1);
      expect(after.relatedJournalAudits[0].details).toContain(financeUser.name);
      expect(after.relatedJournalAudits[0].details).toContain(financeUser.email);
      expect(after.relatedJournalAudits[0].details).toContain(financeUser.id);
    });

    it("B. Journal creation failure (DB trigger abort AND inactive GL account) fails non-200 and rolls back batch, payslips, journals, balances, and audits completely", async () => {
      const batch = await seedBatch("APPROVED", 4200.0, "Scenario B Journal Failure");
      const before = await snapshotBatchState(ctx.db, batch.id);

      // B1: Real database trigger aborts INSERT into JournalEntry
      await ctx.installJournalInsertFailureTrigger();
      try {
        const failRes = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(financeUser),
          },
          body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
        });

        expect(failRes.status).toBe(500);
        const failBody = await failRes.json();
        expect(failBody.error).toBeTruthy();

        const afterTriggerFail = await snapshotBatchState(ctx.db, batch.id);
        expect(afterTriggerFail.batch.status).toBe("APPROVED");
        expect(afterTriggerFail.batch.updatedAt.getTime()).toBe(before.batch.updatedAt.getTime());
        expect(afterTriggerFail.payslips.map((p: any) => ({ status: p.status, pm: p.paymentMethod }))).toEqual(
          before.payslips.map((p: any) => ({ status: p.status, pm: p.paymentMethod }))
        );
        expect(afterTriggerFail.journals).toHaveLength(0);
        expect(afterTriggerFail.accounts).toEqual(before.accounts);
        expect(afterTriggerFail.batchAudits).toHaveLength(0);
        expect(afterTriggerFail.totalJournalAuditCount).toBe(before.totalJournalAuditCount);
      } finally {
        await ctx.removeJournalInsertFailureTrigger();
      }

      // B2: Inactive required GL account (1010) also fails closed and rolls back completely
      await ctx.db.account.update({ where: { code: "1010" }, data: { isActive: false } });
      try {
        const inactiveRes = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(financeUser),
          },
          body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
        });

        expect(inactiveRes.status).toBe(500);
        const inactiveBody = await inactiveRes.json();
        expect(inactiveBody.code).toBe("GL_ACCOUNT_MISSING");

        const afterInactive = await snapshotBatchState(ctx.db, batch.id);
        expect(afterInactive.batch.status).toBe("APPROVED");
        expect(afterInactive.payslips.every((p: any) => p.status === "PENDING")).toBe(true);
        expect(afterInactive.journals).toHaveLength(0);
        expect(afterInactive.batchAudits).toHaveLength(0);
        expect(afterInactive.totalJournalAuditCount).toBe(before.totalJournalAuditCount);
      } finally {
        await ctx.db.account.update({ where: { code: "1010" }, data: { isActive: true } });
      }

      // Verify batch remains clean and can be validly disbursed once DB/GL health is restored
      const recoverRes = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(financeUser),
        },
        body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
      });
      expect(recoverRes.status).toBe(200);
      const afterRecover = await snapshotBatchState(ctx.db, batch.id);
      expect(afterRecover.batch.status).toBe("PAID");
      expect(afterRecover.journals).toHaveLength(1);
      expect(afterRecover.batchAudits).toHaveLength(1);
    });

    it("C. Failure during intermediate mutations (Account balance update AND AuditLog insert) rolls back all prior batch, payslip, journal, line, and balance writes", async () => {
      const batch = await seedBatch("APPROVED", 3150.25, "Scenario C Intermediate Failure");
      const before = await snapshotBatchState(ctx.db, batch.id);

      // C1: Abort on Account balance UPDATE (after batch, payslips, journal header & lines were written inside tx)
      await ctx.installAccountUpdateFailureTrigger();
      try {
        const resAccFail = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(financeUser),
          },
          body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
        });

        expect(resAccFail.status).toBe(500);
        const afterAccFail = await snapshotBatchState(ctx.db, batch.id);
        expect(afterAccFail.batch.status).toBe("APPROVED");
        expect(afterAccFail.payslips.every((p: any) => p.status === "PENDING" && p.paymentMethod === null)).toBe(true);
        expect(afterAccFail.journals).toHaveLength(0);
        expect(afterAccFail.accounts).toEqual(before.accounts);
        expect(afterAccFail.batchAudits).toHaveLength(0);
        expect(afterAccFail.totalJournalAuditCount).toBe(before.totalJournalAuditCount);
      } finally {
        await ctx.removeAccountUpdateFailureTrigger();
      }

      // C2: Abort on AuditLog INSERT (after batch, payslips, journal, lines, AND account balances were written inside tx)
      await ctx.installAuditInsertFailureTrigger();
      try {
        const resAuditFail = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(financeUser),
          },
          body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
        });

        expect(resAuditFail.status).toBe(500);
        const afterAuditFail = await snapshotBatchState(ctx.db, batch.id);
        expect(afterAuditFail.batch.status).toBe("APPROVED");
        expect(afterAuditFail.payslips.every((p: any) => p.status === "PENDING" && p.paymentMethod === null)).toBe(true);
        expect(afterAuditFail.journals).toHaveLength(0);
        expect(afterAuditFail.accounts).toEqual(before.accounts);
        expect(afterAuditFail.batchAudits).toHaveLength(0);
        expect(afterAuditFail.totalJournalAuditCount).toBe(before.totalJournalAuditCount);
      } finally {
        await ctx.removeAuditInsertFailureTrigger();
      }
    });

    it("D. Unauthorized requests (HR / Payroll and Viewer) return 403 without any database mutation", async () => {
      const batch = await seedBatch("APPROVED", 2800.0, "Scenario D Unauthorized");
      const before = await snapshotBatchState(ctx.db, batch.id);

      for (const unauthorizedUser of [hrUser, viewerUser]) {
        const res = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(unauthorizedUser),
          },
          body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
        });
        expect(res.status).toBe(403);
      }

      const after = await snapshotBatchState(ctx.db, batch.id);
      expect(after.batch).toEqual(before.batch);
      expect(after.payslips).toEqual(before.payslips);
      expect(after.journals).toEqual(before.journals);
      expect(after.accounts).toEqual(before.accounts);
      expect(after.batchAudits).toEqual(before.batchAudits);
      expect(after.totalJournalAuditCount).toBe(before.totalJournalAuditCount);
    });

    it("E. Invalid transitions (DRAFT->PAID, REJECTED->PAID, PAID->DRAFT, PAID->APPROVED, PAID->REJECTED) return 400 without mutation", async () => {
      const draftBatch = await seedBatch("DRAFT", 1900.0, "Scenario E Draft");
      const rejectedBatch = await seedBatch("REJECTED", 1900.0, "Scenario E Rejected");
      const paidBatch = await seedBatch("APPROVED", 1900.0, "Scenario E Paid");

      // Legitimately pay paidBatch first
      const payRes = await fetch(`${ctx.workerA.baseUrl}/batches/${paidBatch.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(financeUser),
        },
        body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
      });
      expect(payRes.status).toBe(200);

      const beforeDraft = await snapshotBatchState(ctx.db, draftBatch.id);
      const beforeRejected = await snapshotBatchState(ctx.db, rejectedBatch.id);
      const beforePaid = await snapshotBatchState(ctx.db, paidBatch.id);

      // DRAFT -> PAID -> 400
      const rDraftPaid = await fetch(`${ctx.workerA.baseUrl}/batches/${draftBatch.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: signAuthHeader(financeUser) },
        body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
      });
      expect(rDraftPaid.status).toBe(400);

      // REJECTED -> PAID -> 400
      const rRejPaid = await fetch(`${ctx.workerA.baseUrl}/batches/${rejectedBatch.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: signAuthHeader(financeUser) },
        body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
      });
      expect(rRejPaid.status).toBe(400);

      // PAID -> DRAFT / APPROVED / REJECTED -> 400
      for (const badTarget of ["DRAFT", "APPROVED", "REJECTED"]) {
        const rPaidBack = await fetch(`${ctx.workerA.baseUrl}/batches/${paidBatch.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: signAuthHeader(adminUser) },
          body: JSON.stringify({ status: badTarget }),
        });
        expect(rPaidBack.status).toBe(400);
      }

      expect(await snapshotBatchState(ctx.db, draftBatch.id)).toEqual(beforeDraft);
      expect(await snapshotBatchState(ctx.db, rejectedBatch.id)).toEqual(beforeRejected);
      expect(await snapshotBatchState(ctx.db, paidBatch.id)).toEqual(beforePaid);
    });

    it("F. Repeated payment on an already-PAID batch returns 409 PAYROLL_BATCH_ALREADY_PAID with zero duplicate journals, lines, balance changes, payslip changes, or audit logs", async () => {
      const batch = await seedBatch("APPROVED", 5125.75, "Scenario F Repeat");

      const firstRes = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: signAuthHeader(financeUser),
        },
        body: JSON.stringify({ status: "PAID", paymentMethod: "WPS" }),
      });
      expect(firstRes.status).toBe(200);

      const afterFirst = await snapshotBatchState(ctx.db, batch.id);
      expect(afterFirst.journals).toHaveLength(1);
      expect(afterFirst.batchAudits).toHaveLength(1);
      expect(afterFirst.relatedJournalAudits).toHaveLength(1);

      // Repeat payment attempt with different paymentMethod ("CASH") by Finance Manager and Admin
      for (const caller of [financeUser, adminUser]) {
        const repeatRes = await fetch(`${ctx.workerA.baseUrl}/batches/${batch.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: signAuthHeader(caller),
          },
          body: JSON.stringify({ status: "PAID", paymentMethod: "CASH" }),
        });
        expect(repeatRes.status).toBe(409);
        const repeatBody = await repeatRes.json();
        expect(repeatBody.code).toBe("PAYROLL_BATCH_ALREADY_PAID");
        expect(repeatBody.batchId).toBe(batch.id);
        expect(repeatBody.status).toBe("PAID");
      }

      const afterRepeats = await snapshotBatchState(ctx.db, batch.id);
      expect(afterRepeats).toEqual(afterFirst);
      expect(afterRepeats.payslips.every((p: any) => p.paymentMethod === "WPS")).toBe(true);
    });

    it("G. Concurrent payment requests across two independent HTTP server processes produce exactly one 200 disbursement and zero duplicate GL/balance/audit effects", async () => {
      const batch = await seedBatch("APPROVED", 8400.0, "Scenario G Concurrency");
      const before = await snapshotBatchState(ctx.db, batch.id);
      const before5010 = before.accounts.find((a: any) => a.code === "5010")!.balance;
      const before1010 = before.accounts.find((a: any) => a.code === "1010")!.balance;

      // Fire 6 simultaneous authenticated PUT requests split across workerA and workerB
      const requests = [
        { url: `${ctx.workerA.baseUrl}/batches/${batch.id}`, user: financeUser, method: "WPS" },
        { url: `${ctx.workerB.baseUrl}/batches/${batch.id}`, user: adminUser, method: "CASH" },
        { url: `${ctx.workerA.baseUrl}/batches/${batch.id}`, user: adminUser, method: "WPS" },
        { url: `${ctx.workerB.baseUrl}/batches/${batch.id}`, user: financeUser, method: "WPS" },
        { url: `${ctx.workerA.baseUrl}/batches/${batch.id}`, user: financeUser, method: "CASH" },
        { url: `${ctx.workerB.baseUrl}/batches/${batch.id}`, user: adminUser, method: "WPS" },
      ];

      const responses = await Promise.all(
        requests.map(async (r) => {
          const res = await fetch(r.url, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              Authorization: signAuthHeader(r.user),
            },
            body: JSON.stringify({ status: "PAID", paymentMethod: r.method }),
          });
          const body = await res.json();
          return { status: res.status, body };
        })
      );

      const successes = responses.filter((r) => r.status === 200);
      const conflicts = responses.filter((r) => r.status === 409);
      const serverErrors = responses.filter((r) => r.status >= 500);

      expect(serverErrors).toHaveLength(0);
      expect(successes).toHaveLength(1);
      expect(conflicts).toHaveLength(requests.length - 1);
      for (const c of conflicts) {
        expect(c.body.code).toBe("PAYROLL_BATCH_ALREADY_PAID");
      }

      const after = await snapshotBatchState(ctx.db, batch.id);
      expect(after.batch.status).toBe("PAID");
      expect(after.payslips.every((p: any) => p.status === "PAID")).toBe(true);
      expect(after.journals).toHaveLength(1);
      expect(after.journals[0].lines).toHaveLength(2);
      expect(after.journals[0].totalDebit).toBe(8400.0);
      expect(after.journals[0].totalCredit).toBe(8400.0);

      // Account balances moved by EXACTLY 1x batch.totalAmount
      const after5010 = after.accounts.find((a: any) => a.code === "5010")!.balance;
      const after1010 = after.accounts.find((a: any) => a.code === "1010")!.balance;
      expect(after5010).toBeCloseTo(before5010 + 8400.0, 2);
      expect(after1010).toBeCloseTo(before1010 - 8400.0, 2);

      // Exactly one PayrollBatch payment audit event and one JournalEntry audit event
      expect(after.batchAudits).toHaveLength(1);
      expect(after.relatedJournalAudits).toHaveLength(1);
    });
  });
}

// ============================================================================
// Suite 1: Disposable SQLite Database
// ============================================================================
registerPayrollAtomicitySuite({
  label: "Disposable SQLite",
  setup: async () => {
    const sqlite = createDisposableSqliteDb("gcm-payroll-atomicity-sqlite");
    const db = new PrismaClient({
      datasources: { db: { url: `${sqlite.dbUrl}?connection_limit=1` } },
    });
    await db.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
    await db.$queryRawUnsafe("PRAGMA busy_timeout = 15000;");

    const [workerA, workerB] = await Promise.all([
      spawnPayrollWorker(sqlite.dbUrl, "sqlite-worker-A"),
      spawnPayrollWorker(sqlite.dbUrl, "sqlite-worker-B"),
    ]);

    return {
      db,
      workerA,
      workerB,
      installJournalInsertFailureTrigger: async () => {
        await db.$executeRawUnsafe(
          `CREATE TRIGGER IF NOT EXISTS test_fail_jv_insert BEFORE INSERT ON "JournalEntry" BEGIN SELECT abs(-9223372036854775808) /* INJECTED_JOURNAL_INSERT_FAILURE */; END;`
        );
      },
      removeJournalInsertFailureTrigger: async () => {
        await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_jv_insert;`);
      },
      installAccountUpdateFailureTrigger: async () => {
        await db.$executeRawUnsafe(
          `CREATE TRIGGER IF NOT EXISTS test_fail_account_update BEFORE UPDATE ON "Account" BEGIN SELECT abs(-9223372036854775808) /* INJECTED_ACCOUNT_BALANCE_FAILURE */; END;`
        );
      },
      removeAccountUpdateFailureTrigger: async () => {
        await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_account_update;`);
      },
      installAuditInsertFailureTrigger: async () => {
        await db.$executeRawUnsafe(
          `CREATE TRIGGER IF NOT EXISTS test_fail_audit_insert BEFORE INSERT ON "AuditLog" BEGIN SELECT abs(-9223372036854775808) /* INJECTED_AUDIT_INSERT_FAILURE */; END;`
        );
      },
      removeAuditInsertFailureTrigger: async () => {
        await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_audit_insert;`);
      },
      teardown: async () => {
        await Promise.all([workerA.stop(), workerB.stop()]);
        await db.$disconnect().catch(() => {});
        sqlite.cleanup();
      },
    };
  },
});

// ============================================================================
// Suite 2: Disposable Embedded PostgreSQL (PGlite) with M1-M10 Migrations
// ============================================================================
registerPayrollAtomicitySuite({
  label: "Disposable Embedded PostgreSQL (PGlite M1-M10)",
  setup: async () => {
    const pgServer: DisposablePostgresServer = await createDisposablePostgresServer();
    await runPrismaMigrateDeploy(pgServer.databaseUrl);

    const pgClientReady = ensurePlatformNativePostgresClient(process.cwd());
    if (!pgClientReady) {
      throw new Error("Generated PostgreSQL Prisma client is unavailable.");
    }
    const req = createRequire(path.resolve(process.cwd(), "package.json"));
    const { PrismaClient: PgPrismaClient } = req(
      path.resolve(process.cwd(), "server", "generated", "prisma-postgres")
    );
    const db = new PgPrismaClient({
      datasources: { db: { url: pgServer.databaseUrl } },
    });

    const [workerA, workerB] = await Promise.all([
      spawnPayrollWorker(pgServer.databaseUrl, "pglite-worker-A"),
      spawnPayrollWorker(pgServer.databaseUrl, "pglite-worker-B"),
    ]);

    return {
      db,
      workerA,
      workerB,
      installJournalInsertFailureTrigger: async () => {
        await pgServer.pg.exec(`
          CREATE OR REPLACE FUNCTION test_fail_jv_insert_fn() RETURNS trigger AS $$
          BEGIN
            RAISE EXCEPTION 'INJECTED_PG_JOURNAL_INSERT_FAILURE';
          END;
          $$ LANGUAGE plpgsql;
          DROP TRIGGER IF EXISTS test_fail_jv_insert ON "JournalEntry";
          CREATE TRIGGER test_fail_jv_insert
            BEFORE INSERT ON "JournalEntry"
            FOR EACH ROW EXECUTE FUNCTION test_fail_jv_insert_fn();
        `);
      },
      removeJournalInsertFailureTrigger: async () => {
        await pgServer.pg.exec(`
          DROP TRIGGER IF EXISTS test_fail_jv_insert ON "JournalEntry";
          DROP FUNCTION IF EXISTS test_fail_jv_insert_fn();
        `);
      },
      installAccountUpdateFailureTrigger: async () => {
        await pgServer.pg.exec(`
          CREATE OR REPLACE FUNCTION test_fail_account_update_fn() RETURNS trigger AS $$
          BEGIN
            RAISE EXCEPTION 'INJECTED_PG_ACCOUNT_BALANCE_FAILURE';
          END;
          $$ LANGUAGE plpgsql;
          DROP TRIGGER IF EXISTS test_fail_account_update ON "Account";
          CREATE TRIGGER test_fail_account_update
            BEFORE UPDATE ON "Account"
            FOR EACH ROW EXECUTE FUNCTION test_fail_account_update_fn();
        `);
      },
      removeAccountUpdateFailureTrigger: async () => {
        await pgServer.pg.exec(`
          DROP TRIGGER IF EXISTS test_fail_account_update ON "Account";
          DROP FUNCTION IF EXISTS test_fail_account_update_fn();
        `);
      },
      installAuditInsertFailureTrigger: async () => {
        await pgServer.pg.exec(`
          CREATE OR REPLACE FUNCTION test_fail_audit_insert_fn() RETURNS trigger AS $$
          BEGIN
            RAISE EXCEPTION 'INJECTED_PG_AUDIT_INSERT_FAILURE';
          END;
          $$ LANGUAGE plpgsql;
          DROP TRIGGER IF EXISTS test_fail_audit_insert ON "AuditLog";
          CREATE TRIGGER test_fail_audit_insert
            BEFORE INSERT ON "AuditLog"
            FOR EACH ROW EXECUTE FUNCTION test_fail_audit_insert_fn();
        `);
      },
      removeAuditInsertFailureTrigger: async () => {
        await pgServer.pg.exec(`
          DROP TRIGGER IF EXISTS test_fail_audit_insert ON "AuditLog";
          DROP FUNCTION IF EXISTS test_fail_audit_insert_fn();
        `);
      },
      teardown: async () => {
        await Promise.all([workerA.stop(), workerB.stop()]);
        await db.$disconnect().catch(() => {});
        await pgServer.close();
      },
    };
  },
});
