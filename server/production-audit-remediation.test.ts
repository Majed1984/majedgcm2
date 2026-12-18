import "./init-env";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import { execFile } from "child_process";
import { promisify } from "util";
import jwt from "jsonwebtoken";
import { PrismaClient } from "@prisma/client";
import { validateStartupEnv } from "./init-env";
import {
  prisma,
  authenticateToken,
  JWT_SECRET,
  revokeUserSession,
  restoreUserSession,
} from "./utils";
import { getActiveSqliteFilePath } from "./db";
import apiRouter from "./routes/api/index";
import financeRouter from "./routes/finance";
import materialsRouter from "./routes/materials";
import adminRouter from "./routes/admin";
import manpowerRouter from "./routes/manpower";
import { ensureDefaultUsers } from "./routes/auth";
import { AccountingAutomationService } from "./services/accounting-automation.service";
import { ZatcaUblBuilderService } from "./modules/zatca/zatca-ubl-builder.service";
import { decodeZatcaPhase2Tlv } from "./modules/zatca/zatca-qr-tlv.service";
import { gzipFile, uploadToCloudStorage, restoreBackup } from "../scripts/backup-db";

const execFileAsync = promisify(execFile);

let server: http.Server;
let baseUrl: string;

let adminUser: any;
let viewerUser: any;
let pmUser: any;
let procManagerUser: any;

let adminToken: string;
let viewerToken: string;
let pmToken: string;
let procManagerToken: string;

let testClientId: string;
let testProjectId: string;
let testStageId: string;

function createTestExpressApp() {
  const app = express();
  app.use(express.json());
  app.use("/api", authenticateToken);
  app.use("/api", apiRouter);
  app.use("/api/finance", financeRouter);
  app.use("/api/materials", materialsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/manpower", manpowerRouter);
  return app;
}

beforeAll(async () => {
  process.env.ZATCA_SIMULATION_MODE = "true";
  await AccountingAutomationService.ensureChartOfAccounts();

  const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`;

  adminUser = await prisma.user.create({
    data: {
      email: `audit.admin.${suffix}@gcm.sa`,
      name: "Audit Admin",
      role: "Admin",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  viewerUser = await prisma.user.create({
    data: {
      email: `audit.viewer.${suffix}@gcm.sa`,
      name: "Audit Viewer",
      role: "Viewer",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  pmUser = await prisma.user.create({
    data: {
      email: `audit.pm.${suffix}@gcm.sa`,
      name: "Eng. Khalid PM",
      role: "Project Manager",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  procManagerUser = await prisma.user.create({
    data: {
      email: `audit.proc.${suffix}@gcm.sa`,
      name: "Yousef Procurement",
      role: "Procurement Manager",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  adminToken = jwt.sign(
    { id: adminUser.id, email: adminUser.email, role: adminUser.role, name: adminUser.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
  viewerToken = jwt.sign(
    { id: viewerUser.id, email: viewerUser.email, role: viewerUser.role, name: viewerUser.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
  pmToken = jwt.sign(
    { id: pmUser.id, email: pmUser.email, role: pmUser.role, name: pmUser.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
  procManagerToken = jwt.sign(
    { id: procManagerUser.id, email: procManagerUser.email, role: procManagerUser.role, name: procManagerUser.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  const client = await prisma.client.create({
    data: {
      code: `CLI-AUD-${suffix}`,
      name: "Royal Commission Yanbu & Partners <Coastal>",
      type: "CLIENT",
      vatNumber: "300123456700003",
      street: "King Abdulaziz Industrial Avenue",
      buildingNumber: "4200",
      city: "Yanbu Al-Sinaiyah",
      postalZone: "46452",
      country: "SA",
    },
  });
  testClientId = client.id;

  const project = await prisma.project.create({
    data: {
      code: `PRJ-AUD-${suffix}`,
      title: "Yanbu Industrial Port Upgrade",
      clientId: client.id,
      status: "ACTIVE",
      contractValue: 2000000,
    },
  });
  testProjectId = project.id;
  for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:project.id,userId:u.id,assignedBy:"TEST-EXPLICIT-ASSIGNMENT"}});


  const milestone = await prisma.milestone.create({
    data: {
      code: `MLS-AUD-${suffix}`,
      projectId: project.id,
      name: "Phase 1 Marine Piling",
      estimatedValue: 500000,
    },
  });

  const stage = await prisma.stage.create({
    data: {
      code: `STG-AUD-${suffix}`,
      milestoneId: milestone.id,
      name: "Concrete Pile Caps",
      estMaterials: 150000,
      actMaterials: 0,
    },
  });
  testStageId = stage.id;

  const app = createTestExpressApp();

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("GCM Smart ERP3 — Production Release Blocker & Security Audit Remediation", () => {
  it("1. Strict production configuration validation: rejects missing, default, placeholder, repeated-char, and low-entropy secrets, and verifies actual server entry point fail-fast", async () => {
    const validProdDb = "postgresql://gcm_prod:S9vK2pL8mQ4zR7xW5@10.128.0.15:5432/gcm_erp3";
    const strongJwt = "J9#vK2!pL8@mQ4$zR7%tW5^yU3&xN1*bC6(dF0)gH8";
    const strongCron = "C4$zR7%tW5^yU3&xN1*bC6(dF0)gH8!jK2#mP9@qS5";

    // Missing JWT_SECRET
    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SECRET: "",
        CRON_SECRET: strongCron,
      } as any)
    ).toThrow(/JWT_SECRET/);

    // Known hardcoded default JWT_SECRET
    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SECRET: "gcm-erp3-jwt-production-grade-secret-key-2026-auth",
        CRON_SECRET: strongCron,
      } as any)
    ).toThrow(/known default, placeholder/);

    // Known hardcoded default CRON_SECRET
    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SECRET: strongJwt,
        CRON_SECRET: "gcm-cron-production-token-2026-auth",
      } as any)
    ).toThrow(/known default, placeholder/);

    // 16 or 32 repeated characters
    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SECRET: "aaaaaaaaaaaaaaaa",
        CRON_SECRET: strongCron,
      } as any)
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SECRET: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        CRON_SECRET: strongCron,
      } as any)
    ).toThrow(/repeated character|insufficient character diversity/i);

    // Identical JWT_SECRET and CRON_SECRET
    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SECRET: strongJwt,
        CRON_SECRET: strongJwt,
      } as any)
    ).toThrow(/must be distinct/);

    // DATABASE_URL=placeholder or SQLite in production
    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: "placeholder",
        JWT_SECRET: strongJwt,
        CRON_SECRET: strongCron,
      } as any)
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      validateStartupEnv({
        NODE_ENV: "production",
        DATABASE_URL: "file:./dev.db",
        JWT_SECRET: strongJwt,
        CRON_SECRET: strongCron,
      } as any)
    ).toThrow(/postgresql/i);

    // Test actual entry point initialization order by spawning server.ts with NODE_ENV=production and weak config
    let entryPointFailed = false;
    let stderrOutput = "";
    try {
      await execFileAsync(
        process.execPath,
        ["--import", "tsx", path.join(process.cwd(), "server.ts")],
        {
          env: {
            ...process.env,
            NODE_ENV: "production",
            DATABASE_URL: "placeholder",
            JWT_SECRET: "gcm-erp3-jwt-production-grade-secret-key-2026-auth",
            CRON_SECRET: "gcm-cron-production-token-2026-auth",
          },
          timeout: 8000,
        }
      );
    } catch (err: any) {
      entryPointFailed = err.code !== 0;
      stderrOutput = String(err.stderr || err.stdout || err.message);
    }
    expect(entryPointFailed).toBe(true);
    expect(stderrOutput).toMatch(/FATAL: Invalid or missing production configuration/);
  });

  it("2. Authentication enforcement: rejects absent users (401 USER_NOT_FOUND) and database failures (503 AUTH_DB_UNAVAILABLE) without falling back to JWT claims", async () => {
    // Sign a valid JWT for a user ID that does not exist in the database
    const ghostToken = jwt.sign(
      {
        id: "non-existent-ghost-user-9999",
        email: "ghost.nonexistent@gcm.sa",
        role: "Admin",
        name: "Ghost Admin",
      },
      JWT_SECRET,
      { expiresIn: "1h" }
    );

    const ghostRes = await fetch(`${baseUrl}/finance/accounts`, {
      headers: {
        Authorization: `Bearer ${ghostToken}`,
      },
    });
    expect(ghostRes.status).toBe(401);
    const ghostBody = await ghostRes.json();
    expect(ghostBody.code).toBe("USER_NOT_FOUND");

    // Simulate database failure during user lookup in authenticateToken -> must return 503 AUTH_DB_UNAVAILABLE
    const spy = vi.spyOn(prisma.user, "findUnique").mockRejectedValueOnce(new Error("Connection pool exhausted"));
    try {
      const dbFailRes = await fetch(`${baseUrl}/finance/accounts`, {
        headers: {
          Authorization: `Bearer ${adminToken}`,
        },
      });
      expect(dbFailRes.status).toBe(503);
      const dbFailBody = await dbFailRes.json();
      expect(dbFailBody.code).toBe("AUTH_DB_UNAVAILABLE");
    } finally {
      spy.mockRestore();
    }
  });

  it("3. Blocks demo seeding (ensureDefaultUsers) in production", async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(ensureDefaultUsers()).rejects.toThrow(/SECURITY_VIOLATION/);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it("4. Ignores client-supplied x-user-role header impersonation and masks nested SMR costs for Viewer", async () => {
    const createRes = await fetch(`${baseUrl}/procurement/requisitions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pmToken}`,
      },
      body: JSON.stringify({
        projectId: testProjectId,
        stageId: testStageId,
        items: [
          {
            description: "High-Tensile Rebar 16mm",
            quantity: 10,
            unit: "TON",
            estimatedCost: 2500,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const createPayload = await createRes.json();
    const createdSmr = createPayload.requisition || createPayload;

    const listRes = await fetch(`${baseUrl}/procurement/requisitions/${createdSmr.id}`, {
      headers: {
        Authorization: `Bearer ${viewerToken}`,
        "x-user-role": "admin",
      },
    });
    expect(listRes.status).toBe(200);
    const maskedPayload = await listRes.json();
    const maskedSmr = maskedPayload.requisition || maskedPayload;
    expect(maskedSmr.items[0].estimatedCost).toBe("Restricted");
    expect(maskedSmr.stage.estMaterials).toBe("Restricted");

    const approveAttempt = await fetch(
      `${baseUrl}/procurement/requisitions/${createdSmr.id}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${viewerToken}`,
          "x-user-role": "Admin",
        },
      }
    );
    expect(approveAttempt.status).toBe(403);
  });

  it("5. Enforces Separation of Duties (SoD) and immediate session revocation on deactivation", async () => {
    const createRes = await fetch(`${baseUrl}/procurement/requisitions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${procManagerToken}`,
      },
      body: JSON.stringify({
        projectId: testProjectId,
        stageId: testStageId,
        items: [
          {
            description: "Epoxy Coated Tie Wire",
            quantity: 20,
            unit: "ROLL",
            estimatedCost: 150,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const smrPayload = await createRes.json();
    const smr = smrPayload.requisition || smrPayload;

    const selfApproveRes = await fetch(
      `${baseUrl}/procurement/requisitions/${smr.id}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${procManagerToken}`,
        },
      }
    );
    expect(selfApproveRes.status).toBe(403);
    const selfApproveData = await selfApproveRes.json();
    expect(selfApproveData.code).toBe("SOD_VIOLATION");

    const validApproveRes = await fetch(
      `${baseUrl}/procurement/requisitions/${smr.id}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
      }
    );
    expect(validApproveRes.status).toBe(200);

    // Deactivate viewerUser via Admin endpoint
    const deactRes = await fetch(`${baseUrl}/admin/users/${viewerUser.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    });
    expect(deactRes.status).toBe(200);

    const blockedRes = await fetch(`${baseUrl}/procurement/requisitions`, {
      headers: {
        Authorization: `Bearer ${viewerToken}`,
      },
    });
    expect([401, 403]).toContain(blockedRes.status);

    await fetch(`${baseUrl}/admin/users/${viewerUser.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: true }),
    });
    restoreUserSession(viewerUser.id, viewerUser.email);
  });

  it("6. Persistent payment idempotency across server restarts & payload mismatch rejection (409)", async () => {
    const irr6 = await prisma.invoiceReadyRecord.create({
      data: {
        code: `IRR-TEST-6-${Date.now().toString().slice(-6)}`,
        clientId: testClientId,
        amount: 100,
        status: "PENDING",
      },
    });
    const createInvRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        clientId: testClientId,
        amount: 100,
        invoiceReadyRecordId: irr6.id,
      }),
    });
    expect(createInvRes.status).toBe(200);
    const inv = await createInvRes.json();

    const issueRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/issue`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });
    expect(issueRes.status).toBe(200);

    const idemKey = `IDEM-PERSIST-${Date.now()}`;
    const pay1Res = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({ amount: 100 }),
    });
    expect(pay1Res.status).toBe(200);
    const pay1Data = await pay1Res.json();
    expect(pay1Data.invoiceStatus).toBe("PARTIAL");
    expect(pay1Data.grossAmount).toBe(115);
    expect(pay1Data.cumulativePaid).toBe(100);
    expect(pay1Data.remainingBalance).toBe(15);

    // Verify idempotency record is persisted in database
    const persistedIdem = await prisma.paymentIdempotencyRecord.findUnique({
      where: {
        invoiceId_idempotencyKey: {
          invoiceId: inv.id,
          idempotencyKey: idemKey,
        },
      },
    });
    expect(persistedIdem).toBeTruthy();
    expect(persistedIdem?.paymentId).toBe(pay1Data.id);

    // Start a brand-new Express server instance (simulating process restart) and replay the same Idempotency-Key
    const restartApp = createTestExpressApp();
    const restartServer = await new Promise<http.Server>((resolve) => {
      const s = restartApp.listen(0, () => resolve(s));
    });
    const restartPort = (restartServer.address() as any).port;
    const restartBaseUrl = `http://127.0.0.1:${restartPort}/api`;

    try {
      const replayRes = await fetch(`${restartBaseUrl}/finance/invoices/${inv.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify({ amount: 100 }),
      });
      expect(replayRes.status).toBe(200);
      const replayData = await replayRes.json();
      expect(replayData.idempotentReplay).toBe(true);
      expect(replayData.id).toBe(pay1Data.id);
      expect(replayData.cumulativePaid).toBe(100);

      // Reuse the same Idempotency-Key with a DIFFERENT payload (amount: 15 instead of 100) -> must reject with 409
      const mismatchRes = await fetch(`${restartBaseUrl}/finance/invoices/${inv.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify({ amount: 15 }),
      });
      expect(mismatchRes.status).toBe(409);
      const mismatchData = await mismatchRes.json();
      expect(mismatchData.code).toBe("IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");
    } finally {
      await new Promise<void>((resolve) => restartServer.close(() => resolve()));
    }

    // Complete remaining SAR 15 payment with a fresh key
    const pay2Res = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "Idempotency-Key": `${idemKey}-FINAL`,
      },
      body: JSON.stringify({ amount: 15 }),
    });
    expect(pay2Res.status).toBe(200);
    const pay2Data = await pay2Res.json();
    expect(pay2Data.invoiceStatus).toBe("PAID");
    expect(pay2Data.cumulativePaid).toBe(115);
    expect(pay2Data.remainingBalance).toBe(0);
  });

  it("7. Multi-process database concurrency: two independent server OS processes competing to pay the same invoice cannot overpay", async () => {
    // Create and issue a SAR 100 Net (SAR 115 Gross) invoice
    const irr7 = await prisma.invoiceReadyRecord.create({
      data: {
        code: `IRR-TEST-7-${Date.now().toString().slice(-6)}`,
        clientId: testClientId,
        amount: 100,
        status: "PENDING",
      },
    });
    const createRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        clientId: testClientId,
        amount: 100,
        invoiceReadyRecordId: irr7.id,
      }),
    });
    expect(createRes.status).toBe(200);
    const inv = await createRes.json();

    const issueRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/issue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(issueRes.status).toBe(200);

    // Write a standalone worker script that starts its own PrismaClient + Express finance router in a separate OS process
    // and submits a SAR 80 payment against the same SQLite database.
    const workerScriptPath = path.join(process.cwd(), "server", `.tmp-payment-worker-${Date.now()}.ts`);
    fs.writeFileSync(
      workerScriptPath,
      `
      import express from "express";
      import http from "http";
      import { prisma, initializeDatabasePragmas } from "./db";
      import financeRouter from "./routes/finance";
      import { authenticateToken } from "./utils";

      async function run() {
        await initializeDatabasePragmas();
        const invoiceId = process.argv[2];
        const token = process.argv[3];
        const amount = Number(process.argv[4]);

        const app = express();
        app.use(express.json());
        app.use("/api", authenticateToken);
        app.use("/api/finance", financeRouter);

        const srv = await new Promise<http.Server>((resolve) => {
          const s = app.listen(0, () => resolve(s));
        });
        const port = (srv.address() as any).port;

        const res = await fetch(\`http://127.0.0.1:\${port}/api/finance/invoices/\${invoiceId}/payments\`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: \`Bearer \${token}\`,
          },
          body: JSON.stringify({ amount, idempotencyKey: "payment-worker-"+process.pid }),
        });
        const body = await res.json();
        console.log(JSON.stringify({ status: res.status, body }));
        await new Promise<void>((resolve) => srv.close(() => resolve()));
        await prisma.$disconnect();
        process.exit(0);
      }
      run().catch(async (err) => {
        console.log(JSON.stringify({ status: 500, body: { error: err?.message || String(err) } }));
        try { await prisma.$disconnect(); } catch {}
        process.exit(0);
      });
      `
    );

    try {
      const runWorker = async () => {
        try {
          return await execFileAsync(process.execPath, ["--import", "tsx", workerScriptPath, inv.id, adminToken, "80"], {
            env: { ...process.env },
            timeout: 15000,
          });
        } catch (e: any) {
          console.error("Worker process error:", e?.stdout, e?.stderr, e?.message);
          throw new Error(`Worker failed: ${e?.stderr || e?.stdout || e?.message}`);
        }
      };

      // Launch TWO separate OS processes simultaneously attempting to pay SAR 80 each on the SAR 115 Gross invoice
      const [proc1, proc2] = await Promise.all([runWorker(), runWorker()]);

      const out1 = JSON.parse(proc1.stdout.trim().split("\n").pop()!);
      const out2 = JSON.parse(proc2.stdout.trim().split("\n").pop()!);

      const statuses = [out1.status, out2.status].sort();
      expect(statuses).toEqual([200, 400]);

      const failedOut = out1.status === 400 ? out1 : out2;
      expect(failedOut.body.code).toBe("OVERPAYMENT_REJECTED");

      const paymentsInDb = await prisma.payment.findMany({ where: { invoiceId: inv.id } });
      expect(paymentsInDb).toHaveLength(1);
      expect(paymentsInDb[0].amount).toBe(80);
    } finally {
      if (fs.existsSync(workerScriptPath)) {
        fs.unlinkSync(workerScriptPath);
      }
    }
  }, 25000);

  it("8. Durable invoice issuance: prevents duplicate gateway submissions under concurrency and recovers safely from post-gateway persistence failure", async () => {
    // Part A: Concurrent issuance requests on the same draft invoice
    const irr8a = await prisma.invoiceReadyRecord.create({
      data: {
        code: `IRR-TEST-8A-${Date.now().toString().slice(-6)}`,
        clientId: testClientId,
        amount: 2000,
        status: "PENDING",
      },
    });
    const createRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        clientId: testClientId,
        amount: 2000,
        invoiceReadyRecordId: irr8a.id,
      }),
    });
    expect(createRes.status).toBe(200);
    const concurrentInv = await createRes.json();

    const concurrentIssueResults = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        fetch(`${baseUrl}/finance/invoices/${concurrentInv.id}/issue`, {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      )
    );

    const okResponses = concurrentIssueResults.filter((r) => r.status === 200);
    const conflictResponses = concurrentIssueResults.filter((r) => r.status === 409 || r.status === 400);
    expect(okResponses).toHaveLength(1);
    expect(conflictResponses).toHaveLength(4);

    // Verify only 1 JournalEntry was created for the invoice
    const jvsForConcurrentInv = await prisma.journalEntry.findMany({
      where: { referenceType: "INVOICE", referenceId: concurrentInv.id },
    });
    expect(jvsForConcurrentInv).toHaveLength(1);

    // Part B: Post-gateway persistence failure recovery (SUBMITTED_ACCEPTED -> ISSUED)
    const irr8b = await prisma.invoiceReadyRecord.create({
      data: {
        code: `IRR-TEST-8B-${Date.now().toString().slice(-6)}`,
        clientId: testClientId,
        amount: 5000,
        status: "PENDING",
      },
    });
    const createRecRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        clientId: testClientId,
        amount: 5000,
        invoiceReadyRecordId: irr8b.id,
      }),
    });
    expect(createRecRes.status).toBe(200);
    const recoveryInv = await createRecRes.json();

    // Trigger issuance with simulated database failure immediately after gateway acceptance
    const failAfterGatewayRes = await fetch(`${baseUrl}/finance/invoices/${recoveryInv.id}/issue`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "x-simulate-post-gateway-db-failure": "true",
      },
    });
    expect(failAfterGatewayRes.status).toBe(500);
    const failBody = await failAfterGatewayRes.json();
    expect(failBody.code).toBe("POST_GATEWAY_PERSISTENCE_FAILED");

    // Verify invoice is in SUBMITTED_ACCEPTED state with accepted artifacts preserved, but not yet marked isIssued
    const midStateInv = await prisma.financeInvoice.findUnique({ where: { id: recoveryInv.id } });
    expect(midStateInv?.isIssued).toBe(false);
    expect(midStateInv?.issuanceStatus).toBe("SUBMITTED_ACCEPTED");
    expect(midStateInv?.zatcaUuid).toBeTruthy();
    expect(midStateInv?.zatcaInvoiceHash).toBeTruthy();
    expect(midStateInv?.zatcaQrCode).toBeTruthy();
    expect(midStateInv?.zatcaSignedXml).toContain("<Invoice");

    const preservedUuid = midStateInv!.zatcaUuid!;
    const preservedHash = midStateInv!.zatcaInvoiceHash!;
    const preservedXml = midStateInv!.zatcaSignedXml!;

    // Race recovery requests against the same accepted gateway artifacts.
    const retries = await Promise.all(Array.from({length:5},()=>fetch(`${baseUrl}/finance/invoices/${recoveryInv.id}/issue`, {
      method: "POST", headers: { Authorization: `Bearer ${adminToken}` },
    })));
    expect(retries.filter(r=>r.status===200)).toHaveLength(1);
    expect(retries.filter(r=>[400,409].includes(r.status))).toHaveLength(4);
    const retryRes = retries.find(r=>r.status===200)!;
    expect(await prisma.auditLog.count({where:{entity:'FinanceInvoice',entityId:recoveryInv.id,action:'RECOVER_ISSUANCE'}})).toBe(1);
    const retryData = await retryRes.json();
    expect(retryData.recoveredFromAcceptedSubmission).toBe(true);
    expect(retryData.isIssued).toBe(true);
    expect(retryData.issuanceStatus).toBe("ISSUED");
    expect(retryData.zatcaUuid).toBe(preservedUuid);
    expect(retryData.zatcaInvoiceHash).toBe(preservedHash);

    const jvsAfterRecovery = await prisma.journalEntry.findMany({
      where: { referenceType: "INVOICE", referenceId: recoveryInv.id },
    });
    expect(jvsAfterRecovery).toHaveLength(1);
    expect(jvsAfterRecovery[0].totalDebit).toBe(5750);

    const xmlRes = await fetch(`${baseUrl}/finance/invoices/${recoveryInv.id}/ubl-xml`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(xmlRes.status).toBe(200);
    const downloadedXml = await xmlRes.text();
    expect(downloadedXml).toBe(preservedXml);
  });

  it("9. Authoritative multi-line invoice integration & rejection of missing seller/buyer registration or address data", async () => {
    // Create a 3-line invoice:
    // Line 1: 10 MTR * 125.50 = 1255.00 SAR (VAT 188.25)
    // Line 2: 4 DAY * 600.00 = 2400.00 SAR (VAT 360.00)
    // Line 3: 2.5 PCE * 199.90 = 499.75 SAR (VAT 74.96)
    // Total Net = 4154.75 SAR, Total VAT = 623.21 SAR, Gross = 4777.96 SAR
    const irr9 = await prisma.invoiceReadyRecord.create({
      data: {
        code: `IRR-TEST-9-${Date.now().toString().slice(-6)}`,
        clientId: testClientId,
        amount: 4154.75,
        status: "PENDING",
      },
    });
    const multiLineRes = await fetch(`${baseUrl}/finance/invoices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        clientId: testClientId,
        amount: 4154.75,
        invoiceReadyRecordId: irr9.id,
        lines: [
          {
            description: "High-Pressure Carbon Steel Piping & Welding",
            quantity: 10,
            unitCode: "MTR",
            unitPrice: 125.5,
          },
          {
            description: "Certified NDT Ultrasonic Testing Crew",
            quantity: 4,
            unitCode: "DAY",
            unitPrice: 600.0,
          },
          {
            description: "Flange Isolation Gasket Kit <ANSI 600>",
            quantity: 2.5,
            unitCode: "PCE",
            unitPrice: 199.9,
          },
        ],
      }),
    });
    expect(multiLineRes.status).toBe(200);
    const multiInv = await multiLineRes.json();
    expect(multiInv.lines).toHaveLength(3);
    expect(multiInv.amount).toBe(4154.75);
    expect(multiInv.vatAmount).toBe(623.21);
    expect(multiInv.grossAmount).toBe(4777.96);

    // Issue via /zatca-sign and verify XML, QR TLV, and GL consistency
    const signRes = await fetch(`${baseUrl}/finance/invoices/${multiInv.id}/zatca-sign`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(signRes.status).toBe(200);
    const signBody = await signRes.json();

    // Verify all 3 authoritative lines appear in signed UBL 2.1 XML
    expect(signBody.ublXml).toContain("High-Pressure Carbon Steel Piping &amp; Welding");
    expect(signBody.ublXml).toContain("Certified NDT Ultrasonic Testing Crew");
    expect(signBody.ublXml).toContain("Flange Isolation Gasket Kit &lt;ANSI 600&gt;");
    expect(signBody.ublXml).toContain('<cbc:InvoicedQuantity unitCode="MTR">10.00</cbc:InvoicedQuantity>');
    expect(signBody.ublXml).toContain('<cbc:InvoicedQuantity unitCode="DAY">4.00</cbc:InvoicedQuantity>');
    expect(signBody.ublXml).toContain('<cbc:InvoicedQuantity unitCode="PCE">2.50</cbc:InvoicedQuantity>');
    expect(signBody.ublXml).toContain("ds:SignatureValue");

    // Verify Phase 2 9-tag QR TLV matches XML & GL totals
    const qrTags = decodeZatcaPhase2Tlv(signBody.qrCode);
    expect(qrTags[4].toString("utf-8")).toBe("4777.96");
    expect(qrTags[5].toString("utf-8")).toBe("623.21");
    expect(qrTags[7].length).toBeGreaterThan(30); // ECDSA signature
    expect(qrTags[8].length).toBeGreaterThan(30); // Public Key DER

    // Verify GL JournalEntry matches exact Net, VAT, and Gross
    expect(signBody.journalEntry.totalDebit).toBe(4777.96);
    expect(signBody.journalEntry.totalCredit).toBe(4777.96);

    // Verify client with MISSING vatNumber or address is rejected with 422 (no fabricated default substitution)
    const missingVatClient = await prisma.client.create({
      data: {
        code: `CLI-NOVAT-${Date.now().toString().slice(-5)}`,
        name: "Unregistered Buyer LLC",
        type: "CLIENT",
        vatNumber: null, // Missing VAT number!
      },
    });
    const missingVatInv = await prisma.financeInvoice.create({
      data: {
        code: `INV-NOVAT-${Date.now().toString().slice(-5)}`,
        clientId: missingVatClient.id,
        amount: 500,
        status: "DRAFT",
        isIssued: false,
      },
    });

    const rejectRes = await fetch(`${baseUrl}/finance/invoices/${missingVatInv.id}/issue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(rejectRes.status).toBe(422);
    const rejectBody = await rejectRes.json();
    expect(rejectBody.code).toBe("ZATCA_CLEARANCE_REJECTED");
  });

  it("10. Inventory concurrency & movement enum validation: rejects invalid movement types and prevents negative stock", async () => {
    const createMatRes = await fetch(`${baseUrl}/materials`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: "Concurrency Test Steel Plate",
        quantity: 100,
        minStock: 10,
        unitCost: 500,
        unit: "PCS",
      }),
    });
    expect(createMatRes.status).toBe(200);
    const material = await createMatRes.json();

    const badTypeRes = await fetch(`${baseUrl}/materials/${material.id}/movements`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        type: "ADJUST_FREE",
        quantity: 10,
      }),
    });
    expect(badTypeRes.status).toBe(400);
    for (const path of ["receive", "movements"]) {
      const receipt = await fetch(`${baseUrl}/materials/${material.id}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ type: "RECEIVE", quantity: 10 }),
      });
      expect(receipt.status).toBe(409);
      expect((await receipt.json()).code).toBe("GOODS_RECEIPT_REQUIRED");
    }

    const concurrentResponses = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        fetch(`${baseUrl}/materials/${material.id}/issue`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ quantity: 60 }),
        })
      )
    );

    const succeeded = concurrentResponses.filter((r) => r.status === 201);
    const rejected = concurrentResponses.filter((r) => r.status === 400);
    expect(succeeded.length).toBe(1);
    expect(rejected.length).toBe(4);

    const updatedMat = await prisma.material.findUnique({ where: { id: material.id } });
    expect(updatedMat?.quantity).toBe(40);
  });

  it("11. Durable administrator settings: validates input (400), persists in SystemSetting table across restarts, rolls back on DB/audit error (500), and applies to invoices & expiry workflows", async () => {
    // 1. Validation rejection (invalid VAT number or out-of-range vatRate)
    const invalidRes = await fetch(`${baseUrl}/admin/settings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        vatRegistrationNumber: "12345", // Invalid: must be 15 digits starting and ending with 3
      }),
    });
    expect(invalidRes.status).toBe(400);
    const invalidBody = await invalidRes.json();
    expect(invalidBody.code).toBe("INVALID_SETTINGS_PAYLOAD");

    // 2. Durable persistence in SystemSetting table
    const putRes = await fetch(`${baseUrl}/admin/settings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        companyName: "GCM Yanbu Industrial Holdings",
        city: "Yanbu Al-Sinaiyah",
        iqamaExpiryWarningDays: 60,
      }),
    });
    expect(putRes.status).toBe(200);

    const dbSetting = await prisma.systemSetting.findUnique({ where: { key: "global_settings" } });
    expect(dbSetting).toBeTruthy();
    const parsedDbSetting = JSON.parse(dbSetting!.value);
    expect(parsedDbSetting.companyName).toBe("GCM Yanbu Industrial Holdings");
    expect(parsedDbSetting.iqamaExpiryWarningDays).toBe(60);

    const getRes = await fetch(`${baseUrl}/admin/settings`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(getRes.status).toBe(200);
    const settings = await getRes.json();
    expect(settings.companyName).toBe("GCM Yanbu Industrial Holdings");
    expect(settings.city).toBe("Yanbu Al-Sinaiyah");
    expect(settings.iqamaExpiryWarningDays).toBe(60);

    // 3. Simulate audit/persistence failure during PUT /api/admin/settings -> must return 500 and roll back upsert
    const failPutRes = await fetch(`${baseUrl}/admin/settings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        companyName: "Should Rollback Co.",
        __simulatePersistenceFailure: true,
      }),
    });
    expect(failPutRes.status).toBe(500);

    const afterRollback = await prisma.systemSetting.findUnique({ where: { key: "global_settings" } });
    expect(JSON.parse(afterRollback!.value).companyName).toBe("GCM Yanbu Industrial Holdings");

    // 4. Verify saved iqamaExpiryWarningDays (60 days) is applied in manpower action-items expiry workflow
    const in45Days = new Date();
    in45Days.setDate(in45Days.getDate() + 45);
    const worker = await prisma.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER",
        code: `WRK-EXP-${Date.now().toString().slice(-5)}`,
        first_name: "Saleh",
        last_name: "Al-Yami",
        full_name: "Saleh Al-Yami",
        iqama_number: "2499887766",
        iqama_expiry: in45Days,
        status: "ACTIVE",
      },
    });

    const actionItemsRes = await fetch(`${baseUrl}/manpower/dashboard/action-items`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(actionItemsRes.status).toBe(200);
    const actionItems = await actionItemsRes.json();
    const flaggedIqama = actionItems.expiringWorkerDocuments.find(
      (d: any) => d.workerId === worker.id && d.documentType === "Iqama"
    );
    expect(flaggedIqama).toBeDefined();
  });

  it("12. Backup & restore acceptance: tests upload failure, remote checksum mismatch failure, and full backup + restore into an isolated database with record & balance verification", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-backup-acceptance-"));
    const remoteDir = path.join(tmpDir, "remote");
    const gzPath = path.join(tmpDir, "gcm-erp-backup-live.db.gz");
    const restoredDbPath = path.join(tmpDir, "restored-isolated.db");

    // Create a local mock HTTP server to test GCS upload failure (500) and remote checksum mismatch
    let mockServerMode: "FAIL_UPLOAD" | "CORRUPT_CHECKSUM" = "FAIL_UPLOAD";
    const mockCloudServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        if (mockServerMode === "FAIL_UPLOAD") {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("Simulated cloud storage outage");
          return;
        }
        // Return a corrupted MD5 ETag to trigger remote verification failure
        res.writeHead(200, {
          ETag: '"00000000000000000000000000000000"',
        });
        res.end("OK");
      });
    });

    await new Promise<void>((resolve) => mockCloudServer.listen(0, () => resolve()));
    const mockCloudPort = (mockCloudServer.address() as any).port;

    await prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE);");
    const liveDbPath = await getActiveSqliteFilePath(prisma);
    const tempSnapshotPath = path.join(tmpDir, "live-copy.db");
    fs.copyFileSync(liveDbPath, tempSnapshotPath);
    await gzipFile(tempSnapshotPath, gzPath, true);

    const prevRemoteDir = process.env.BACKUP_REMOTE_DIR;
    const prevGcsBucket = process.env.GCS_BUCKET_NAME;
    const prevGcsUrl = process.env.GCS_UPLOAD_URL;

    try {
      // A. Test upload failure (HTTP 500)
      delete process.env.BACKUP_REMOTE_DIR;
      process.env.GCS_BUCKET_NAME = "gcm-test-dr-bucket";
      process.env.GCS_UPLOAD_URL = `http://127.0.0.1:${mockCloudPort}/upload`;
      mockServerMode = "FAIL_UPLOAD";

      await expect(uploadToCloudStorage(gzPath, "gcm-erp-backup-live.db.gz")).rejects.toThrow();

      // B. Test remote checksum verification failure (corrupted ETag)
      mockServerMode = "CORRUPT_CHECKSUM";
      await expect(uploadToCloudStorage(gzPath, "gcm-erp-backup-live.db.gz")).rejects.toThrow(
        /checksum mismatch/i
      );

      // C. Full off-site transfer, retrieval, and restore into an isolated SQLite database
      delete process.env.GCS_BUCKET_NAME;
      delete process.env.GCS_UPLOAD_URL;
      process.env.BACKUP_REMOTE_DIR = remoteDir;

      const uploadRes = await uploadToCloudStorage(gzPath, "gcm-erp-backup-live.db.gz");
      expect(uploadRes.success).toBe(true);
      expect(uploadRes.remoteMd5).toBe(uploadRes.localMd5);
      expect(uploadRes.remoteSha256).toBe(uploadRes.localSha256);

      const restoreRes = await restoreBackup(uploadRes.remotePath, restoredDbPath);
      expect(restoreRes.success).toBe(true);
      expect(restoreRes.engine).toBe("sqlite");

      // Connect an independent PrismaClient to the restored isolated database and verify integrity, counts, and GL balances
      const restoredPrisma = new PrismaClient({
        datasources: {
          db: { url: `file:${restoredDbPath}` },
        },
      });

      try {
        const integrityRows = await restoredPrisma.$queryRawUnsafe<Array<{ integrity_check: string }>>(
          "PRAGMA integrity_check;"
        );
        expect(integrityRows[0]?.integrity_check).toBe("ok");

        const [
          srcUsers,
          restUsers,
          srcInvoices,
          restInvoices,
          srcPayments,
          restPayments,
          srcJvs,
          restJvs,
          srcAccounts,
          restAccounts,
        ] = await Promise.all([
          prisma.user.count(),
          restoredPrisma.user.count(),
          prisma.financeInvoice.count(),
          restoredPrisma.financeInvoice.count(),
          prisma.payment.count(),
          restoredPrisma.payment.count(),
          prisma.journalEntry.count(),
          restoredPrisma.journalEntry.count(),
          prisma.account.findMany({ orderBy: { code: "asc" } }),
          restoredPrisma.account.findMany({ orderBy: { code: "asc" } }),
        ]);

        expect(restUsers).toBe(srcUsers);
        expect(restInvoices).toBe(srcInvoices);
        expect(restPayments).toBe(srcPayments);
        expect(restJvs).toBe(srcJvs);
        expect(restAccounts.map((a) => ({ code: a.code, balance: a.balance }))).toEqual(
          srcAccounts.map((a) => ({ code: a.code, balance: a.balance }))
        );
      } finally {
        await restoredPrisma.$disconnect();
      }
    } finally {
      await new Promise<void>((resolve) => mockCloudServer.close(() => resolve()));
      if (prevRemoteDir === undefined) delete process.env.BACKUP_REMOTE_DIR;
      else process.env.BACKUP_REMOTE_DIR = prevRemoteDir;
      if (prevGcsBucket === undefined) delete process.env.GCS_BUCKET_NAME;
      else process.env.GCS_BUCKET_NAME = prevGcsBucket;
      if (prevGcsUrl === undefined) delete process.env.GCS_UPLOAD_URL;
      else process.env.GCS_UPLOAD_URL = prevGcsUrl;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
