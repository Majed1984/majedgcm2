import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import childProcess from "child_process";
import { validateProductionSecret } from "./init-env";
import {
  verifyMigrationManifest,
  generateValidatedRuntimeSecrets,
  allocateEphemeralPort,
  verifyAuthenticHistoricalM7File,
  resolveAndVerifyHistoricalM7,
  BUNDLED_HISTORICAL_M7_RELATIVE_PATH,
  sha256File,
  buildIsolatedHistoricalPrismaTree,
  buildInvalidMigrationInventoryDir,
  getLegacyM6FixturePath,
  readLegacyM6FixtureSql,
  loadMigrationManifest,
} from "../scripts/verify-native-postgres-helpers";

describe("Native PostgreSQL Verification Harness, Legacy M6 Fixture & CI Separation", () => {
  it("[EMBEDDED POSTGRESQL — NOT NATIVE] Applies the complete approved M1-M68 inventory and preserves an M10 legacy record on upgrade", async () => {
    const migrations = loadMigrationManifest().migrations;
    for (const legacySeed of [false, true]) {
      const pg = new PGlite();
      try {
        for (const [index, migration] of migrations.entries()) {
          await pg.exec(fs.readFileSync(path.join(process.cwd(), "prisma/migrations", migration.name, "migration.sql"), "utf8"));
          if (legacySeed && index === 9) {
            await pg.exec(`INSERT INTO "Client" (id, code, name, "createdAt", "updatedAt") VALUES ('manifest-upgrade-client', 'MANIFEST-CLI', 'Preserved M10 Client', NOW(), NOW());`);
          }
        }
        // Exercise real migrated tables, including mandatory values and relationships.
        const vocabulary = {
          Project:"DRAFT PLANNING PLANNED NOT_STARTED ACTIVE IN_PROGRESS CLOSING ON_HOLD SUSPENDED COMPLETED CLOSED ARCHIVED CANCELLED",
          ProjectRequisition:"DRAFT SUBMITTED ACCEPTED APPROVED REJECTED PARTIALLY_DISPATCHED DISPATCHED PARTIALLY_FULFILLED FULFILLED CLOSED CANCELLED",
          InvoiceRequest:"DRAFT PENDING SUBMITTED APPROVED CERTIFIED REJECTED INVOICED CANCELLED",
          Milestone:"NOT_STARTED PENDING IN_PROGRESS COMPLETED APPROVED ON_HOLD REJECTED CANCELLED",
          ProjectAmendment:"DRAFT PENDING SUBMITTED APPROVED REJECTED CANCELLED",
          Subcontract:"DRAFT ACTIVE ON_HOLD COMPLETED TERMINATED CLOSED CANCELLED",
          SubcontractIpc:"DRAFT PENDING SUBMITTED APPROVED CERTIFIED REJECTED PAID CANCELLED",
          SubcontractBackcharge:"OPEN PENDING APPROVED DEDUCTED WAIVED CANCELLED"
        };
        await pg.exec(`
          INSERT INTO "User" (id,email,"passwordHash",name,role)
            VALUES ('status-user','status@example.invalid','fixture','Status test','Admin');
          INSERT INTO "Client" (id,code,name,"updatedAt") VALUES ('status-vendor','STATUS-V','Supplier',NOW());
        `);
        const projectId = "Project-DRAFT";
        const subcontractId = "Subcontract-DRAFT";
        const fixtures: Record<string,Record<string,unknown>> = {
          Project: { title:"Test project" },
          ProjectRequisition: { projectId, kind:"EQUIPMENT", title:"Crane", details:"{}", startDate:new Date(),
            requesterId:"status-user", requestedBy:"Status test", payloadHash:"fixture" },
          InvoiceRequest: { projectId, amount:100 },
          Milestone: { projectId, name:"Inspection", estimatedValue:100, estimatedCost:80 },
          ProjectAmendment: { projectId, type:"COST", description:"Variation" },
          Subcontract: { projectId, vendorId:"status-vendor", title:"Test subcontract" },
          SubcontractIpc: { projectId, subcontractId, periodLabel:"2026-12" },
          SubcontractBackcharge: { projectId, subcontractId, description:"Test charge", amount:10, createdBy:"Status test" }
        };
        for (const [table,statuses] of Object.entries(vocabulary)) {
          const insert = async (status:string) => {
            const id = table+"-"+status;
            const row = { id, code:id, status, ...fixtures[table],
              ...(table === "SubcontractBackcharge" ? {} : {updatedAt:new Date()}),
              ...(table === "ProjectRequisition" ? {idempotencyKey:id} : {}) };
            const columns = Object.keys(row).map(k => '"'+k+'"').join(",");
            const params = Object.keys(row).map((_,i)=>"$"+(i+1)).join(",");
            return pg.query(`INSERT INTO "${table}" (${columns}) VALUES (${params})`, Object.values(row));
          };
          for (const status of statuses.split(" ")) await insert(status);
          await expect(insert("INVALID_ENUM_VALUE")).rejects.toMatchObject({ code:"23514", constraint:table+"_status_check" });
        }
        for (const report of ["status-vocabulary-audit", "third-review-exceptions"]) {
          await pg.exec(fs.readFileSync(path.join(process.cwd(),"docs/sql",report+".sql"),"utf8"));
        }
        const tables = await pg.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public'");
        const tableNames = tables.rows.map(row => row.tablename);
        expect(tableNames).toEqual(expect.arrayContaining(["RfqLineSourcing", "PurchaseOrderCharge", "GrnItem", "GrnCharge", "QuoteMarginApproval", "StockInTransit", "SalesReturn", "SalesReturnItem", "PurchaseReturn", "PurchaseReturnItem", "VendorCreditBalance", "VendorQuoteBid", "PayrollBatchSource", "PayrollLoanRecovery", "ManpowerVendorAccrual", "GosiRemittance", "FinalSettlement", "AccommodationCamp", "CampRoom", "CampBedAssignment", "SalesOrder", "IdempotencyRecord", "WorkerLoan", "BankAccount", "WorkerCertification", "EquipmentFuelLog", "ProjectTimeEntry", "EquipmentInspection", "EquipmentTimesheet", "EquipmentPmPlan", "MaintenancePartIssue", "EquipmentDepreciationRun", "BoqItem", "BoqMeasurement", "Subcontract", "SubcontractIpc", "SubcontractBackcharge", "ProjectWipRun", "DailySiteReport", "ProjectRfi", "ProjectSnagItem", "ProjectDlpRecord"]));
        for (const removedPosTable of ["PosSession", "PosSale", "PosSaleItem", "PosPayment"]) {
          expect(tableNames).not.toContain(removedPosTable);
        }
        const constraints = await pg.query<{ conname: string }>("SELECT conname FROM pg_constraint WHERE contype='f'");
        expect(constraints.rows.map(row => row.conname)).toEqual(expect.arrayContaining(["RfqLineSourcing_rfqId_fkey", "PurchaseOrderCharge_purchaseOrderId_fkey", "PurchaseOrderCharge_vendorBillId_fkey", "GrnItem_grnId_fkey", "GrnItem_poItemId_fkey", "GrnCharge_grnId_fkey", "GrnCharge_purchaseOrderId_fkey", "GrnCharge_vendorBillId_fkey", "QuoteMarginApproval_transactionId_fkey", "StockTransfer_salesOrderItemId_fkey", "StockInTransit_transferId_fkey", "StockInTransit_materialId_fkey", "StockInTransit_fromWarehouseId_fkey", "StockInTransit_toWarehouseId_fkey", "SalesReturn_deliveryNoteId_fkey", "SalesReturn_salesOrderId_fkey", "SalesReturnItem_deliveryNoteItemId_fkey", "PurchaseReturn_grnId_fkey", "PurchaseReturn_purchaseOrderId_fkey", "PurchaseReturnItem_grnItemId_fkey", "VendorCreditBalance_purchaseReturnId_fkey", "VendorQuoteBid_rfqId_fkey", "VendorQuoteBid_vendorId_fkey", "SalesOrder_rfqId_fkey", "SalesOrder_transactionId_fkey", "PurchaseOrder_salesOrderId_fkey", "PoItem_salesOrderItemId_fkey", "PurchaseOrder_vendorId_fkey", "Payment_bankAccountId_fkey", "VendorBill_bankAccountId_fkey", "Project_projectManagerId_fkey", "BoqItem_projectId_fkey", "BoqMeasurement_boqItemId_fkey", "Subcontract_vendorId_fkey", "SubcontractIpc_subcontractId_fkey", "ProjectWipRun_projectId_fkey", "ProjectSnagItem_projectId_fkey", "PayrollLoanRecovery_payrollBatchId_fkey", "PayrollLoanRecovery_workerLoanId_fkey", "ManpowerVendorAccrual_vendorId_fkey", "FinalSettlement_workerId_fkey", "CampRoom_campId_fkey", "CampBedAssignment_roomId_fkey"]));
        if (legacySeed) {
          const record = await pg.query<{ name: string }>("SELECT name FROM \"Client\" WHERE id='manifest-upgrade-client'");
          expect(record.rows).toEqual([{ name: "Preserved M10 Client" }]);
        }
      } finally {
        await pg.close();
      }
    }
  }, 60000);

  it("1. Verifies all M1-M68 migration SQL files against prisma/migrations-checksum-manifest.json and rejects drift", () => {
    const result = verifyMigrationManifest(process.cwd());
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.checkedCount).toBe(68);
    expect(loadMigrationManifest().migrations.map(m => m.id)).toEqual(Array.from({ length: 68 }, (_, i) => `M${i + 1}`));
    expect(result.checksums["20261110000000_schema_parity_and_accounting_reconciliation"]).toBe(
      "b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80"
    );

    // Negative check: copy manifest + migrations to temp dir, mutate 1 byte in M7, confirm manifest check fails
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-manifest-drift-"));
    try {
      fs.mkdirSync(path.join(tmpRoot, "prisma", "migrations"), { recursive: true });
      fs.copyFileSync(
        path.join(process.cwd(), "prisma", "migrations-checksum-manifest.json"),
        path.join(tmpRoot, "prisma", "migrations-checksum-manifest.json")
      );
      const manifest = loadMigrationManifest(process.cwd());
      for (const m of manifest.migrations) {
        const dst = path.join(tmpRoot, "prisma", "migrations", m.name);
        fs.mkdirSync(dst, { recursive: true });
        fs.copyFileSync(
          path.join(process.cwd(), "prisma", "migrations", m.name, "migration.sql"),
          path.join(dst, "migration.sql")
        );
      }
      // Tamper M7
      fs.appendFileSync(
        path.join(tmpRoot, "prisma", "migrations", "20261110000000_schema_parity_and_accounting_reconciliation", "migration.sql"),
        "\n-- drift\n"
      );
      const tampered = verifyMigrationManifest(tmpRoot);
      expect(tampered.ok).toBe(false);
      expect(tampered.errors.some((e) => e.includes("Checksum mismatch for M7"))).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("2. Generates distinct cryptographically random JWT_SECRET, CRON_SECRET, and INITIAL_ADMIN_SETUP_TOKEN validated by validateProductionSecret()", () => {
    // Confirm the old hard-coded secrets containing 12345678/abcdef are rejected by the actual validator
    expect(validateProductionSecret("JWT_SECRET", "native-pg-verify-jwt-secret-key-2026-0123456789abcdef")).toMatch(
      /12345678/
    );
    expect(validateProductionSecret("JWT_SECRET", "native-pg-verify-jwt-secret-key-2026-abcdefgh")).toMatch(
      /abcdefgh/
    );

    const s1 = generateValidatedRuntimeSecrets();
    const s2 = generateValidatedRuntimeSecrets();
    expect(s1.jwtSecret).not.toBe(s1.cronSecret);
    expect(s1.jwtSecret).not.toBe(s1.bootstrapSetupToken);
    expect(s1.cronSecret).not.toBe(s1.bootstrapSetupToken);
    expect(s1.jwtSecret).not.toBe(s2.jwtSecret);
    expect(s1.bootstrapSetupToken).not.toBe(s2.bootstrapSetupToken);
    expect(validateProductionSecret("JWT_SECRET", s1.jwtSecret)).toBeNull();
    expect(validateProductionSecret("CRON_SECRET", s1.cronSecret)).toBeNull();
    expect(validateProductionSecret("INITIAL_ADMIN_SETUP_TOKEN", s1.bootstrapSetupToken)).toBeNull();
    expect(validateProductionSecret("JWT_SECRET", s2.jwtSecret)).toBeNull();
    expect(validateProductionSecret("CRON_SECRET", s2.cronSecret)).toBeNull();
    expect(validateProductionSecret("INITIAL_ADMIN_SETUP_TOKEN", s2.bootstrapSetupToken)).toBeNull();
  });

  it("3. Allocates dynamic ephemeral host ports, generates isolated PostgreSQL schema, and builds disposable invalid-inventory trees without mutating repository files", async () => {
    const port = await allocateEphemeralPort();
    expect(port).toBeGreaterThan(1024);

    const repoSchemaPath = path.join(process.cwd(), "prisma", "schema.prisma");
    const repoSchemaBefore = fs.readFileSync(repoSchemaPath, "utf8");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-pg-schema-out-"));
    try {
      const built = buildIsolatedHistoricalPrismaTree({
        destDir: tmpDir,
        stage: "m1_to_m6",
      });
      expect(fs.existsSync(built.schemaPath)).toBe(true);
      const generatedSchema = fs.readFileSync(built.schemaPath, "utf8");
      expect(generatedSchema).toMatch(/provider\s*=\s*"postgresql"/);
      expect(generatedSchema).toMatch(/url\s*=\s*env\("DATABASE_URL"\)/);
      expect(built.includedMigrations).toHaveLength(6);
      expect(built.includedMigrations[0]).toBe("20260811000000_init_postgres");
      expect(built.includedMigrations[5]).toBe("20261109000000_durable_idempotency_issuance_settings");

      // Invalid inventory helper creates a disposable tampered copy without mutating repo migrations
      const invalidRoot = path.join(tmpDir, "invalid-root");
      fs.mkdirSync(path.join(invalidRoot, "prisma"), { recursive: true });
      fs.copyFileSync(
        path.join(process.cwd(), "prisma", "migrations-checksum-manifest.json"),
        path.join(invalidRoot, "prisma", "migrations-checksum-manifest.json")
      );
      const invalidBuilt = buildInvalidMigrationInventoryDir(
        path.join(invalidRoot, "prisma", "migrations")
      );
      expect(invalidBuilt.tamperedMigration).toBe(
        "20261110000000_schema_parity_and_accounting_reconciliation"
      );
      const invalidCheck = verifyMigrationManifest(invalidRoot);
      expect(invalidCheck.ok).toBe(false);
      expect(invalidCheck.errors.some((e) => e.includes("Checksum mismatch for M7"))).toBe(true);

      // Working-tree prisma/schema.prisma and M1-M10 manifest must remain untouched
      expect(fs.readFileSync(repoSchemaPath, "utf8")).toBe(repoSchemaBefore);
      expect(verifyMigrationManifest(process.cwd()).ok).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("4. Rejects unverified or mismatched historical M7 SQL files (never accepts repo M7 or forged SQL as Revision 8)", () => {
    const repoM7Path = path.join(
      process.cwd(),
      "prisma",
      "migrations",
      "20261110000000_schema_parity_and_accounting_reconciliation",
      "migration.sql"
    );
    const repoCheck = verifyAuthenticHistoricalM7File(repoM7Path);
    expect(repoCheck.valid).toBe(false);
    expect(repoCheck.actualSha256).toBe("b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80");
    expect(repoCheck.expectedSha256).toBe("f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-fake-m7-"));
    try {
      const fakeM7 = path.join(tmpDir, "fake-m7.sql");
      fs.writeFileSync(fakeM7, "-- fake historical sql\nSELECT 1;\n", "utf8");
      const preservedDir = path.join(tmpDir, "dest", "prisma");
      fs.mkdirSync(preservedDir, { recursive: true });
      const marker = path.join(preservedDir, "evidence.txt");
      fs.writeFileSync(marker, "retain on rejected input");
      expect(() => buildIsolatedHistoricalPrismaTree({ destDir: path.join(tmpDir, "dest"), stage: "m1_to_m7_historical", historicalM7Path: fakeM7 })).toThrow(/SHA-256 mismatch/);
      expect(fs.readFileSync(marker, "utf8")).toBe("retain on rejected input");
      expect(() => buildIsolatedHistoricalPrismaTree({ destDir: path.join(tmpDir, "dest"), stage: "invalid" as any })).toThrow(/Unsupported historical migration stage/);
      expect(fs.readFileSync(marker, "utf8")).toBe("retain on rejected input");
      expect(verifyAuthenticHistoricalM7File(fakeM7).valid).toBe(false);
      expect(() =>
        buildIsolatedHistoricalPrismaTree({
          destDir: path.join(tmpDir, "tree"),
          stage: "m1_to_m7_historical",
          historicalM7Path: fakeM7,
        })
      ).toThrow(/SHA-256 mismatch/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("5. [SIMULATED POSTGRESQL FIXTURE VALIDATION — NOT NATIVE EVIDENCE] Executes scripts/fixtures/historical-m6-legacy-seed.sql cleanly against actual M1-M6 schema and reconciles cleanly through M7-M10", async () => {
    // Explicitly note: this test runs against disposable in-process PGlite (simulated PostgreSQL)
    // to prove fixture SQL compatibility against the real M1-M6 DDL. It does NOT substitute for
    // native Docker/PostgreSQL Gate 1 or Gate 2 execution.
    const manifest = loadMigrationManifest(process.cwd());
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const prereqs = manifest.historicalMigrationCompatibility.prerequisiteMigrations;
    expect(prereqs).toHaveLength(6);

    const fixturePath = getLegacyM6FixturePath(process.cwd());
    const fixtureSql = readLegacyM6FixtureSql(process.cwd());
    expect(fs.existsSync(fixturePath)).toBe(true);
    const fixtureSqlNoComments = fixtureSql
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    expect(fixtureSql).not.toContain("\\x27");
    expect(fixtureSqlNoComments).not.toContain('"entryNumber"');
    expect(fixtureSqlNoComments).not.toContain('"date"');

    const pg = new PGlite();
    try {
      // 1. Apply actual M1-M6 prerequisite migrations verbatim
      for (const name of prereqs) {
        const sql = fs.readFileSync(path.join(migrationsRoot, name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Confirm M6 created the unique reference index before fixture runs
      const preFixtureIdx = await pg.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
      );
      expect(preFixtureIdx.rows).toHaveLength(1);

      // 2. Execute canonical M6 legacy fixture SQL — must succeed with ZERO errors
      await pg.exec(fixtureSql);

      // Confirm the disposable DB deliberately reconstructed the unindexed duplicate-reference state
      const postFixtureIdx = await pg.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
      );
      expect(postFixtureIdx.rows).toHaveLength(0);

      const seededAccounts = await pg.query<{ id: string; code: string; balance: number }>(
        `SELECT id, code, balance FROM "Account" WHERE id IN ('acc-hist-1200', 'acc-hist-4010') ORDER BY id;`
      );
      expect(seededAccounts.rows).toHaveLength(2);
      expect(Number(seededAccounts.rows[0].balance)).toBe(350);
      expect(Number(seededAccounts.rows[1].balance)).toBe(350);

      const seededClients = await pg.query<{ id: string; code: string }>(
        `SELECT id, code FROM "Client" WHERE id = 'cli-hist-001';`
      );
      expect(seededClients.rows).toHaveLength(1);

      const seededJournals = await pg.query<{
        id: string;
        code: string;
        status: string;
        referenceType: string;
        referenceId: string;
        totalDebit: number;
        totalCredit: number;
      }>(
        `SELECT id, code, status, "referenceType", "referenceId", "totalDebit", "totalCredit"
         FROM "JournalEntry"
         WHERE id IN ('jv-hist-100', 'jv-hist-250')
         ORDER BY id;`
      );
      expect(seededJournals.rows).toHaveLength(2);
      expect(seededJournals.rows[0].status).toBe("POSTED");
      expect(seededJournals.rows[1].status).toBe("POSTED");
      expect(seededJournals.rows[0].referenceType).toBe("INVOICE");
      expect(seededJournals.rows[1].referenceType).toBe("INVOICE");
      expect(seededJournals.rows[0].referenceId).toBe("inv-hist-conflict-1");
      expect(seededJournals.rows[1].referenceId).toBe("inv-hist-conflict-1");
      expect(Number(seededJournals.rows[0].totalDebit)).toBe(100);
      expect(Number(seededJournals.rows[1].totalDebit)).toBe(250);

      const seededLines = await pg.query<{ id: string }>(
        `SELECT id FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-hist-100', 'jv-hist-250');`
      );
      expect(seededLines.rows).toHaveLength(4);

      // 3. Apply current repository M7-M10 migrations over the reconstructed legacy state
      const forwardMigrations = [
        manifest.historicalMigrationCompatibility.migrationName,
        ...manifest.historicalMigrationCompatibility.requiredForwardMigrations,
      ];
      for (const name of forwardMigrations) {
        const sql = fs.readFileSync(path.join(migrationsRoot, name, "migration.sql"), "utf8");
        await pg.exec(sql);
      }

      // Unique index must be restored after M7-M10
      const restoredIdx = await pg.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
      );
      expect(restoredIdx.rows).toHaveLength(1);

      // Both journals, all 4 lines, and the client survive; conflicting journal is quarantined under DISCREPANCY_REVIEW
      const postJournals = await pg.query<{ id: string; status: string; referenceType: string }>(
        `SELECT id, status, "referenceType" FROM "JournalEntry" WHERE id IN ('jv-hist-100', 'jv-hist-250') ORDER BY id;`
      );
      expect(postJournals.rows).toHaveLength(2);
      expect(postJournals.rows[0]).toEqual({
        id: "jv-hist-100",
        status: "POSTED",
        referenceType: "INVOICE",
      });
      expect(postJournals.rows[1]).toEqual({
        id: "jv-hist-250",
        status: "DISCREPANCY_REVIEW",
        referenceType: "DISCREPANCY_INVOICE",
      });

      const postLines = await pg.query<{ id: string }>(
        `SELECT id FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-hist-100', 'jv-hist-250');`
      );
      expect(postLines.rows).toHaveLength(4);

      const postAccounts = await pg.query<{ id: string; balance: number }>(
        `SELECT id, balance FROM "Account" WHERE id IN ('acc-hist-1200', 'acc-hist-4010') ORDER BY id;`
      );
      expect(Number(postAccounts.rows[0].balance)).toBe(100);
      expect(Number(postAccounts.rows[1].balance)).toBe(100);

      const discAudit = await pg.query<{ action: string }>(
        `SELECT action FROM "AuditLog" WHERE entity = 'JournalEntry' AND "entityId" = 'jv-hist-250';`
      );
      expect(discAudit.rows.some((r) => r.action === "DISCREPANCY_FLAGGED")).toBe(true);
    } finally {
      await pg.close();
    }
  });

  it("6. Aligns manifest, on-disk M7, and server.ts compatibility rules, resolves bundled fixture path, and rejects mismatched historical M7 BEFORE Docker/DB", () => {
    const manifest = loadMigrationManifest(process.cwd());
    const compat = manifest.historicalMigrationCompatibility;
    const repoM7Path = path.join(
      process.cwd(),
      "prisma",
      "migrations",
      compat.migrationName,
      "migration.sql"
    );
    const actualRepoM7Sha = sha256File(repoM7Path);
    expect(actualRepoM7Sha).toBe("b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80");
    expect(compat.currentRepositorySha256).toBe(actualRepoM7Sha);
    expect(compat.authenticRevision8Sha256).toBe(
      "f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637"
    );
    expect(compat.requiredForwardMigrations).toEqual([
      "20261111000000_safe_journal_discrepancy_forward_fix",
      "20261112000000_consumed_download_token_forward_fix",
      "20261113000000_enforce_consumed_download_token_uniqueness",
    ]);

    // Confirm server.ts APPROVED_HISTORICAL_MIGRATION_COMPATIBILITY matches manifest verbatim
    const serverSource = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf8");
    expect(serverSource).toContain(`migrationName: "${compat.migrationName}"`);
    expect(serverSource).toContain(`historicalRecordedChecksum: "${compat.authenticRevision8Sha256}"`);
    expect(serverSource).toContain(`approvedCurrentFileChecksum: "${compat.currentRepositorySha256}"`);
    for (const fwd of compat.requiredForwardMigrations) {
      expect(serverSource).toContain(`"${fwd}"`);
    }

    // Repo-level bundled fixture resolution: must NEVER substitute current repo M7
    const repoResolution = resolveAndVerifyHistoricalM7(undefined, process.cwd());
    if (repoResolution.found) {
      expect(repoResolution.source).toBe("bundled-fixture");
      expect(repoResolution.valid).toBe(true);
      expect(repoResolution.actualSha256).toBe(compat.authenticRevision8Sha256);
    } else {
      expect(repoResolution.source).toBe("none");
      expect(repoResolution.valid).toBe(false);
    }

    // Temp workspace tests: bundled fixture auto-detection and strict SHA-256 rejection
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-bundled-hist-"));
    try {
      fs.mkdirSync(path.join(tmpRoot, "prisma"), { recursive: true });
      fs.copyFileSync(
        path.join(process.cwd(), "prisma", "migrations-checksum-manifest.json"),
        path.join(tmpRoot, "prisma", "migrations-checksum-manifest.json")
      );
      const bundledDst = path.join(tmpRoot, BUNDLED_HISTORICAL_M7_RELATIVE_PATH);
      fs.mkdirSync(path.dirname(bundledDst), { recursive: true });
      // Copy current repo M7 into bundled slot — MUST be rejected (never accepted as Revision 8)
      fs.copyFileSync(repoM7Path, bundledDst);

      const bundledInvalid = resolveAndVerifyHistoricalM7(undefined, tmpRoot);
      expect(bundledInvalid.found).toBe(true);
      expect(bundledInvalid.source).toBe("bundled-fixture");
      expect(bundledInvalid.valid).toBe(false);
      expect(bundledInvalid.actualSha256).toBe(actualRepoM7Sha);
      expect(bundledInvalid.error).toMatch(/SHA-256 mismatch/);

      // Explicit non-existent path MUST fail explicitly without falling back silently
      const explicitMissing = resolveAndVerifyHistoricalM7(
        path.join(tmpRoot, "does-not-exist.sql"),
        tmpRoot
      );
      expect(explicitMissing.found).toBe(false);
      expect(explicitMissing.source).toBe("explicit");
      expect(explicitMissing.valid).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    // End-to-end pre-DB validation proof: passing current repo M7 as HISTORICAL_M7_SQL_PATH
    // MUST fail fast (exit 1) BEFORE touching Docker or any database, writing Gate 2 FAIL & Gate 1 UNVERIFIED.
    const artifactsDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-pre-db-reject-"));
    try {
      const scriptPath = path.join(process.cwd(), "scripts", "verify-native-postgres.sh");
      const run = childProcess.spawnSync("bash", [scriptPath, "--full"], {
        cwd: process.cwd(),
        encoding: "utf8",
        env: {
          ...process.env,
          HISTORICAL_M7_SQL_PATH: repoM7Path,
          ARTIFACTS_DIR: artifactsDir,
        },
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("Pre-DB historical M7 validation failed");
      const gateJsonPath = path.join(artifactsDir, "gate-results.json");
      expect(fs.existsSync(gateJsonPath)).toBe(true);
      const gateJson = JSON.parse(fs.readFileSync(gateJsonPath, "utf8"));
      expect(gateJson.historicalM7Source).toBe("explicit");
      expect(gateJson.gates.gate1_native_postgres_and_container.status).toBe("UNVERIFIED");
      expect(gateJson.gates.gate2_authentic_historical_m7_upgrade.status).toBe("FAIL");
    } finally {
      fs.rmSync(artifactsDir, { recursive: true, force: true });
    }
  });

  it("7. [SIMULATED POSTGRESQL — NOT NATIVE EVIDENCE] Rehearses BOTH upgrade starting states (M7->M10 and M8->M10), preserves migration history/records/balances/audits, and proves zero-duplication repeatability", async () => {
    // Explicitly note: this rehearsal executes on disposable in-process PGlite (simulated PostgreSQL).
    // When authentic Revision 8 SQL is present at tests/fixtures/historical/revision-8-m7.sql (verified
    // SHA-256 f1967b1f...), it executes that file; otherwise it explicitly marks m7SqlMode as
    // "simulated-repo-m7-only-authentic-rev8-absent" so authentic Revision 8 is NEVER misrepresented.
    const manifest = loadMigrationManifest(process.cwd());
    const compat = manifest.historicalMigrationCompatibility;
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const fixtureSql = readLegacyM6FixtureSql(process.cwd());

    const resolvedHist = resolveAndVerifyHistoricalM7(undefined, process.cwd());
    expect(resolvedHist.found, "Bundled authentic historical SQL is required").toBe(true);
    expect(resolvedHist.valid).toBe(true);
    expect(resolvedHist.actualSha256).toBe(compat.authenticRevision8Sha256);
    const useAuthenticRev8 = true;
    const m7Sql = fs.readFileSync(resolvedHist.path!, "utf8");
    const m7RecordedChecksum = resolvedHist.actualSha256;
    const m7SqlMode = "authentic-revision-8-m7";

    const applyRecordedMigration = async (
      pg: PGlite,
      name: string,
      sql: string,
      checksum: string
    ) => {
      await pg.exec(sql);
      await pg.query(
        `INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count)
         VALUES ($1, $2, NOW(), $3, 1);`,
        [crypto.randomUUID(), checksum, name]
      );
    };

    const runStartingStateRehearsal = async (startingState: "m7_to_m10" | "m8_to_m10") => {
      const pg = new PGlite();
      try {
        // Create Prisma's _prisma_migrations tracking table
        await pg.exec(`
          CREATE TABLE "_prisma_migrations" (
            "id" VARCHAR(36) NOT NULL PRIMARY KEY,
            "checksum" VARCHAR(64) NOT NULL,
            "finished_at" TIMESTAMPTZ,
            "migration_name" VARCHAR(255) NOT NULL,
            "logs" TEXT,
            "rolled_back_at" TIMESTAMPTZ,
            "started_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            "applied_steps_count" INTEGER NOT NULL DEFAULT 0
          );
        `);

        // 1. Apply M1-M6 through migration order and record authentic checksums
        for (const name of compat.prerequisiteMigrations) {
          const sqlPath = path.join(migrationsRoot, name, "migration.sql");
          await applyRecordedMigration(pg, name, fs.readFileSync(sqlPath, "utf8"), sha256File(sqlPath));
        }

        // 2. Seed M6 legacy state (client, conflicting POSTED journals, 4 lines, accounts at 350)
        await pg.exec(fixtureSql);

        // 3. Apply M7 (authentic Rev 8 if bundled, else explicitly labeled simulated repo M7)
        await applyRecordedMigration(pg, compat.migrationName, m7Sql, m7RecordedChecksum);

        // 4. For State B (m8_to_m10), also apply M8 as part of starting state
        const forwardList = [...compat.requiredForwardMigrations];
        if (startingState === "m8_to_m10") {
          const m8Name = forwardList.shift()!;
          const m8Path = path.join(migrationsRoot, m8Name, "migration.sql");
          await applyRecordedMigration(pg, m8Name, fs.readFileSync(m8Path, "utf8"), sha256File(m8Path));
        }

        // Capture BEFORE snapshot
        const preMigrations = await pg.query<{ migration_name: string; checksum: string }>(
          `SELECT migration_name, checksum FROM "_prisma_migrations" ORDER BY migration_name;`
        );
        const preM7Row = preMigrations.rows.find((r) => r.migration_name === compat.migrationName);
        expect(preM7Row?.checksum).toBe(m7RecordedChecksum);
        expect(preMigrations.rows).toHaveLength(startingState === "m7_to_m10" ? 7 : 8);

        // 5. Apply remaining forward migrations (M8-M10 for State A; M9-M10 for State B)
        for (const fwdName of forwardList) {
          const fwdPath = path.join(migrationsRoot, fwdName, "migration.sql");
          await applyRecordedMigration(pg, fwdName, fs.readFileSync(fwdPath, "utf8"), sha256File(fwdPath));
        }

        const captureSnapshot = async () => {
          const migrations = await pg.query<{ migration_name: string; checksum: string }>(
            `SELECT migration_name, checksum FROM "_prisma_migrations" ORDER BY migration_name;`
          );
          const clients = await pg.query<{ id: string; code: string }>(
            `SELECT id, code FROM "Client" WHERE id = 'cli-hist-001' ORDER BY id;`
          );
          const journals = await pg.query<{
            id: string;
            status: string;
            referenceType: string;
            referenceId: string;
          }>(
            `SELECT id, status, "referenceType", "referenceId" FROM "JournalEntry" WHERE id IN ('jv-hist-100', 'jv-hist-250') ORDER BY id;`
          );
          const lines = await pg.query<{ id: string }>(
            `SELECT id FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-hist-100', 'jv-hist-250') ORDER BY id;`
          );
          const accounts = await pg.query<{ id: string; balance: number }>(
            `SELECT id, balance FROM "Account" WHERE id IN ('acc-hist-1200', 'acc-hist-4010') ORDER BY id;`
          );
          const audits = await pg.query<{ id: string; action: string; entityId: string }>(
            `SELECT id, action, "entityId" FROM "AuditLog" WHERE entity = 'JournalEntry' ORDER BY id;`
          );
          return { migrations, clients, journals, lines, accounts, audits };
        };

        const postUpgrade = await captureSnapshot();

        // Migration history preserved untouched (10 applied, recorded M7 checksum NOT overwritten)
        expect(postUpgrade.migrations.rows).toHaveLength(10);
        const postM7Row = postUpgrade.migrations.rows.find(
          (r) => r.migration_name === compat.migrationName
        );
        expect(postM7Row?.checksum).toBe(m7RecordedChecksum);

        // Business records, journals, lines, account balances, and discrepancy audit preserved
        expect(postUpgrade.clients.rows).toHaveLength(1);
        expect(postUpgrade.journals.rows).toEqual([
          {
            id: "jv-hist-100",
            status: "POSTED",
            referenceType: "INVOICE",
            referenceId: "inv-hist-conflict-1",
          },
          {
            id: "jv-hist-250",
            status: "DISCREPANCY_REVIEW",
            referenceType: "DISCREPANCY_INVOICE",
            referenceId: "inv-hist-conflict-1",
          },
        ]);
        expect(postUpgrade.lines.rows).toHaveLength(4);
        expect(postUpgrade.accounts.rows.map((a) => Number(a.balance))).toEqual([100, 100]);
        expect(
          postUpgrade.audits.rows.some(
            (a) => a.entityId === "jv-hist-250" && a.action === "DISCREPANCY_FLAGGED"
          )
        ).toBe(true);

        // 6. Repeatability check: re-run forward migration SQL (M8, M9, M10) and assert ZERO duplicates
        for (const fwdName of compat.requiredForwardMigrations) {
          const fwdPath = path.join(migrationsRoot, fwdName, "migration.sql");
          await pg.exec(fs.readFileSync(fwdPath, "utf8"));
        }

        const afterRepeat = await captureSnapshot();
        expect(afterRepeat.migrations.rows).toHaveLength(10);
        expect(afterRepeat.clients.rows).toHaveLength(postUpgrade.clients.rows.length);
        expect(afterRepeat.journals.rows).toEqual(postUpgrade.journals.rows);
        expect(afterRepeat.lines.rows).toHaveLength(postUpgrade.lines.rows.length);
        expect(afterRepeat.accounts.rows.map((a) => Number(a.balance))).toEqual([100, 100]);
        expect(afterRepeat.audits.rows).toHaveLength(postUpgrade.audits.rows.length);
      } finally {
        await pg.close();
      }
    };

    await runStartingStateRehearsal("m7_to_m10");
    await runStartingStateRehearsal("m8_to_m10");
  });

  it("8. Verifies verify-native-postgres.sh syntax, CLI modes, zero \\x27 escapes, pre-DB hash validation, complete Gate 1 & Gate 2 checks, and independent CI workflow structure", () => {
    const scriptPath = path.join(process.cwd(), "scripts", "verify-native-postgres.sh");
    const workflowPath = path.join(process.cwd(), ".github", "workflows", "native-postgres-verification.yml");

    // bash -n syntax validation
    const syntaxCheck = childProcess.spawnSync("bash", ["-n", scriptPath], { encoding: "utf8" });
    expect(syntaxCheck.status).toBe(0);

    // Executable CLI smoke checks: --help exits 0; unknown flag fails fast with exit 1
    const helpCheck = childProcess.spawnSync("bash", [scriptPath, "--help"], { encoding: "utf8" });
    expect(helpCheck.status).toBe(0);
    expect(helpCheck.stdout).toContain("--gate1-only");
    expect(helpCheck.stdout).toContain("--full");

    const badFlagCheck = childProcess.spawnSync("bash", [scriptPath, "--definitely-invalid-flag"], {
      encoding: "utf8",
    });
    expect(badFlagCheck.status).toBe(1);
    expect(badFlagCheck.stderr).toContain("Unknown option");

    const scriptContent = fs.readFileSync(scriptPath, "utf8");
    const workflowContent = fs.readFileSync(workflowPath, "utf8");

    // Zero literal \x27 sequences anywhere in the bash script
    expect(scriptContent).not.toContain("\\x27");

    // Must NOT reference non-existent prisma/schema.postgres.prisma or broken M6 columns
    expect(scriptContent).not.toContain("schema.postgres.prisma");
    expect(workflowContent).not.toContain("schema.postgres.prisma");
    expect(scriptContent).not.toContain('"entryNumber"');
    expect(scriptContent).toContain("legacy-fixture-path");

    // Dynamic manifest loading & pre-DB historical M7 validation
    expect(scriptContent).toContain("manifest-compatibility-info");
    expect(scriptContent).toContain("resolve-historical-m7");
    expect(scriptContent.indexOf("resolve-historical-m7")).toBeLessThan(
      scriptContent.indexOf("require_cmd docker")
    );

    // Must NOT contain hardcoded weak secret strings
    expect(scriptContent).not.toContain("0123456789abcdef");
    expect(scriptContent).not.toContain("abcdefgh");

    // Preflight checks & portable SHA-256
    expect(scriptContent).toContain("require_cmd curl");
    expect(scriptContent).toContain("shasum -a 256");

    // Gate 1 independent mode & honest Gate 2 BLOCKED status (never Gate 2 PASS when omitted)
    expect(scriptContent).toContain("--gate1-only");
    expect(scriptContent).toContain('evidenceType: "native-docker-postgres"');
    expect(scriptContent).toContain("BLOCKED (Gate 2)");
    expect(scriptContent).not.toContain("BLOCKED (Gate 1)");

    // Complete Gate 1 checks: non-root, locked local Prisma CLI, both platform-native Prisma clients,
    // real auth login + authorized API, invalid migration inventory 503 (checksum mismatch) -> live recovery 200,
    // DB outage 503->200, graceful SIGTERM shutdown, cleanup exit preservation, & pgVersion/appImageId metadata
    expect(scriptContent).toContain("test -x /app/node_modules/.bin/prisma");
    expect(scriptContent).toContain("--entrypoint /app/node_modules/.bin/prisma");
    expect(scriptContent).not.toContain("--entrypoint npx");
    expect(scriptContent).toContain("chmod -R a+rX");
    expect(scriptContent).toContain("/app/node_modules/.prisma/client/schema.prisma");
    expect(scriptContent).toContain("/app/server/generated/prisma-postgres/schema.prisma");
    expect(scriptContent).toContain("/api/auth/bootstrap-admin");
    expect(scriptContent).toContain("/api/auth/login");
    expect(scriptContent).toContain("/api/auth/me");
    expect(scriptContent).toContain("/api/clients");
    expect(scriptContent).toContain("build-invalid-inventory");
    expect(scriptContent).toContain('"inventoryValid":false');
    expect(scriptContent).toContain("checksum mismatch");
    expect(scriptContent).toContain("fresh-invalid-inv-recovered-ready.json");
    expect(scriptContent).toContain('"dbConnected":false');
    expect(scriptContent).toContain("docker stop --time 15");
    expect(scriptContent).toContain("State.ExitCode");
    expect(scriptContent).toContain("pgVersion:");
    expect(scriptContent).toContain("appImageId:");
    expect(scriptContent).toContain("local exit_code=$?");
    expect(scriptContent).toContain('exit "${exit_code}"');

    // Complete Gate 2 checks: before/after migration & data capture (clients, journals, lines, accounts, audits),
    // explicit status/reference/balance/unique-index/audit assertions, & repeatability
    expect(scriptContent).toContain("hist-${label}-pre-upgrade-data.txt");
    expect(scriptContent).toContain("hist-${label}-post-upgrade-data.txt");
    expect(scriptContent).toContain('FROM "JournalEntryLine"');
    expect(scriptContent).toContain('FROM "AuditLog"');
    expect(scriptContent).toContain("jv-hist-100|POSTED|INVOICE|inv-hist-conflict-1");
    expect(scriptContent).toContain("jv-hist-250|DISCREPANCY_REVIEW|DISCREPANCY_INVOICE|inv-hist-conflict-1");
    expect(scriptContent).toContain("acc-hist-1200|100.00");
    expect(scriptContent).toContain("acc-hist-4010|100.00");
    expect(scriptContent).toContain("POST_IDX_COUNT");
    expect(scriptContent).toContain('"${POST_MIG_COUNT}" != "${EXPECTED_MIGRATION_COUNT}"');
    expect(scriptContent).not.toContain('"${POST_MIG_COUNT}" != "10"');
    expect(scriptContent).toContain("REDEPLOY_AUDIT_COUNT");
    expect(scriptContent).toContain('rehearse_historical_upgrade "m7_to_m10" "m1_to_m7_historical"');
    expect(scriptContent).toContain('rehearse_historical_upgrade "m8_to_m10" "m1_to_m8_historical"');

    // Executable check: when Docker is absent from PATH, --gate1-only exits 1 and records BOTH native gates BLOCKED
    const noDockerArtifacts = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-no-docker-check-"));
    try {
      // Keep Bash/curl/node available even when Docker shares /usr/bin or /bin.
      // The deterministic shim models an installed CLI with an unavailable daemon.
      const shimDir = path.join(noDockerArtifacts, "bin");
      fs.mkdirSync(shimDir);
      fs.writeFileSync(path.join(shimDir, "docker"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      const noDockerRun = childProcess.spawnSync("bash", [scriptPath, "--gate1-only"], {
        cwd: process.cwd(),
        encoding: "utf8",
        env: {
          ...process.env,
          ARTIFACTS_DIR: noDockerArtifacts,
          PATH: `${shimDir}${path.delimiter}${process.env.PATH || ""}`,
        },
      });
      expect(noDockerRun.status).toBe(1);
      expect(noDockerRun.stderr).toContain("Docker daemon is not reachable");
      const gateJson = JSON.parse(
        fs.readFileSync(path.join(noDockerArtifacts, "gate-results.json"), "utf8")
      );
      expect(gateJson.pgVersion).toBe("unavailable");
      expect(gateJson.appImageId).toBe("unbuilt");
      expect(gateJson.gates.gate1_native_postgres_and_container.status).toBe("BLOCKED");
      expect(gateJson.gates.gate2_authentic_historical_m7_upgrade.status).toBe("BLOCKED");
    } finally {
      fs.rmSync(noDockerArtifacts, { recursive: true, force: true });
    }

    // CI workflow: independent static/build/test job, independent Gate 1 job (--gate1-only),
    // bundled fixture auto-detection + pre-DB hash validation, explicit Gate 2 BLOCKED artifact when omitted
    expect(workflowContent).toContain("independent-static-and-tests:");
    expect(workflowContent).toContain("native-postgres-gate1:");
    expect(workflowContent).toContain("native-postgres-gate2-historical:");
    expect(workflowContent).toContain("verification-summary:");
    expect(workflowContent).toContain("tests/fixtures/historical/revision-8-m7.sql");
    expect(workflowContent).toContain("verify-historical-m7");
    expect(workflowContent).toContain("./scripts/verify-native-postgres.sh --gate1-only");
    expect(workflowContent).toContain("./scripts/verify-native-postgres.sh --full");
    expect(workflowContent).toContain("HISTORICAL_M7_SQL_B64");
    expect(workflowContent).toContain("historical_m7_artifact_name");
    expect(workflowContent).toContain("if: always()");
    expect(workflowContent).toContain("verification-artifacts/");
    expect(workflowContent).toContain("UNVERIFIED");
    expect(workflowContent).toContain("BLOCKED");
  });
});

it("verifies migration checksums without initializing or touching a configured database",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"gcm-readonly-manifest-")),dbFile=path.join(dir,"must-not-be-created.db");
 try{const output=childProcess.execFileSync(path.resolve("node_modules/.bin/tsx"),["scripts/verify-native-postgres-helpers.ts","verify-manifest"],{cwd:process.cwd(),env:{...process.env,NODE_ENV:"development",DATABASE_URL:"file:"+dbFile,AUTO_SEED:"false"},encoding:"utf8",timeout:30000});expect(output).toContain("Verified all 68 migration SQL files");expect(fs.existsSync(dbFile)).toBe(false);expect(output).not.toContain("database is now in sync");}finally{fs.rmSync(dir,{recursive:true,force:true});}
});

it("M52 links unique payment and clearing postings and leaves ambiguous or absent journals for review", async()=>{
  const pg=new PGlite();
  try {
    await pg.exec(`CREATE TABLE "Payment"(id text PRIMARY KEY);
      CREATE TABLE "JournalEntry"(id text PRIMARY KEY, "referenceType" text, "referenceId" text, status text DEFAULT 'POSTED');
      CREATE TABLE "PostDatedCheque"(id text PRIMARY KEY,"paymentId" text,"clearedJvId" text);
      INSERT INTO "Payment" VALUES ('a'),('b'),('c'),('d');
      INSERT INTO "PostDatedCheque" VALUES ('cheque','b','2');
      INSERT INTO "JournalEntry" VALUES ('1','PAYMENT','a'),('2','PDC_CLEAR','cheque'),('3','PAYMENT','c'),('4','PAYMENT','c');`);
    await pg.exec(fs.readFileSync('prisma/migrations/20270104000000_payment_posting/migration.sql','utf8'));
    expect((await pg.query('SELECT "journalEntryId" FROM "Payment" ORDER BY id')).rows.map((r:any)=>r.journalEntryId)).toEqual(['1','2',null,null]);
    await expect(pg.exec(`DELETE FROM "JournalEntry" WHERE id='1'`)).rejects.toMatchObject({code:'23001'});
  } finally { await pg.close(); }
},30000);

it("rejects duplicate proposal, active PO and normalized supplier bill using actual index SQL",async()=>{
  const pg=new PGlite();
  try {
    await pg.exec('CREATE TABLE "Proposal"("rfqId" text);CREATE TABLE "PurchaseOrder"("requisitionId" text,status text);CREATE TABLE "VendorBill"("supplierName" text,"vendorBillNo" text);');
    for(const [id,index,values] of [
      ['M47','Proposal_rfqId_unique_nonnull_idx',`"Proposal" VALUES ('rfq'),('rfq')`],
      ['M51','supplier_bill_number_unique',`"VendorBill" VALUES (' ABC ','INV'),('abc','inv ')`],
      ['M53','active_requisition_po',`"PurchaseOrder" VALUES ('r','DRAFT'),('r','APPROVED')`]
    ]) {
      const migration=loadMigrationManifest().migrations.find(m=>m.id===id)!;
      const sql=fs.readFileSync('prisma/migrations/'+migration.name+'/migration.sql','utf8');
      const ddl=sql.split(';').find(stmt=>stmt.includes('CREATE UNIQUE INDEX')&&stmt.includes(index))!;
      await pg.exec(ddl.slice(ddl.indexOf('CREATE UNIQUE INDEX')));
      await expect(pg.exec('INSERT INTO '+values)).rejects.toMatchObject({code:'23505'});
    }
    await pg.exec(`INSERT INTO "PurchaseOrder" VALUES ('r','CANCELLED'),('r','REJECTED'),('r','APPROVED')`);
  } finally { await pg.close(); }
},30000);
