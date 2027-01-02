import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

function bundleServerForReconciliationTest(): void {
  const localEsbuild = path.join(
    process.cwd(),
    "node_modules",
    ".bin",
    process.platform === "win32" ? "esbuild.cmd" : "esbuild"
  );
  execFileSync(
    fs.existsSync(localEsbuild) ? localEsbuild : "npx",
    [
      ...(fs.existsSync(localEsbuild) ? [] : ["esbuild"]),
      "server.ts",
      "--bundle",
      "--platform=node",
      "--format=cjs",
      "--packages=external",
      "--sourcemap",
      "--outfile=dist/server.cjs",
    ],
    { cwd: process.cwd(), stdio: "pipe" }
  );
}

describe("Workstream 1 & 2: PostgreSQL Fresh Install, Legacy Upgrade & Transactional Integrity", () => {
  const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
  const manifestPath = path.join(process.cwd(), "prisma", "migrations-checksum-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as {
    migrations: Array<{ id: string; name: string; sha256: string }>;
  };
  const migrationDirs = manifest.migrations.map((m) => m.name);

  // Independent hard-coded SHA-256 ledger of historical migrations (M1..M64).
  // Kept strictly separate from prisma/migrations-checksum-manifest.json so editing
  // an existing migration and the manifest together STILL fails verification.
  const PINNED_HISTORICAL_MIGRATION_CHECKSUMS: Record<string, string> = {
    "20260811000000_init_postgres": "27e046cf03d98cb19f5063f270f619bbc1807508b4e5c5b770747f75150a8883",
    "20261021000000_add_stage_cost_line_item": "682e49d105d47cbf821eec50de94449b93599ded120dc66cbe2244ad066d0bc3",
    "20261101000000_smr_vendor_bill_ipc_backfill": "70a5751bf79f5c1cbb34f480ebf7702feb6bae52ec927645395327131f860f3f",
    "20261101010000_automated_data_repair_and_reconciliation": "e709b91cc7e739acf2eb9587f625397dd3c81146483caeae01c9ddb93a0ddc1f",
    "20261108000000_unify_ready_record_columns": "b20e70cc8c63ed2211b21b980ab8b95c8550691511494afdf1d380518d6fee2c",
    "20261109000000_durable_idempotency_issuance_settings": "4461135303f3574eca0d6cf274df068a099e6e1ff68fc78b08d1f03da764ef31",
    "20261110000000_schema_parity_and_accounting_reconciliation": "b12a8178d80340e88945d432d7df976e041ef8db3ea1c689c1924a3d406f0d80",
    "20261111000000_safe_journal_discrepancy_forward_fix": "4a5367f80162b95162f1e4d27cff8a5b40b898beddaed9b6b74a398da7c5c4c4",
    "20261112000000_consumed_download_token_forward_fix": "02b7678037e45e300d4dbc7cb2072679c588a2b4abe091e21d3c21c6f7e017d7",
    "20261113000000_enforce_consumed_download_token_uniqueness": "0bb16804e327a757926754f747b6ba253d4df34655d6a01e8c1c164097667d6c",
    "20261114000000_payroll_batch_source_provenance": "228590b699ec9f185264dda6df59f9177f2ed83ebafc931733f08cd0b7370afd",
    "20261115000000_wave2_sales_inventory_billing": "86eaf9c46735421ef04c9e6eaa8e7588535a7abf92822e93cf3c5d57f5704a69",
    "20261116000000_wave3_pos_b2c_reporting": "c5654f570c5fa7a20d181003f0fb89698c29b8e0051ac0f7243a150866396067",
    "20261117000000_wave4_payroll_hr_portal": "70ae428a2deacb34a95e445e83f713b66c51d84b42a29d5db40ae584cd9322e0",
    "20261118000000_wave5_treasury_fiscal_governance": "5a5c92cfef907ec429162c15fb3e19202b83544228d49517357da352173eae36",
    "20261119000000_manpower_m3_compliance_billing": "06c3f0890a7f5e15d605457be99897deca1cd67fb897a1938cd00659f4f016ce",
    "20261120000000_wave_c5_structural_fks_fleet_ksa_compliance": "a42e81e221ee303446400d6d0e7a3758ec79c7c2bab5518d19cd49ee5f97cc58",
    "20261201000000_personnel_domain_hr_review": "b91363c398e5300d02588a946154f1dccfe57626ee6cc705bea2e66ff7e841ad",
    "20261202000000_company_monthly_payroll": "d1d6292591bfa7cf0c731791567fa8b9385ea96c980cc0c19699064a494d5b83",
    "20261203000000_project_resource_requisitions": "483902fad1ec0b95d1f362c7a25173febf5e027f0ae0a0c912fe57e60d8bdcec",
    "20261204000000_enquiry_classification": "e766461314ef9229a463b261fa79189b886cc10971107b1799c7748988350145",
    "20261205000000_project_time_and_independent_requests": "886809518568c2b1d85c8ecffa85a9b03c121348ec111c6c836d4a64091afc9f",
    "20261206000000_commercial_details_and_material_cost_separation": "1f5f208bd6bbd7a08e666e062aae649a568e199d0b050ceefea6282b46390559",
    "20261207000000_posted_only_discrepancy_balances": "13fcb7f18b10d685e041ceb7e7ec20216eab64a508aedca3748b6416dff8f3b5",
    "20261208000000_project_access_and_mfa": "4d4736652370776a43ea27930bcfa9c7be1175ea11ef9db3ea4b681702e69249",
    "20261209000000_effective_payroll_policies": "ccb965f98785294dbd1b83d897b014e1eeeadb3071a973e4df87c9829772c537",
    "20261210000000_project_workflow_controls": "a8ead1d7f63d2f0ce068cc241bdae27cd7e71eaf9458b2c80adf0cda0bf3483e",
    "20261211000000_fleet_wave_f3_rates_operators_compliance_telemetry": "db0ce1854abb3418e511964678affd1d293ac5b79c30a66ea3733e7a0595d706",
    "20261212000000_fleet_wave_f4_timesheets_parts_pm_gl": "6b3e6f66e8467ee4ec1e9a91aceae83ceafb4e68d50144c6f378eff83f0485f7",
    "20261213000000_project_wave_p3_billing_model_pm_fk_gl": "3ad308206f57ddf53b390a18d2b077a4f98c61494120d6e55908337f28cdbda7",
    "20261214000000_project_wave_p4_boq_3d_vo_cost_control": "eefb6195be73ca569a4d848e165e27682027105de9e197f476a936f7769163ef",
    "20261215000000_project_wave_p5_subcontracts_wip_gl": "a8e2693e8b5208e65b96cf03378a552c5023de3eb14c240ef3471cca5d39a2dc",
    "20261216000000_project_wave_p6_field_ops_snags_dlp": "60a3f6e144e04bb998a84182a5062b1ec809c749ec042a53eda834fe3370fa58",
    "20261217000000_manpower_wave_m4_security_payroll_gl_integrity": "daeae2a1af0baf311464e0c13b8a7ff290ae1d0d82573b2c4cb539eefb141f41",
    "20261218000000_manpower_wave_m5_compliance_burdened_cost_ux": "85981ea701a4173033efdf323bd0d0e7dc4fc10befe8f3761cb474a5cb8afeb3",
    "20261219000000_manpower_wave_m6_outsourced_gosi_eosb_mudad": "7d8416c52b0a499397936539e0a8838cf6eaeaae4ddfc9589e33548510c2ff36",
    "20261220000000_manpower_wave_m7_camps_worker360_pdfs_ar": "7617eba24bad8fdb87502fb8193df328da9f9127ae7b95b2a93b7df0ebfe2ba4",
    "20261221000000_durable_fiscal_documents": "6ee48eaae7121ddd6673a64892a284326fc428f096247e9feae5fe8fa59e8f80",
    "20261222000000_material_supply_trading_chain": "2a3e0823f691d1dd5ffa29dcac25f5acb4a3e63604c3bdbe0668853edad3be31",
    "20261223000000_contract_metadata_workflow_recorrection": "f9c872cff8c80fc78db55dd2f988903a55a09c4c4f9a3f7162513ab9d878529b",
    "20261224000000_project_planning_execution_claims": "6ec697579ce226d0664cafcab5f3b08ce9c46e55c5ae298c7bc83cc9f34c1d46",
    "20261225000000_payroll_payment_bank": "2469f949195653bb630cf2fd97d41f083fbd2dd506edbde73bb1133bd784247f",
    "20261226000000_project_integrity_backstops": "e5f3042f27cef329a9a9b4a5f4d4e39fb874a48b2dd75dbf1310842f78ba87ed",
    "20261227000000_erp_review_integrity": "19d15ffdc258760f053b67a15bc5a29870b11df6fbcd3cfe945b21bce8ad6fdd",
    "20261228000000_payroll_legacy_approval_safety": "f2077b7d1d0bdc41faca01a1d6d5f21beb7853b51c0c14236da16298c994a553",
    "20261229000000_finance_controls_hardening": "4cd2a1262b555e99fab5be515159bb89dde5daa10628cc36d0b957b2e88d8403",
    "20261230000000_sales_procurement_contract_controls": "576ac9605ac45591ac9e72d4a4b4e2166c9beb9ebdf4f8c1b8edac12f5c5686e",
    "20261231000000_security_auth_documents_hardening": "d602e8cfde7147f8ec1b90f3b8040627f7474082825345faa891df6ad759ee9b",
    "20270101000000_fleet_manpower_payroll_policy_rules": "007d8913701556f38f97680ce6bc966f694b4297b4d2d5dea55f23ec461904b1",
    "20270102000000_data_model_indexes_restrict_checks": "042e4eb86f2a4b7c73022ee418d8aa3ff887dd2ee669c126d293b743c25aee63",
    "20270103000000_reconcile_status_and_fuel": "a9f0734aabcf575c0db0b68934c4d837c6feb47fd7361a2f19bfa9f25d3cdc48",
    "20270104000000_payment_posting": "88fced21197ffe420806353c91fed97a782c991c5ecf18d1fb214ce661f71c44",
    "20270105000000_active_requisition_po": "4e74be6b65156b497587aaadb7b5ec38bae85ff77ff41c20b852e8038eccf111",
    "20270106000000_native_schema_parity": "78d12e75591faa4ba4307c4529ed703d0cf2f040df598011272b568b6bf354c4",
    "20270107000000_journal_balance_trigger": "562afab7820c90573e0ba6b9ee151605fb57bdd43ed1b25c7ee705c06df05556",
    "20270108000000_journal_insert_trigger_and_quarantine_review": "7658813fd44d0f3ef6828fb4d13ad4dcc6c14663517f6aa1f4b030369405cf70",
    "20270109000000_journal_exception_resolved_enforcement": "97437f7295518a5f3792e40e3684412d520d041a9cc2cf189826db4b771a2f46",
    "20270110000000_contract_billing_advance_approval": "df840309fb88f00fdfb1047cb1525b379733ea7078357af5a60e79493388e03a",
    "20270111000000_claim_retention_override_audit": "70f0cebeab0f33ec27588220895b47269c988d43e9d42a8a12321da14a5de6d6",
    "20270112000000_idempotency_records": "d5d0467ab8e1d2ace5b3c81a6a757edefa00529bc90b21e442f9eab1fd687451",
    "20270113000000_remove_pos_tables": "2965bc20c9b5aaf782d27544183497566e65b40867fd623dbf6d6bf35d6348c3",
    "20270114000000_rfq_line_sourcing_and_cost_snapshots": "1e7cefe292c607e42c02eeaaaebf31dcb25e9cb4634d592d2fdc6db05d05ad95",
    "20270115000000_landed_cost_charges_and_grn_items": "b24103ce7a639958720f6b1d7fb6641d905bfc4b9bf61caa8a798bb0fc199cb7",
    "20270116000000_landed_cost_charge_bill_settlement": "447f241640f2601dd783f85f0b7e3131448b86992a288f57836ce33ee20969c7",
    "20270117000000_quote_margin_guard": "f87aa9ba1110b338d4d201d8f2e119d37cfe6b3b732f98f8b398d080784d2f95",
    "20270118000000_quote_margin_approval_updated_at_default": "e74bf427c0a715d919c6bbe2df4b90f4676a28f4d249f8dcd75ba010edb4b3b5",
    "20270119000000_two_step_stock_transfers": "566978d459b319cda1f80d971dc66ae7030ea818ae6eaa4d4d3af6262b06f5ce",
    "20270120000000_sales_and_purchase_returns": "e5efc355d1f0a37522a749b7de7b556120b47ff82dbe75b723ef47010293c1c6",
    "20270121000000_sales_order_item_returned_quantity": "2c2ad6271a29dc7c81a24b7c1d760b6835ea7203bdaa0dce090a5a3ccc5dd1b9",
  };

  it(`1. Tests a fresh PostgreSQL installation applying all ${migrationDirs.length} migrations sequentially`, async () => {
    const pg = new PGlite();

    for (const dir of migrationDirs) {
      const sqlFile = path.join(migrationsDir, dir, "migration.sql");
      expect(fs.existsSync(sqlFile)).toBe(true);
      const sql = fs.readFileSync(sqlFile, "utf-8");
      await pg.exec(sql);
    }

    // Verify all core tables exist in PostgreSQL
    const tablesRes = await pg.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;`
    );
    const tableNames = tablesRes.rows.map((r) => r.tablename.toLowerCase());

    const expectedTables = [
      "user",
      "client",
      "rfq",
      "proposal",
      "contract",
      "project",
      "purchaseorder",
      "vendorbill",
      "vendorbillitem",
      "grn",
      "account",
      "journalentry",
      "journalentryline",
      "financeinvoice",
      "financeinvoiceline",
      "invoicerequest",
      "invoicereadyrecord",
      "systemsetting",
      "auditlog",
      "consumeddownloadtoken",
      "payrollbatchsource",
      "warehouse",
      "warehousestock",
      "stocktransfer",
      "stockintransit",
      "stockadjustment",
      "cyclecount",
      "cyclecountitem",
      "pricelist",
      "pricelistitem",
      "clientpriceoverride",
      "salesorder",
      "salesorderitem",
      "deliverynote",
      "deliverynoteitem",
      "rfqlinesourcing",
      "grnitem",
      "quotemarginapproval",
      "purchaseordercharge",
      "grncharge",
      "salesreturn",
      "salesreturnitem",
      "purchasereturn",
      "purchasereturnitem",
      "vendorcreditbalance",
      "leaverequest",
      "workerloan",
      "payrolladjustment",
      "employeecontract",
      "bankaccount",
      "bankreconciliation",
      "bankreconciliationline",
      "postdatedcheque",
      "codshipment",
      "financialadjustment",
      "currencyrate",
      "fxsettlement",
      "fiscalyear",
      "accountingperiod",
      "glbudget",
      "taxcode",
      "contractbillingledger",
      "workercertification",
      "equipmentfuellog",
      "projecttimeentry",
    ];

    for (const t of expectedTables) {
      expect(tableNames).toContain(t);
    }
    for (const removedPosTable of ["possession", "possale", "possaleitem", "pospayment"]) {
      expect(tableNames).not.toContain(removedPosTable);
    }

    // Verify unique index on JournalEntry (referenceType, referenceId)
    const indexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry';`
    );
    const indexNames = indexRes.rows.map((r) => r.indexname);
    const hasUniqueRefIndex = indexNames.some(
      (n) => n.includes("referenceType_referenceId") || n.includes("referenceType")
    );
    expect(hasUniqueRefIndex).toBe(true);

    // Verify unique index on ConsumedDownloadToken(jti) and index on ConsumedDownloadToken(expiresAt)
    const tokenIndexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'ConsumedDownloadToken';`
    );
    const tokenIndexNames = tokenIndexRes.rows.map((r) => r.indexname);
    expect(tokenIndexNames).toContain("ConsumedDownloadToken_jti_key");
    expect(tokenIndexNames).toContain("ConsumedDownloadToken_expiresAt_idx");

    // Verify unique index on PayrollBatchSource(groupTimesheetId) from M11
    const pbsIndexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'PayrollBatchSource';`
    );
    const pbsIndexNames = pbsIndexRes.rows.map((r) => r.indexname);
    expect(pbsIndexNames).toContain("PayrollBatchSource_groupTimesheetId_key");
    expect(pbsIndexNames).toContain("PayrollBatchSource_payrollBatchId_idx");
  });

  it("2. Tests representative legacy upgrade on PostgreSQL: removes automatic payables for unreceived POs, preserves ambiguous POs, and reconciles trial balance", async () => {
    const pg = new PGlite();

    // Step A: Apply baseline and feature migrations up to VendorBill creation (migrations 0, 1, 2)
    for (let i = 0; i <= 2; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Seed baseline accounts
    await pg.query(`
      INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "currency", "balance", "isActive", "createdAt")
      VALUES 
        ('acc-1200', '1200', 'Accounts Receivable', 'حسابات المدينين', 'ASSET', 'CURRENT_ASSETS', 'SAR', 250000.00, true, NOW()),
        ('acc-2010', '2010', 'Accounts Payable', 'حسابات الدائنين', 'LIABILITY', 'CURRENT_ASSETS', 'SAR', 120000.00, true, NOW()),
        ('acc-4010', '4010', 'Contracting Revenue', 'إيرادات المقاولات', 'REVENUE', 'REVENUE', 'SAR', 250000.00, true, NOW()),
        ('acc-5010', '5010', 'Direct Project Costs', 'تكاليف المشاريع', 'EXPENSE', 'COGS', 'SAR', 70000.00, true, NOW()),
        ('acc-5020', '5020', 'Subcontractor Costs', 'تكاليف مقاولي الباطن', 'EXPENSE', 'COGS', 'SAR', 0.00, true, NOW());
    `);

    // Fixture 1: Legitimate received purchase order with completed GRN and approved vendor bill
    await pg.query(`
      INSERT INTO "PurchaseOrder" ("id", "code", "status", "totalAmount", "supplierName", "createdAt", "updatedAt")
      VALUES ('po-received-1', 'PO-REC-001', 'COMPLETED', 70000.00, 'Al-Futtaim Steel Co.', NOW(), NOW());
    `);
    await pg.query(`
      INSERT INTO "Grn" ("id", "code", "poId", "receivedBy", "receivedDate", "createdAt")
      VALUES ('grn-1', 'GRN-001', 'po-received-1', 'Warehouse Officer', NOW(), NOW());
    `);
    await pg.query(`
      INSERT INTO "VendorBill" ("id", "code", "vendorBillNo", "supplierName", "poId", "totalAmount", "status", "matchingStatus", "createdAt", "updatedAt")
      VALUES ('vb-legit-1', 'VB-001', 'INV-SUP-001', 'Al-Futtaim Steel Co.', 'po-received-1', 70000.00, 'APPROVED', 'MATCHED', NOW(), NOW());
    `);

    // Posted journal entry for the legitimate received bill (Dr 5010 70,000 / Cr 2010 70,000)
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-legit-1', 'JV-LEGIT-001', NOW(), 'Legitimate AP liability for received goods', 'VENDOR_BILL', 'vb-legit-1', 'POSTED', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-legit-1', 'jv-legit-1', 'acc-5010', 70000.00, 0.00, 'Direct Project Cost'),
        ('jvl-legit-2', 'jv-legit-1', 'acc-2010', 0.00, 70000.00, 'Accounts Payable');
    `);

    // Fixture 2: Defective unreceived PO (ORDERED status, no GRN) that had an automatic payable bill generated
    await pg.query(`
      INSERT INTO "PurchaseOrder" ("id", "code", "status", "totalAmount", "supplierName", "createdAt", "updatedAt")
      VALUES ('po-unreceived-2', 'PO-UNREC-002', 'ORDERED', 50000.00, 'Saudi Cement Factory', NOW(), NOW());
    `);
    await pg.query(`
      INSERT INTO "VendorBill" ("id", "code", "vendorBillNo", "supplierName", "poId", "totalAmount", "status", "matchingStatus", "createdAt", "updatedAt")
      VALUES ('vb-unreceived-2', 'VB-002', 'INV-SUP-002', 'Saudi Cement Factory', 'po-unreceived-2', 50000.00, 'PENDING', 'UNMATCHED', NOW(), NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-unreceived-2', 'JV-UNREC-002', NOW(), 'Premature AP liability on unreceived PO', 'VENDOR_BILL', 'vb-unreceived-2', 'POSTED', 50000.00, 50000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-unrec-1', 'jv-unreceived-2', 'acc-5010', 50000.00, 0.00, 'Premature Project Cost'),
        ('jvl-unrec-2', 'jv-unreceived-2', 'acc-2010', 0.00, 50000.00, 'Premature Accounts Payable');
    `);

    // Fixture 3: Ambiguous unlinked PO (no supplier contract / project linkage)
    await pg.query(`
      INSERT INTO "PurchaseOrder" ("id", "code", "status", "totalAmount", "supplierName", "createdAt", "updatedAt")
      VALUES ('po-ambiguous-3', 'PO-AMBIGUOUS-003', 'DRAFT', 15000.00, 'Unassigned Supplier', NOW(), NOW());
    `);

    // Fixture 4: Genuine manual supplier bill on unreceived PO with manual audit log (Must NOT be deleted!)
    await pg.query(`
      INSERT INTO "PurchaseOrder" ("id", "code", "status", "totalAmount", "supplierName", "createdAt", "updatedAt")
      VALUES ('po-manual-4', 'PO-MAN-004', 'ORDERED', 25000.00, 'Al-Futtaim Logistics', NOW(), NOW());
    `);
    await pg.query(`
      INSERT INTO "VendorBill" ("id", "code", "vendorBillNo", "supplierName", "poId", "totalAmount", "status", "matchingStatus", "createdAt", "updatedAt")
      VALUES ('vb-manual-4', 'VB-004', 'INV-SUP-004', 'Al-Futtaim Logistics', 'po-manual-4', 25000.00, 'PENDING', 'UNMATCHED', NOW(), NOW());
    `);
    await pg.query(`
      INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
      VALUES ('aud-man-4', 'AUD-MAN-004', 'CREATE', 'VendorBill', 'vb-manual-4', 'Manual supplier invoice entry [User: accountant@amoagc.com]', NOW());
    `);

    // Fixture 5: Representative 25-unit DRAFT journal sharing reference with 70,000-unit POSTED journal (Part 1 probe case)
    // Both entries share referenceType 'VENDOR_BILL' and referenceId 'vb-legit-1'
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-draft-25', 'JV-DRAFT-25', NOW(), 'Minor Draft Adjustment 25 SAR', 'VENDOR_BILL', 'vb-legit-1', 'DRAFT', 25.00, 25.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-draft-1', 'jv-draft-25', 'acc-5010', 25.00, 0.00, 'Draft adjustment debit'),
        ('jvl-draft-2', 'jv-draft-25', 'acc-2010', 0.00, 25.00, 'Draft adjustment credit');
    `);

    // Fixture 6: Equal total (70,000 SAR) DRAFT journal with DIFFERENT debit account (acc-5020 vs acc-5010) sharing reference with POSTED journal
    // Proves resolution of the second independent defect: SQL compares account allocations rather than solely header totals.
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-draft-equal-diff-acc', 'JV-DRAFT-DIFF-ACC', NOW(), 'Equal Total Conflicting Draft 70,000 SAR allocating to Subcontractor Costs', 'VENDOR_BILL', 'vb-legit-1', 'DRAFT', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-diff-1', 'jv-draft-equal-diff-acc', 'acc-5020', 70000.00, 0.00, 'Subcontractor Cost Allocation'),
        ('jvl-diff-2', 'jv-draft-equal-diff-acc', 'acc-2010', 0.00, 70000.00, 'Accounts Payable');
    `);

    // Fixture 7: Split-line DRAFT journal with matching total (70,000 SAR) and matching account (acc-5010),
    // but split into TWO 35,000 SAR debit lines instead of ONE 70,000 SAR debit line.
    // Proves multiset line preservation: two 35,000 SAR lines must remain distinct from one 70,000 SAR line.
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-draft-split-35k', 'JV-DRAFT-SPLIT-35K', NOW(), 'Split-Line Conflicting Draft 70,000 SAR (two 35k debit lines)', 'VENDOR_BILL', 'vb-legit-1', 'DRAFT', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-split-1', 'jv-draft-split-35k', 'acc-5010', 35000.00, 0.00, 'Split Cost Line 1 (35k)'),
        ('jvl-split-2', 'jv-draft-split-35k', 'acc-5010', 35000.00, 0.00, 'Split Cost Line 2 (35k)'),
        ('jvl-split-3', 'jv-draft-split-35k', 'acc-2010', 0.00, 70000.00, 'Accounts Payable');
    `);

    // Verify before-reconciliation state on PostgreSQL:
    // Account 2010 balance is currently recorded as 120,000 (which incorrectly includes the unreceived 50,000)
    const preAccountRes = await pg.query<{ balance: number }>(
      `SELECT balance FROM "Account" WHERE code = '2010';`
    );
    expect(Number(preAccountRes.rows[0].balance)).toBe(120000.00);

    // Step B: Apply all upgrade migrations (migrations 3 through 6)
    for (let i = 3; i < migrationDirs.length; i++) {
      const sqlFile = path.join(migrationsDir, migrationDirs[i], "migration.sql");
      const sql = fs.readFileSync(sqlFile, "utf-8");
      await pg.exec(sql);
    }

    // Step C: Verify that applying the shipped upgrade migrations (including migration 7)
    // automatically executed the database reconciliation:
    // 1. Verify automatic removal of unreceived synthetic bills (ORDERED status without GRN)
    const unreceivedBills = await pg.query<{ id: string }>(`
      SELECT id FROM "VendorBill" WHERE id = 'vb-unreceived-2';
    `);
    expect(unreceivedBills.rows).toHaveLength(0);

    const unreceivedJvs = await pg.query<{ id: string }>(`
      SELECT id FROM "JournalEntry" WHERE id = 'jv-unreceived-2';
    `);
    expect(unreceivedJvs.rows).toHaveLength(0);

    // 1b. Verify manual-origin supplier bill was NOT deleted but quarantined as BLOCKED_PENDING_GRN
    const manualBillRes = await pg.query<{ id: string; status: string }>(`
      SELECT id, status FROM "VendorBill" WHERE id = 'vb-manual-4';
    `);
    expect(manualBillRes.rows).toHaveLength(1);
    expect(manualBillRes.rows[0].status).toBe("BLOCKED_PENDING_GRN");

    // 1c. Verify BOTH 70,000 POSTED journal and 25-unit DRAFT journal survive with lines intact
    const postedJvRes = await pg.query<{ id: string; status: string; totalDebit: number }>(`
      SELECT id, status, "totalDebit" FROM "JournalEntry" WHERE id = 'jv-legit-1';
    `);
    const draftJvRes = await pg.query<{ id: string; status: string; totalDebit: number; referenceType: string }>(`
      SELECT id, status, "totalDebit", "referenceType" FROM "JournalEntry" WHERE id = 'jv-draft-25';
    `);
    expect(postedJvRes.rows).toHaveLength(1);
    expect(postedJvRes.rows[0].status).toBe("POSTED");
    expect(Number(postedJvRes.rows[0].totalDebit)).toBe(70000.00);

    expect(draftJvRes.rows).toHaveLength(1);
    expect(draftJvRes.rows[0].status).toBe("DISCREPANCY_REVIEW");
    expect(Number(draftJvRes.rows[0].totalDebit)).toBe(25.00);
    expect(draftJvRes.rows[0].referenceType).toMatch(/^DISCREPANCY_/);

    // 1d. Verify Equal-Total (70,000 SAR) DRAFT with disparate debit account (acc-5020) also SURVIVES with lines intact
    const diffAccJvRes = await pg.query<{ id: string; status: string; totalDebit: number; referenceType: string }>(`
      SELECT id, status, "totalDebit", "referenceType" FROM "JournalEntry" WHERE id = 'jv-draft-equal-diff-acc';
    `);
    expect(diffAccJvRes.rows).toHaveLength(1);
    expect(diffAccJvRes.rows[0].status).toBe("DISCREPANCY_REVIEW");
    expect(Number(diffAccJvRes.rows[0].totalDebit)).toBe(70000.00);
    expect(diffAccJvRes.rows[0].referenceType).toMatch(/^DISCREPANCY_/);

    // 1e. Verify Split-Line (two 35,000 SAR debit lines) DRAFT also SURVIVES with all 3 lines intact
    const splitLineJvRes = await pg.query<{ id: string; status: string; totalDebit: number; referenceType: string }>(`
      SELECT id, status, "totalDebit", "referenceType" FROM "JournalEntry" WHERE id = 'jv-draft-split-35k';
    `);
    expect(splitLineJvRes.rows).toHaveLength(1);
    expect(splitLineJvRes.rows[0].status).toBe("DISCREPANCY_REVIEW");
    expect(Number(splitLineJvRes.rows[0].totalDebit)).toBe(70000.00);
    expect(splitLineJvRes.rows[0].referenceType).toMatch(/^DISCREPANCY_/);

    const splitLinesRes = await pg.query<{ id: string; debit: number; credit: number; accountId: string }>(`
      SELECT id, debit, credit, "accountId" FROM "JournalEntryLine" WHERE "journalEntryId" = 'jv-draft-split-35k' ORDER BY id;
    `);
    expect(splitLinesRes.rows).toHaveLength(3);
    expect(Number(splitLinesRes.rows[0].debit)).toBe(35000.00);
    expect(Number(splitLinesRes.rows[1].debit)).toBe(35000.00);
    expect(Number(splitLinesRes.rows[2].credit)).toBe(70000.00);

    // Verify all 9 journal entry lines survive across the 4 entries (2 + 2 + 2 + 3 = 9)
    const linesRes = await pg.query<{ id: string }>(`
      SELECT id FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-legit-1', 'jv-draft-25', 'jv-draft-equal-diff-acc', 'jv-draft-split-35k');
    `);
    expect(linesRes.rows).toHaveLength(9);

    // Verify AuditLog was recorded for both discrepancies
    const diffAccAuditRes = await pg.query<{ id: string; action: string }>(`
      SELECT id, action FROM "AuditLog" WHERE "entity" = 'JournalEntry' AND "entityId" = 'jv-draft-equal-diff-acc';
    `);
    expect(diffAccAuditRes.rows.length).toBeGreaterThanOrEqual(1);
    expect(diffAccAuditRes.rows[0].action).toBe("DISCREPANCY_FLAGGED");

    const splitLineAuditRes = await pg.query<{ id: string; action: string }>(`
      SELECT id, action FROM "AuditLog" WHERE "entity" = 'JournalEntry' AND "entityId" = 'jv-draft-split-35k';
    `);
    expect(splitLineAuditRes.rows.length).toBeGreaterThanOrEqual(1);
    expect(splitLineAuditRes.rows[0].action).toBe("DISCREPANCY_FLAGGED");

    // 2. Verify ambiguous unlinked PO was preserved for review (NOT deleted) with status AMBIGUOUS_REVIEW and AuditLog
    const ambigPoRes = await pg.query<{ id: string; status: string }>(
      `SELECT id, status FROM "PurchaseOrder" WHERE id = 'po-ambiguous-3';`
    );
    expect(ambigPoRes.rows).toHaveLength(1);
    expect(ambigPoRes.rows[0].status).toBe("AMBIGUOUS_REVIEW");

    const ambigAuditRes = await pg.query<{ id: string; action: string }>(
      `SELECT id, action FROM "AuditLog" WHERE "entity" = 'PurchaseOrder' AND "entityId" = 'po-ambiguous-3';`
    );
    expect(ambigAuditRes.rows.length).toBeGreaterThanOrEqual(1);
    expect(ambigAuditRes.rows[0].action).toBe("RECONCILE");

    // Verify after-reconciliation state:
    // Account 2010 (Accounts Payable) now exactly reflects legitimate received bill of 70,000
    const postAccountRes = await pg.query<{ balance: number }>(
      `SELECT balance FROM "Account" WHERE code = '2010';`
    );
    expect(Number(postAccountRes.rows[0].balance)).toBe(70000.00);

    // Account 5010 (Direct Project Costs) reflects legitimate 70,000
    const postAcc5010Res = await pg.query<{ balance: number }>(
      `SELECT balance FROM "Account" WHERE code = '5010';`
    );
    expect(Number(postAcc5010Res.rows[0].balance)).toBe(70000.00);

    // Account 5020 (Subcontractor Costs) remains 0.00 because draft is quarantined, NOT posted
    const postAcc5020Res = await pg.query<{ balance: number }>(
      `SELECT balance FROM "Account" WHERE code = '5020';`
    );
    expect(Number(postAcc5020Res.rows[0].balance)).toBe(0.00);

    // Verify trial balance agreement: totalDebits === totalCredits
    const trialBalanceRes = await pg.query<{ total_debit: string; total_credit: string }>(`
      SELECT 
        SUM(jel.debit) AS total_debit,
        SUM(jel.credit) AS total_credit
      FROM "JournalEntryLine" jel
      JOIN "JournalEntry" je ON jel."journalEntryId" = je.id
      WHERE je.status = 'POSTED';
    `);

    const totalDebit = parseFloat(trialBalanceRes.rows[0].total_debit);
    const totalCredit = parseFloat(trialBalanceRes.rows[0].total_credit);

    expect(totalDebit).toBe(70000.00);
    expect(totalCredit).toBe(70000.00);
    expect(totalDebit).toBe(totalCredit);
  });

  it("3. Proves transactional rollback on PostgreSQL: posting failure leaves zero partial entries or orphan lines", async () => {
    const pg = new PGlite();

    for (const dir of migrationDirs) {
      const sql = fs.readFileSync(path.join(migrationsDir, dir, "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    await pg.query(`
      INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "currency", "balance", "isActive", "createdAt")
      VALUES ('acc-test-1', '1010', 'Cash on Hand', 'النقدية', 'ASSET', 'CURRENT_ASSETS', 'SAR', 10000, true, NOW());
    `);

    const initialJvCount = (await pg.query<{ c: string }>(`SELECT count(*) AS c FROM "JournalEntry";`)).rows[0].c;
    const initialLineCount = (await pg.query<{ c: string }>(`SELECT count(*) AS c FROM "JournalEntryLine";`)).rows[0].c;

    // Simulate transactional failure mid-posting
    let txFailed = false;
    try {
      await pg.exec("BEGIN;");
      await pg.query(`
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('jv-fail-test', 'JV-FAIL-001', NOW(), 'Failing Transaction', 'TEST', 'test-fail-1', 'POSTED', 500, 500, NOW());
      `);
      await pg.query(`
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
        VALUES ('jvl-fail-1', 'jv-fail-test', 'acc-test-1', 500, 0, 'First Legitimate Line');
      `);

      // Intentional failure: insert line referencing non-existent account to trigger FK constraint error
      await pg.query(`
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
        VALUES ('jvl-fail-2', 'jv-fail-test', 'acc-NON-EXISTENT-ID', 0, 500, 'Failing Line');
      `);

      await pg.exec("COMMIT;");
    } catch {
      txFailed = true;
      await pg.exec("ROLLBACK;");
    }

    expect(txFailed).toBe(true);

    // Verify complete rollback: zero orphan JournalEntry or JournalEntryLine rows created
    const finalJvCount = (await pg.query<{ c: string }>(`SELECT count(*) AS c FROM "JournalEntry";`)).rows[0].c;
    const finalLineCount = (await pg.query<{ c: string }>(`SELECT count(*) AS c FROM "JournalEntryLine";`)).rows[0].c;

    expect(finalJvCount).toBe(initialJvCount);
    expect(finalLineCount).toBe(initialLineCount);

    const checkJv = await pg.query(`SELECT * FROM "JournalEntry" WHERE id = 'jv-fail-test';`);
    expect(checkJv.rows).toHaveLength(0);
    const checkLine = await pg.query(`SELECT * FROM "JournalEntryLine" WHERE id = 'jvl-fail-1';`);
    expect(checkLine.rows).toHaveLength(0);
  });

  it("4. Proves PostgreSQL unique constraint deduplication: duplicate journal posting replay is rejected", async () => {
    const pg = new PGlite();

    for (const dir of migrationDirs) {
      const sql = fs.readFileSync(path.join(migrationsDir, dir, "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Seed baseline accounts for balanced POSTED journal entry (required by M56 deferred trigger)
    await pg.query(`
      INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "currency", "balance", "isActive", "createdAt")
      VALUES
        ('acc-uniq-1200', '1200', 'Accounts Receivable', 'ذمم مدينة', 'ASSET', 'CURRENT_ASSETS', 'SAR', 0, true, NOW()),
        ('acc-uniq-4010', '4010', 'Sales Revenue', 'إيرادات', 'REVENUE', 'REVENUE', 'SAR', 0, true, NOW())
      ON CONFLICT DO NOTHING;
    `);

    // First balanced POSTED insert succeeds inside a transaction
    await pg.exec(`
      BEGIN;
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-unique-1', 'JV-UNIQ-001', NOW(), 'First Posting', 'INVOICE', 'INV-DEDUP-001', 'POSTED', 1000, 1000, NOW());
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES
        ('jvl-unique-1a', 'jv-unique-1', 'acc-uniq-1200', 1000, 0, 'AR Debit'),
        ('jvl-unique-1b', 'jv-unique-1', 'acc-uniq-4010', 0, 1000, 'Revenue Credit');
      COMMIT;
    `);

    // Duplicate insert on same (referenceType, referenceId) must be rejected by PostgreSQL unique constraint
    let duplicateRejected = false;
    try {
      await pg.exec(`
        BEGIN;
        INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
        VALUES ('jv-unique-2', 'JV-UNIQ-002', NOW(), 'Duplicate Replay Posting', 'INVOICE', 'INV-DEDUP-001', 'POSTED', 1000, 1000, NOW());
        INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
        VALUES
          ('jvl-unique-2a', 'jv-unique-2', 'acc-uniq-1200', 1000, 0, 'AR Debit'),
          ('jvl-unique-2b', 'jv-unique-2', 'acc-uniq-4010', 0, 1000, 'Revenue Credit');
        COMMIT;
      `);
    } catch (err: any) {
      await pg.exec("ROLLBACK;").catch(() => {});
      duplicateRejected = true;
      expect(err.message).toMatch(/duplicate key|unique constraint/i);
    }

    expect(duplicateRejected).toBe(true);

    const countRes = await pg.query<{ count: string }>(
      `SELECT count(*) FROM "JournalEntry" WHERE "referenceType" = 'INVOICE' AND "referenceId" = 'INV-DEDUP-001';`
    );
    expect(Number(countRes.rows[0].count)).toBe(1);
  });

  it("5. Tests forward migration deployment on an upgraded PostgreSQL database with existing unique index in place", async () => {
    const pg = new PGlite();

    // Step A: Apply all migrations up to migration 7 (simulating a database that ran migrations 0-6 with unique index in place)
    for (let i = 0; i < 7; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Verify unique index is already in place before applying forward migration
    const preIndexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
    );
    expect(preIndexRes.rows).toHaveLength(1);

    // Step B: Apply forward migration with existing unique index in place
    const fwdSql = fs.readFileSync(
      path.join(migrationsDir, "20261111000000_safe_journal_discrepancy_forward_fix", "migration.sql"),
      "utf-8"
    );
    await pg.exec(fwdSql);

    // Step C: Verify unique index remains valid and in place
    const postIndexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
    );
    expect(postIndexRes.rows).toHaveLength(1);
  });

  it("6. Tests supported quarantine recovery of conflicting split-line journals from backup fixture with unique index in place", async () => {
    const pg = new PGlite();

    // Step A: Apply all 8 migrations sequentially
    for (const dir of migrationDirs) {
      const sql = fs.readFileSync(path.join(migrationsDir, dir, "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Seed baseline accounts
    await pg.query(`
      INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "currency", "balance", "isActive", "createdAt")
      VALUES 
        ('acc-bak-1010', '1010', 'Cash Account', 'النقدية', 'ASSET', 'CURRENT_ASSETS', 'SAR', 70000.00, true, NOW()),
        ('acc-bak-2010', '2010', 'Accounts Payable', 'ذمم دائنة', 'LIABILITY', 'CURRENT_ASSETS', 'SAR', 70000.00, true, NOW()),
        ('acc-bak-5010', '5010', 'Project Cost A', 'تكلفة أ', 'EXPENSE', 'COGS', 'SAR', 70000.00, true, NOW())
      ON CONFLICT DO NOTHING;
    `);

    // Existing authoritative POSTED bill liability (Dr 5010 70k, Cr 2010 70k) committed atomically (M56 deferred trigger)
    await pg.exec(`
      BEGIN;
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-bak-posted', 'JV-BAK-P1', NOW(), 'Authoritative Live Bill 70k', 'VENDOR_BILL', 'vb-live-001', 'POSTED', 70000.00, 70000.00, NOW());
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-bak-p1', 'jv-bak-posted', 'acc-bak-5010', 70000.00, 0.00, 'Direct Cost'),
        ('jvl-bak-p2', 'jv-bak-posted', 'acc-bak-2010', 0.00, 70000.00, 'Accounts Payable');
      COMMIT;
    `);

    // Operator executes supported backup recovery path for conflicting split-line entry:
    // Restores into the quarantine partition DISCREPANCY_RESTORED_VENDOR_BILL under DISCREPANCY_REVIEW
    // preserving full line multiplicity (two 35k debit lines) without violating unique index.
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-bak-split-draft', 'JV-BAK-S1', NOW(), 'Restored split-line draft entry from backup snapshot', 'DISCREPANCY_RESTORED_VENDOR_BILL', 'vb-live-001', 'DISCREPANCY_REVIEW', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-bak-s1', 'jv-bak-split-draft', 'acc-bak-5010', 35000.00, 0.00, 'Phase 1 Cost Batch (35k)'),
        ('jvl-bak-s2', 'jv-bak-split-draft', 'acc-bak-5010', 35000.00, 0.00, 'Phase 2 Cost Batch (35k)'),
        ('jvl-bak-s3', 'jv-bak-split-draft', 'acc-bak-2010', 0.00, 70000.00, 'Accounts Payable');
    `);
    await pg.query(`
      INSERT INTO "AuditLog" ("id", "code", "action", "entity", "entityId", "details", "createdAt")
      VALUES ('aud-bak-restore-1', 'AUD-RESTORE-001', 'DISCREPANCY_FLAGGED', 'JournalEntry', 'jv-bak-split-draft', 'Restored conflicting split-line journal entry from backup snapshot into quarantine review partition [User: dba@amoagc.com]', NOW());
    `);

    // Verify both headers survive
    const postedCheck = await pg.query<{ id: string; status: string }>(
      `SELECT id, status FROM "JournalEntry" WHERE id = 'jv-bak-posted';`
    );
    const draftCheck = await pg.query<{ id: string; status: string; referenceType: string }>(
      `SELECT id, status, "referenceType" FROM "JournalEntry" WHERE id = 'jv-bak-split-draft';`
    );
    expect(postedCheck.rows).toHaveLength(1);
    expect(draftCheck.rows).toHaveLength(1);
    expect(draftCheck.rows[0].status).toBe("DISCREPANCY_REVIEW");
    expect(draftCheck.rows[0].referenceType).toBe("DISCREPANCY_RESTORED_VENDOR_BILL");

    // Verify all 3 lines of the restored split-line entry survive intact
    const splitLines = await pg.query<{ id: string; debit: number; credit: number }>(
      `SELECT id, debit, credit FROM "JournalEntryLine" WHERE "journalEntryId" = 'jv-bak-split-draft' ORDER BY id;`
    );
    expect(splitLines.rows).toHaveLength(3);
    expect(Number(splitLines.rows[0].debit)).toBe(35000.00);
    expect(Number(splitLines.rows[1].debit)).toBe(35000.00);
    expect(Number(splitLines.rows[2].credit)).toBe(70000.00);

    // Verify unique index remains satisfied and healthy
    const indexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
    );
    expect(indexRes.rows).toHaveLength(1);

    // Verify account balances remain strictly based on POSTED entries (70,000 SAR)
    const b5010 = await pg.query<{ balance: number }>(`SELECT balance FROM "Account" WHERE code = '5010';`);
    expect(Number(b5010.rows[0].balance)).toBe(70000.00);
  });

  it("7. Tests forward migration on unindexed legacy database containing conflicting split-line and different-account drafts", async () => {
    const pg = new PGlite();

    // Step A: Apply all migrations up to migration 7
    for (let i = 0; i < 7; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Seed baseline accounts
    await pg.query(`
      INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "currency", "balance", "isActive", "createdAt")
      VALUES 
        ('acc-fwd-1010', '1010', 'Cash Account', 'النقدية', 'ASSET', 'CURRENT_ASSETS', 'SAR', 70000.00, true, NOW()),
        ('acc-fwd-2010', '2010', 'Accounts Payable', 'ذمم دائنة', 'LIABILITY', 'CURRENT_ASSETS', 'SAR', 70000.00, true, NOW()),
        ('acc-fwd-5010', '5010', 'Project Cost A', 'تكلفة أ', 'EXPENSE', 'COGS', 'SAR', 70000.00, true, NOW()),
        ('acc-fwd-5020', '5020', 'Project Cost B', 'تكلفة ب', 'EXPENSE', 'COGS', 'SAR', 0.00, true, NOW())
      ON CONFLICT DO NOTHING;
    `);

    // Temporarily drop unique index to simulate operator restoring unindexed legacy entries before forward migration
    await pg.query(`DROP INDEX IF EXISTS "JournalEntry_referenceType_referenceId_key";`);

    // 1. Authoritative POSTED entry (Dr 5010 70,000 / Cr 2010 70,000)
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-fwd-posted', 'JV-FWD-P1', NOW(), 'Authoritative Posted 70k to Cost A', 'VENDOR_BILL', 'vb-fwd-001', 'POSTED', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-fwd-p1', 'jv-fwd-posted', 'acc-fwd-5010', 70000.00, 0.00, 'Cost A Debit'),
        ('jvl-fwd-p2', 'jv-fwd-posted', 'acc-fwd-2010', 0.00, 70000.00, 'AP Credit');
    `);

    // 2. Conflicting restored DRAFT entry with equal totals (70,000 SAR) but differing account allocation (Dr 5020 / Cr 2010)
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-fwd-draft-diff', 'JV-FWD-D1', NOW(), 'Conflicting Draft 70k to Cost B', 'VENDOR_BILL', 'vb-fwd-001', 'DRAFT', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-fwd-d1', 'jv-fwd-draft-diff', 'acc-fwd-5020', 70000.00, 0.00, 'Cost B Debit'),
        ('jvl-fwd-d2', 'jv-fwd-draft-diff', 'acc-fwd-2010', 0.00, 70000.00, 'AP Credit');
    `);

    // 3. Conflicting restored DRAFT entry with equal totals (70,000 SAR) on same account (5010) but SPLIT into two 35,000 SAR lines
    await pg.query(`
      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES ('jv-fwd-draft-split', 'JV-FWD-D2', NOW(), 'Conflicting Draft 70k Split Lines to Cost A', 'VENDOR_BILL', 'vb-fwd-001', 'DRAFT', 70000.00, 70000.00, NOW());
    `);
    await pg.query(`
      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES 
        ('jvl-fwd-s1', 'jv-fwd-draft-split', 'acc-fwd-5010', 35000.00, 0.00, 'Split Cost Line 1'),
        ('jvl-fwd-s2', 'jv-fwd-draft-split', 'acc-fwd-5010', 35000.00, 0.00, 'Split Cost Line 2'),
        ('jvl-fwd-s3', 'jv-fwd-draft-split', 'acc-fwd-2010', 0.00, 70000.00, 'AP Credit');
    `);

    // Step B: Execute forward migration
    const fwdSql = fs.readFileSync(
      path.join(migrationsDir, "20261111000000_safe_journal_discrepancy_forward_fix", "migration.sql"),
      "utf-8"
    );
    await pg.exec(fwdSql);

    // Step C: Verify outcomes of forward migration
    // 1. All 3 entries survive
    const checkPosted = await pg.query<{ id: string; status: string }>(
      `SELECT id, status FROM "JournalEntry" WHERE id = 'jv-fwd-posted';`
    );
    const checkDraftDiff = await pg.query<{ id: string; status: string; referenceType: string }>(
      `SELECT id, status, "referenceType" FROM "JournalEntry" WHERE id = 'jv-fwd-draft-diff';`
    );
    const checkDraftSplit = await pg.query<{ id: string; status: string; referenceType: string }>(
      `SELECT id, status, "referenceType" FROM "JournalEntry" WHERE id = 'jv-fwd-draft-split';`
    );
    expect(checkPosted.rows).toHaveLength(1);
    expect(checkPosted.rows[0].status).toBe("POSTED");

    expect(checkDraftDiff.rows).toHaveLength(1);
    expect(checkDraftDiff.rows[0].status).toBe("DISCREPANCY_REVIEW");
    expect(checkDraftDiff.rows[0].referenceType).toMatch(/^DISCREPANCY_/);

    expect(checkDraftSplit.rows).toHaveLength(1);
    expect(checkDraftSplit.rows[0].status).toBe("DISCREPANCY_REVIEW");
    expect(checkDraftSplit.rows[0].referenceType).toMatch(/^DISCREPANCY_/);

    // 2. All 7 lines survive (2 + 2 + 3 = 7)
    const checkLines = await pg.query<{ id: string }>(
      `SELECT id FROM "JournalEntryLine" WHERE "journalEntryId" IN ('jv-fwd-posted', 'jv-fwd-draft-diff', 'jv-fwd-draft-split');`
    );
    expect(checkLines.rows).toHaveLength(7);

    // 3. Unique index was successfully created
    const indexRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'JournalEntry' AND indexname = 'JournalEntry_referenceType_referenceId_key';`
    );
    expect(indexRes.rows).toHaveLength(1);

    // 4. Account balances remain strictly based on POSTED entries
    const b5010 = await pg.query<{ balance: number }>(`SELECT balance FROM "Account" WHERE code = '5010';`);
    const b5020 = await pg.query<{ balance: number }>(`SELECT balance FROM "Account" WHERE code = '5020';`);
    expect(Number(b5010.rows[0].balance)).toBe(70000.00);
    expect(Number(b5020.rows[0].balance)).toBe(0.00);
  });

  it("8. Tests ConsumedDownloadToken forward migrations 9 & 10 (N04 / R11 / R21 / R17 / R20): catalog index verification, same-named non-unique index repair, collision-safe duplicate cleanup, legacy token blocking through expiry, non-public schema rerun, and clear failure on unrepairable schema", async () => {
    const pg = new PGlite();

    // Step A: Apply all migrations up to migration 8 (safe_journal_discrepancy_forward_fix)
    for (let i = 0; i < 8; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    const tokenMigrationSql = fs.readFileSync(
      path.join(migrationsDir, "20261113000000_enforce_consumed_download_token_uniqueness", "migration.sql"),
      "utf-8"
    );

    // Step B: Apply migration 10 on fresh post-M8 state
    await pg.exec(tokenMigrationSql);

    // Verify actual PostgreSQL catalog index definitions (pg_index + pg_attribute)
    const verifyCatalogIndexes = async (schemaName: string) => {
      const jtiIdx = await pg.query<{
        indisunique: boolean;
        indisvalid: boolean;
        indnkeyatts: number;
        col_name: string;
      }>(
        `SELECT ix.indisunique, ix.indisvalid, ix.indnkeyatts, att.attname AS col_name
         FROM pg_class idx
         JOIN pg_namespace ns ON ns.oid = idx.relnamespace
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         JOIN pg_class tbl ON tbl.oid = ix.indrelid
         JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = ix.indkey[0]
         WHERE ns.nspname = $1
           AND tbl.relname = 'ConsumedDownloadToken'
           AND idx.relname = 'ConsumedDownloadToken_jti_key'`,
        [schemaName]
      );
      expect(jtiIdx.rows).toHaveLength(1);
      expect(jtiIdx.rows[0].indisunique).toBe(true);
      expect(jtiIdx.rows[0].indisvalid).toBe(true);
      expect(Number(jtiIdx.rows[0].indnkeyatts)).toBe(1);
      expect(jtiIdx.rows[0].col_name).toBe("jti");

      const expIdx = await pg.query<{
        indisvalid: boolean;
        indnkeyatts: number;
        col_name: string;
      }>(
        `SELECT ix.indisvalid, ix.indnkeyatts, att.attname AS col_name
         FROM pg_class idx
         JOIN pg_namespace ns ON ns.oid = idx.relnamespace
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         JOIN pg_class tbl ON tbl.oid = ix.indrelid
         JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = ix.indkey[0]
         WHERE ns.nspname = $1
           AND tbl.relname = 'ConsumedDownloadToken'
           AND idx.relname = 'ConsumedDownloadToken_expiresAt_idx'`,
        [schemaName]
      );
      expect(expIdx.rows).toHaveLength(1);
      expect(expIdx.rows[0].indisvalid).toBe(true);
      expect(Number(expIdx.rows[0].indnkeyatts)).toBe(1);
      expect(expIdx.rows[0].col_name).toBe("expiresAt");
    };

    await verifyCatalogIndexes("public");

    // Step C: Test repair of a same-named NON-UNIQUE index "ConsumedDownloadToken_jti_key" and wrong-column "ConsumedDownloadToken_expiresAt_idx"
    await pg.exec(`
      DROP INDEX "ConsumedDownloadToken_jti_key";
      CREATE INDEX "ConsumedDownloadToken_jti_key" ON "ConsumedDownloadToken"("jti");
      DROP INDEX "ConsumedDownloadToken_expiresAt_idx";
      CREATE INDEX "ConsumedDownloadToken_expiresAt_idx" ON "ConsumedDownloadToken"("scope");
    `);

    // Confirm the index is currently non-unique before running the migration
    const brokenCheck = await pg.query<{ indisunique: boolean }>(
      `SELECT ix.indisunique
       FROM pg_class idx
       JOIN pg_namespace ns ON ns.oid = idx.relnamespace
       JOIN pg_index ix ON ix.indexrelid = idx.oid
       WHERE ns.nspname = 'public' AND idx.relname = 'ConsumedDownloadToken_jti_key'`
    );
    expect(brokenCheck.rows[0].indisunique).toBe(false);

    // Re-run migration 9: it must detect the non-unique index and wrong-column index and repair both
    await pg.exec(tokenMigrationSql);
    await verifyCatalogIndexes("public");

    // Step D: Test duplicate jti cleanup with collision on _dup_ suffix and preservation of maximum expiresAt
    await pg.exec(`DROP INDEX "ConsumedDownloadToken_jti_key";`);
    await pg.exec(`
      INSERT INTO "ConsumedDownloadToken" ("id", "jti", "scope", "userId", "expiresAt", "consumedAt")
      VALUES
        ('dup-row-1', 'dt-collide-jti', '/api/documents/d1/download', 'u1', TIMESTAMP '2026-12-01 10:00:00', TIMESTAMP '2026-12-01 09:00:00'),
        ('dup-row-2', 'dt-collide-jti', '/api/documents/d1/download', 'u1', TIMESTAMP '2026-12-01 12:30:00', TIMESTAMP '2026-12-01 09:05:00'),
        ('pre-existing-suffix', 'dt-collide-jti_dup_dup-row-2', '/api/documents/d1/download', 'u1', TIMESTAMP '2026-12-01 11:00:00', TIMESTAMP '2026-12-01 09:01:00');
    `);

    await pg.exec(tokenMigrationSql);
    await verifyCatalogIndexes("public");

    const resolvedRows = await pg.query<{ id: string; jti: string; expiresAt: string }>(
      `SELECT id, jti, "expiresAt"::text AS "expiresAt"
       FROM "ConsumedDownloadToken"
       WHERE id IN ('dup-row-1', 'dup-row-2', 'pre-existing-suffix')
       ORDER BY id;`
    );
    expect(resolvedRows.rows).toHaveLength(3);
    // Canonical row (dup-row-1) keeps 'dt-collide-jti' and inherits the maximum expiresAt (12:30:00)
    expect(resolvedRows.rows[0].jti).toBe("dt-collide-jti");
    expect(resolvedRows.rows[0].expiresAt).toContain("12:30:00");
    // dup-row-2 collided with 'dt-collide-jti_dup_dup-row-2', so it resolved to '_2'
    expect(resolvedRows.rows[1].jti).toBe("dt-collide-jti_dup_dup-row-2_2");
    expect(resolvedRows.rows[2].jti).toBe("dt-collide-jti_dup_dup-row-2");

    // Step E: Test incompatible legacy schema quarantine AND verify legacy consumed tokens remain blocked through expiry
    await pg.exec(`DROP TABLE "ConsumedDownloadToken" CASCADE;`);
    await pg.exec(`
      CREATE TABLE "ConsumedDownloadToken" (
        "id" TEXT PRIMARY KEY,
        "token" TEXT NOT NULL,
        "expires_at" TIMESTAMP NOT NULL
      );
      INSERT INTO "ConsumedDownloadToken" ("id", "token", "expires_at")
      VALUES ('leg-id-1', 'dt-legacy-blocked-token-999', TIMESTAMP '2027-01-01 00:00:00');
    `);

    await pg.exec(tokenMigrationSql);
    await verifyCatalogIndexes("public");

    // Legacy token must be present in the new ConsumedDownloadToken table and block replay!
    const migratedLegacy = await pg.query<{ id: string; jti: string; expiresAt: string }>(
      `SELECT id, jti, "expiresAt"::text AS "expiresAt" FROM "ConsumedDownloadToken" WHERE jti = 'dt-legacy-blocked-token-999';`
    );
    expect(migratedLegacy.rows).toHaveLength(1);
    expect(migratedLegacy.rows[0].expiresAt).toContain("2027-01-01");

    // Attempting to consume 'dt-legacy-blocked-token-999' again must fail with unique constraint violation
    let legacyReplayBlocked = false;
    try {
      await pg.exec(`
        INSERT INTO "ConsumedDownloadToken" ("id", "jti", "scope", "expiresAt")
        VALUES ('new-attempt', 'dt-legacy-blocked-token-999', '/api/documents/x/download', NOW() + INTERVAL '1 hour');
      `);
    } catch (err: any) {
      legacyReplayBlocked = true;
      expect(err.message).toMatch(/duplicate key|unique constraint/i);
    }
    expect(legacyReplayBlocked).toBe(true);

    // Step F: Test execution and rerun in a non-public schema (tenant_custom)
    await pg.exec(`
      CREATE SCHEMA tenant_custom;
      SET search_path TO tenant_custom;
      CREATE TABLE "ConsumedDownloadToken" (
        "id" VARCHAR(128),
        "jti" VARCHAR(255)
      );
      INSERT INTO "ConsumedDownloadToken" ("id", "jti") VALUES ('t-custom-1', 'dt-tenant-token-1');
      CREATE INDEX "ConsumedDownloadToken_jti_key" ON "ConsumedDownloadToken"("jti");
    `);

    await pg.exec(tokenMigrationSql);
    await verifyCatalogIndexes("tenant_custom");

    // Rerun in tenant_custom to verify idempotency
    await pg.exec(tokenMigrationSql);
    await verifyCatalogIndexes("tenant_custom");

    const tenantRow = await pg.query<{ id: string; jti: string; scope: string }>(
      `SELECT id, jti, scope FROM tenant_custom."ConsumedDownloadToken" WHERE id = 't-custom-1';`
    );
    expect(tenantRow.rows).toHaveLength(1);
    expect(tenantRow.rows[0].jti).toBe("dt-tenant-token-1");
    expect(tenantRow.rows[0].scope).toBe("legacy_unscoped");

    // Step G: Verify clear failure when schema cannot be repaired safely:
    // Case G1: "ConsumedDownloadToken" is a VIEW instead of a base table
    await pg.exec(`
      CREATE SCHEMA broken_view_schema;
      SET search_path TO broken_view_schema;
      CREATE VIEW "ConsumedDownloadToken" AS SELECT 1 AS dummy;
    `);
    let viewFailedClearly = false;
    try {
      await pg.exec(tokenMigrationSql);
    } catch (err: any) {
      viewFailedClearly = true;
      expect(err.message).toMatch(/unsupported relkind|Cannot repair safely/i);
    }
    expect(viewFailedClearly).toBe(true);

    // Case G2: Incompatible table contains rows without any usable token identifier (no jti/token/tokenId/id)
    await pg.exec(`
      CREATE SCHEMA broken_unidentifiable_schema;
      SET search_path TO broken_unidentifiable_schema;
      CREATE TABLE "ConsumedDownloadToken" (
        "note" TEXT
      );
      INSERT INTO "ConsumedDownloadToken" ("note") VALUES ('row-with-no-token-identifier');
    `);
    let unidentifiableFailedClearly = false;
    try {
      await pg.exec(tokenMigrationSql);
    } catch (err: any) {
      unidentifiableFailedClearly = true;
      expect(err.message).toMatch(/without any usable token identifier|Cannot repair safely/i);
    }
    expect(unidentifiableFailedClearly).toBe(true);
  });

  it("9. Rehearses `prisma migrate deploy` CLI on PGlite 18.6 over TCP for fresh database, upgrade from M8, and upgrades from both recorded M9 starting states (non-unique M9 variant + valid M9 variant) while preserving _prisma_migrations checksums and verifying 0-migration second deploys", async () => {
    const {
      createDisposablePostgresServer,
      runPrismaMigrateDeploy,
      seedPrismaMigrationsHistory,
      computeMigrationChecksum,
    } = await import("./lib/pglite-tcp-server");

    // 1. Verify exact immutable SHA-256 checksums against BOTH the independent hard-coded
    //    historical ledger AND the repository manifest (in addition, not instead).
    const expectedChecksums: Record<string, string> = Object.fromEntries(
      manifest.migrations.map((m) => [m.name, m.sha256])
    );

    for (const [name, pinnedHash] of Object.entries(PINNED_HISTORICAL_MIGRATION_CHECKSUMS)) {
      expect(computeMigrationChecksum(name)).toBe(pinnedHash);
      expect(expectedChecksums[name]).toBe(pinnedHash);
    }

    for (const [name, expectedHash] of Object.entries(expectedChecksums)) {
      expect(computeMigrationChecksum(name)).toBe(expectedHash);
    }

    // 2. Scenario A: Fresh PostgreSQL 18.6 (PGlite over TCP) installation via `npx prisma migrate deploy`
    const freshServer = await createDisposablePostgresServer();
    try {
      const verRes = await freshServer.pg.query<{ version: string }>(`SELECT version();`);
      expect(verRes.rows[0].version).toContain("PostgreSQL 18.6");

      const deployFresh = await runPrismaMigrateDeploy(freshServer.databaseUrl);
      expect(deployFresh.stdout).toContain("All migrations have been successfully applied");

      const appliedRes = await freshServer.pg.query<{ migration_name: string; checksum: string }>(
        `SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;`
      );
      expect(appliedRes.rows).toHaveLength(migrationDirs.length);
      for (const row of appliedRes.rows) {
        expect(row.checksum).toBe(expectedChecksums[row.migration_name]);
      }

      // Confirm second deploy on fresh install applies zero migrations
      const deployFreshSecond = await runPrismaMigrateDeploy(freshServer.databaseUrl);
      expect(deployFreshSecond.stdout).toContain("No pending migrations to apply.");
      expect(deployFreshSecond.stdout).not.toContain("Applying migration");
    } finally {
      await freshServer.close();
    }

    // 3. Scenario B: Upgrade from starting state after Migration 3 (M1-M3 applied & recorded in _prisma_migrations)
    const upgM3Server = await createDisposablePostgresServer();
    try {
      await seedPrismaMigrationsHistory(upgM3Server.pg, migrationDirs.slice(0, 3));
      const deployM3 = await runPrismaMigrateDeploy(upgM3Server.databaseUrl);
      expect(deployM3.stdout).toContain(`${migrationDirs.length} migrations found in prisma/migrations`);
      expect(deployM3.stdout).toContain("Applying migration `20261101010000_automated_data_repair_and_reconciliation`");
      expect(deployM3.stdout).toContain("Applying migration `20261112000000_consumed_download_token_forward_fix`");
      expect(deployM3.stdout).toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(deployM3.stdout).toContain("Applying migration `20261114000000_payroll_batch_source_provenance`");
      expect(deployM3.stdout).toContain("All migrations have been successfully applied");
    } finally {
      await upgM3Server.close();
    }

    // 4. Scenario C: Upgrade from starting state after Migration 6 (M1-M6 applied & recorded in _prisma_migrations)
    const upgM6Server = await createDisposablePostgresServer();
    try {
      await seedPrismaMigrationsHistory(upgM6Server.pg, migrationDirs.slice(0, 6));
      const deployM6 = await runPrismaMigrateDeploy(upgM6Server.databaseUrl);
      expect(deployM6.stdout).toContain("Applying migration `20261110000000_schema_parity_and_accounting_reconciliation`");
      expect(deployM6.stdout).toContain("Applying migration `20261111000000_safe_journal_discrepancy_forward_fix`");
      expect(deployM6.stdout).toContain("Applying migration `20261112000000_consumed_download_token_forward_fix`");
      expect(deployM6.stdout).toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(deployM6.stdout).toContain("Applying migration `20261114000000_payroll_batch_source_provenance`");
      expect(deployM6.stdout).toContain("All migrations have been successfully applied");
    } finally {
      await upgM6Server.close();
    }

    // 5. Scenario D1: Upgrade from M1-M8 (M7 checksum b12a8178... where ConsumedDownloadToken is ABSENT)
    //    Confirm M9, M10, and M11 run, recorded _prisma_migrations checksums M1-M8 remain unchanged, and indexes are valid
    const upgAbsentTokenServer = await createDisposablePostgresServer();
    try {
      await seedPrismaMigrationsHistory(upgAbsentTokenServer.pg, migrationDirs.slice(0, 8));
      const preTableCheck = await upgAbsentTokenServer.pg.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ConsumedDownloadToken';`
      );
      expect(Number(preTableCheck.rows[0].c)).toBe(0);

      const deployFromM8 = await runPrismaMigrateDeploy(upgAbsentTokenServer.databaseUrl);
      expect(deployFromM8.stdout).toContain(`${migrationDirs.length} migrations found in prisma/migrations`);
      expect(deployFromM8.stdout).toContain("Applying migration `20261112000000_consumed_download_token_forward_fix`");
      expect(deployFromM8.stdout).toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(deployFromM8.stdout).toContain("Applying migration `20261114000000_payroll_batch_source_provenance`");
      expect(deployFromM8.stdout).not.toContain("Applying migration `20261111000000_safe_journal_discrepancy_forward_fix`");
      expect(deployFromM8.stdout).not.toContain("Applying migration `20261110000000_schema_parity_and_accounting_reconciliation`");
      expect(deployFromM8.stdout).toContain("All migrations have been successfully applied");

      const postHistory = await upgAbsentTokenServer.pg.query<{ migration_name: string; checksum: string }>(
        `SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;`
      );
      expect(postHistory.rows).toHaveLength(migrationDirs.length);
      for (const row of postHistory.rows) {
        expect(row.checksum).toBe(expectedChecksums[row.migration_name]);
      }

      const pkAbsentCheck = await upgAbsentTokenServer.pg.query<{ conname: string; attname: string }>(
        `SELECT c.conname, a.attname
         FROM pg_constraint c
         JOIN pg_class tbl ON tbl.oid = c.conrelid
         JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = c.conkey[1]
         WHERE tbl.relname = 'ConsumedDownloadToken' AND c.contype = 'p' AND array_length(c.conkey, 1) = 1;`
      );
      expect(pkAbsentCheck.rows).toEqual([{ conname: "ConsumedDownloadToken_pkey", attname: "id" }]);

      const idxAbsentCheck = await upgAbsentTokenServer.pg.query<{ relname: string; indisunique: boolean; indisvalid: boolean }>(
        `SELECT idx.relname, ix.indisunique, ix.indisvalid
         FROM pg_class idx
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         WHERE idx.relname IN ('ConsumedDownloadToken_jti_key', 'ConsumedDownloadToken_expiresAt_idx')
         ORDER BY idx.relname;`
      );
      expect(idxAbsentCheck.rows).toEqual([
        { relname: "ConsumedDownloadToken_expiresAt_idx", indisunique: false, indisvalid: true },
        { relname: "ConsumedDownloadToken_jti_key", indisunique: true, indisvalid: true },
      ]);

      // Confirm second deploy applies zero migrations
      const deployD1Second = await runPrismaMigrateDeploy(upgAbsentTokenServer.databaseUrl);
      expect(deployD1Second.stdout).toContain("No pending migrations to apply.");
      expect(deployD1Second.stdout).not.toContain("Applying migration");
    } finally {
      await upgAbsentTokenServer.close();
    }

    // 6. Scenario D2 [RECORDED M9 NON-UNIQUE INDEX VARIANT]: Upgrade from a database that ALREADY recorded Migration 9
    //    (20261112000000_consumed_download_token_forward_fix) in _prisma_migrations where ConsumedDownloadToken_jti_key
    //    was left non-unique (simulating an installation that recorded Archive 4's M9 variant) + unexpired token row.
    //    Confirm Prisma skips M1-M9, preserves all 9 recorded checksums (including the recorded M9 checksum), runs ONLY M10
    //    (20261113000000_enforce_consumed_download_token_uniqueness), repairs ConsumedDownloadToken_jti_key to unique,
    //    and retains the unexpired token record.
    const upgRecordedM9DefectiveServer = await createDisposablePostgresServer();
    try {
      await seedPrismaMigrationsHistory(upgRecordedM9DefectiveServer.pg, migrationDirs.slice(0, 8));
      const archive4SimulatedM9Checksum = "a400000000000000000000000000000000000000000000000000000000000004";
      await upgRecordedM9DefectiveServer.pg.exec(`
        DROP TABLE IF EXISTS "ConsumedDownloadToken" CASCADE;
        CREATE TABLE "ConsumedDownloadToken" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "jti" TEXT NOT NULL,
          "scope" TEXT NOT NULL,
          "userId" TEXT,
          "expiresAt" TIMESTAMP(3) NOT NULL,
          "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX "ConsumedDownloadToken_jti_key" ON "ConsumedDownloadToken"("jti");
        CREATE INDEX "ConsumedDownloadToken_expiresAt_idx" ON "ConsumedDownloadToken"("expiresAt");
        INSERT INTO "ConsumedDownloadToken" ("id", "jti", "scope", "userId", "expiresAt")
        VALUES ('pre-upg-tok-1', 'dt-pre-upg-jti-001', '/api/documents/1/download', 'u1', NOW() + INTERVAL '1 hour');
        INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
        VALUES ('m9-archive4-recorded-id', '${archive4SimulatedM9Checksum}', NOW(), '20261112000000_consumed_download_token_forward_fix', NOW(), 1);
      `);

      // Confirm index is NON-UNIQUE before running `prisma migrate deploy`
      const preIdxCheck = await upgRecordedM9DefectiveServer.pg.query<{ indisunique: boolean }>(
        `SELECT ix.indisunique FROM pg_class idx JOIN pg_index ix ON ix.indexrelid = idx.oid WHERE idx.relname = 'ConsumedDownloadToken_jti_key';`
      );
      expect(preIdxCheck.rows[0].indisunique).toBe(false);

      const deployM10FromDefectiveM9 = await runPrismaMigrateDeploy(upgRecordedM9DefectiveServer.databaseUrl);
      expect(deployM10FromDefectiveM9.stdout).toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(deployM10FromDefectiveM9.stdout).not.toContain("Applying migration `20261112000000_consumed_download_token_forward_fix`");
      expect(deployM10FromDefectiveM9.stdout).not.toContain("Applying migration `20261111000000_safe_journal_discrepancy_forward_fix`");
      expect(deployM10FromDefectiveM9.stdout).toContain("All migrations have been successfully applied");

      // Confirm M1-M9 recorded checksums (including the recorded M9 checksum) remain untouched and M10 is recorded
      const postD2History = await upgRecordedM9DefectiveServer.pg.query<{ migration_name: string; checksum: string }>(
        `SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;`
      );
      expect(postD2History.rows).toHaveLength(migrationDirs.length);
      for (const row of postD2History.rows) {
        if (row.migration_name === "20261112000000_consumed_download_token_forward_fix") {
          expect(row.checksum).toBe(archive4SimulatedM9Checksum);
        } else {
          expect(row.checksum).toBe(expectedChecksums[row.migration_name]);
        }
      }

      // Confirm PK, repaired unique jti index, and expiresAt index are all valid, and unexpired row survives
      const pkD2Check = await upgRecordedM9DefectiveServer.pg.query<{ conname: string; attname: string }>(
        `SELECT c.conname, a.attname
         FROM pg_constraint c
         JOIN pg_class tbl ON tbl.oid = c.conrelid
         JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = c.conkey[1]
         WHERE tbl.relname = 'ConsumedDownloadToken' AND c.contype = 'p' AND array_length(c.conkey, 1) = 1;`
      );
      expect(pkD2Check.rows).toEqual([{ conname: "ConsumedDownloadToken_pkey", attname: "id" }]);

      const idxD2Check = await upgRecordedM9DefectiveServer.pg.query<{ relname: string; indisunique: boolean; indisvalid: boolean }>(
        `SELECT idx.relname, ix.indisunique, ix.indisvalid
         FROM pg_class idx
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         WHERE idx.relname IN ('ConsumedDownloadToken_jti_key', 'ConsumedDownloadToken_expiresAt_idx')
         ORDER BY idx.relname;`
      );
      expect(idxD2Check.rows).toEqual([
        { relname: "ConsumedDownloadToken_expiresAt_idx", indisunique: false, indisvalid: true },
        { relname: "ConsumedDownloadToken_jti_key", indisunique: true, indisvalid: true },
      ]);

      const tokCount = await upgRecordedM9DefectiveServer.pg.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM "ConsumedDownloadToken" WHERE jti = 'dt-pre-upg-jti-001';`
      );
      expect(Number(tokCount.rows[0].c)).toBe(1);

      // Confirm second prisma migrate deploy applies zero migrations
      const deployD2Second = await runPrismaMigrateDeploy(upgRecordedM9DefectiveServer.databaseUrl);
      expect(deployD2Second.stdout).toContain("No pending migrations to apply.");
      expect(deployD2Second.stdout).not.toContain("Applying migration");
    } finally {
      await upgRecordedM9DefectiveServer.close();
    }

    // 7. Scenario D3 [RECORDED M9 REVISED VARIANT]: Upgrade from a database that already recorded repository M1-M9
    //    (M9 checksum 02b76780...) with valid PK/unique jti/expiresAt indexes + unexpired token row
    const upgValidM9Server = await createDisposablePostgresServer();
    try {
      await seedPrismaMigrationsHistory(upgValidM9Server.pg, migrationDirs.slice(0, 9));
      await upgValidM9Server.pg.exec(`
        INSERT INTO "ConsumedDownloadToken" ("id", "jti", "scope", "userId", "expiresAt")
        VALUES ('pre-valid-tok-1', 'dt-pre-valid-jti-001', '/api/documents/9/download', 'u1', NOW() + INTERVAL '1 hour');
      `);

      const deployD3 = await runPrismaMigrateDeploy(upgValidM9Server.databaseUrl);
      expect(deployD3.stdout).toContain("Applying migration `20261113000000_enforce_consumed_download_token_uniqueness`");
      expect(deployD3.stdout).not.toContain("Applying migration `20261112000000_consumed_download_token_forward_fix`");
      expect(deployD3.stdout).not.toContain("Applying migration `20261111000000_safe_journal_discrepancy_forward_fix`");
      expect(deployD3.stdout).toContain("All migrations have been successfully applied");

      const postD3History = await upgValidM9Server.pg.query<{ migration_name: string; checksum: string }>(
        `SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name;`
      );
      expect(postD3History.rows).toHaveLength(migrationDirs.length);
      for (const row of postD3History.rows) {
        expect(row.checksum).toBe(expectedChecksums[row.migration_name]);
      }

      const validTokCount = await upgValidM9Server.pg.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM "ConsumedDownloadToken" WHERE jti = 'dt-pre-valid-jti-001';`
      );
      expect(Number(validTokCount.rows[0].c)).toBe(1);

      const idxD3Check = await upgValidM9Server.pg.query<{ relname: string; indisunique: boolean; indisvalid: boolean }>(
        `SELECT idx.relname, ix.indisunique, ix.indisvalid
         FROM pg_class idx
         JOIN pg_index ix ON ix.indexrelid = idx.oid
         WHERE idx.relname IN ('ConsumedDownloadToken_jti_key', 'ConsumedDownloadToken_expiresAt_idx')
         ORDER BY idx.relname;`
      );
      expect(idxD3Check.rows).toEqual([
        { relname: "ConsumedDownloadToken_expiresAt_idx", indisunique: false, indisvalid: true },
        { relname: "ConsumedDownloadToken_jti_key", indisunique: true, indisvalid: true },
      ]);

      const deployD3Second = await runPrismaMigrateDeploy(upgValidM9Server.databaseUrl);
      expect(deployD3Second.stdout).toContain("No pending migrations to apply.");
      expect(deployD3Second.stdout).not.toContain("Applying migration");
    } finally {
      await upgValidM9Server.close();
    }
  }, 120000);

  it("10. Accounting Gate Probe: Re-runs the SAR 100 / SAR 250 conflicting POSTED journal fixture through PostgreSQL migrations and reports before/after statuses, lines, posted totals, and stored balances", async () => {
    const pg = new PGlite();

    // Apply migrations 1 through 7 first
    for (let i = 0; i < 7; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Drop unique index on JournalEntry temporarily to seed the pre-existing conflicting POSTED journals
    await pg.exec(`DROP INDEX IF EXISTS "JournalEntry_referenceType_referenceId_key";`);

    // Seed accounts 1200 (AR) and 4010 (Revenue) with stored balance = 350.00 SAR (reflecting both 100 SAR + 250 SAR POSTED journals)
    await pg.exec(`
      INSERT INTO "Account" ("id", "code", "name", "nameAr", "type", "category", "currency", "balance", "isActive", "createdAt")
      VALUES
        ('acc-gate-1200', '1200', 'Accounts Receivable', 'حسابات المدينين', 'ASSET', 'CURRENT_ASSETS', 'SAR', 350.00, true, NOW()),
        ('acc-gate-4010', '4010', 'Contracting Revenue', 'إيرادات المقاولات', 'REVENUE', 'REVENUE', 'SAR', 350.00, true, NOW());

      INSERT INTO "JournalEntry" ("id", "code", "entryDate", "description", "referenceType", "referenceId", "status", "totalDebit", "totalCredit", "createdAt")
      VALUES
        ('jv-posted-100', 'JV-GATE-100', TIMESTAMP '2026-05-01 10:00:00', 'Posted Invoice Journal 100 SAR', 'INVOICE', 'inv-conflict-100-250', 'POSTED', 100.00, 100.00, TIMESTAMP '2026-05-01 10:00:00'),
        ('jv-posted-250', 'JV-GATE-250', TIMESTAMP '2026-05-01 11:00:00', 'Conflicting Posted Invoice Journal 250 SAR', 'INVOICE', 'inv-conflict-100-250', 'POSTED', 250.00, 250.00, TIMESTAMP '2026-05-01 11:00:00');

      INSERT INTO "JournalEntryLine" ("id", "journalEntryId", "accountId", "debit", "credit", "description")
      VALUES
        ('jvl-gate-100-dr', 'jv-posted-100', 'acc-gate-1200', 100.00, 0.00, 'AR 100 SAR'),
        ('jvl-gate-100-cr', 'jv-posted-100', 'acc-gate-4010', 0.00, 100.00, 'Revenue 100 SAR'),
        ('jvl-gate-250-dr', 'jv-posted-250', 'acc-gate-1200', 250.00, 0.00, 'AR 250 SAR'),
        ('jvl-gate-250-cr', 'jv-posted-250', 'acc-gate-4010', 0.00, 250.00, 'Revenue 250 SAR');
    `);

    // Capture BEFORE migration state
    const preJournals = await pg.query<{ id: string; status: string; referenceType: string; totalDebit: string; lineCount: string }>(
      `SELECT je.id, je.status, je."referenceType", je."totalDebit"::text, COUNT(jel.id)::text AS "lineCount"
       FROM "JournalEntry" je
       LEFT JOIN "JournalEntryLine" jel ON jel."journalEntryId" = je.id
       WHERE je.id IN ('jv-posted-100', 'jv-posted-250')
       GROUP BY je.id, je.status, je."referenceType", je."totalDebit"
       ORDER BY je.id;`
    );
    const prePostedTotals = await pg.query<{ debit_sum: string; credit_sum: string }>(
      `SELECT COALESCE(SUM(jel.debit), 0)::text AS debit_sum, COALESCE(SUM(jel.credit), 0)::text AS credit_sum
       FROM "JournalEntryLine" jel
       JOIN "JournalEntry" je ON je.id = jel."journalEntryId"
       WHERE je.status = 'POSTED';`
    );
    const preBalances = await pg.query<{ code: string; balance: string }>(
      `SELECT code, balance::text FROM "Account" WHERE code IN ('1200', '4010') ORDER BY code;`
    );

    expect(preJournals.rows).toEqual([
      { id: "jv-posted-100", status: "POSTED", referenceType: "INVOICE", totalDebit: "100", lineCount: "2" },
      { id: "jv-posted-250", status: "POSTED", referenceType: "INVOICE", totalDebit: "250", lineCount: "2" },
    ]);
    expect(Number(prePostedTotals.rows[0].debit_sum)).toBe(350.0);
    expect(Number(prePostedTotals.rows[0].credit_sum)).toBe(350.0);
    expect(Number(preBalances.rows[0].balance)).toBe(350.0);
    expect(Number(preBalances.rows[1].balance)).toBe(350.0);

    // Apply Migrations 8 and 9
    for (let i = 7; i < migrationDirs.length; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    // Capture AFTER migration state
    const postJournals = await pg.query<{ id: string; status: string; referenceType: string; totalDebit: string; lineCount: string }>(
      `SELECT je.id, je.status, je."referenceType", je."totalDebit"::text, COUNT(jel.id)::text AS "lineCount"
       FROM "JournalEntry" je
       LEFT JOIN "JournalEntryLine" jel ON jel."journalEntryId" = je.id
       WHERE je.id IN ('jv-posted-100', 'jv-posted-250')
       GROUP BY je.id, je.status, je."referenceType", je."totalDebit"
       ORDER BY je.id;`
    );
    const postPostedTotals = await pg.query<{ debit_sum: string; credit_sum: string }>(
      `SELECT COALESCE(SUM(jel.debit), 0)::text AS debit_sum, COALESCE(SUM(jel.credit), 0)::text AS credit_sum
       FROM "JournalEntryLine" jel
       JOIN "JournalEntry" je ON je.id = jel."journalEntryId"
       WHERE je.status = 'POSTED';`
    );
    const postAllRetainedTotals = await pg.query<{ debit_sum: string; credit_sum: string }>(
      `SELECT COALESCE(SUM(jel.debit), 0)::text AS debit_sum, COALESCE(SUM(jel.credit), 0)::text AS credit_sum
       FROM "JournalEntryLine" jel
       JOIN "JournalEntry" je ON je.id = jel."journalEntryId"
       WHERE je.id IN ('jv-posted-100', 'jv-posted-250');`
    );
    const postBalances = await pg.query<{ code: string; balance: string }>(
      `SELECT code, balance::text FROM "Account" WHERE code IN ('1200', '4010') ORDER BY code;`
    );

    // Both journals and all 4 lines survive; jv-posted-100 remains POSTED, jv-posted-250 is quarantined to DISCREPANCY_REVIEW
    expect(postJournals.rows).toEqual([
      { id: "jv-posted-100", status: "POSTED", referenceType: "INVOICE", totalDebit: "100", lineCount: "2" },
      { id: "jv-posted-250", status: "DISCREPANCY_REVIEW", referenceType: "DISCREPANCY_INVOICE", totalDebit: "250", lineCount: "2" },
    ]);
    expect(Number(postAllRetainedTotals.rows[0].debit_sum)).toBe(350.0);
    // Active POSTED total is now 100.00 SAR (since 250.00 SAR is in DISCREPANCY_REVIEW)
    expect(Number(postPostedTotals.rows[0].debit_sum)).toBe(100.0);
    expect(Number(postPostedTotals.rows[0].credit_sum)).toBe(100.0);
    // Stored Account.balance in SQL migration is rebuilt from status = 'POSTED' -> 100.00 SAR (reduced from 350.00 SAR prior to manual adjudication)
    expect(Number(postBalances.rows[0].balance)).toBe(100.0);
    expect(Number(postBalances.rows[1].balance)).toBe(100.0);

    // Replay only the specifically idempotent M8-M10 fixes. Later schema additions are applied once by Prisma.
    for (let i = 7; i < 10; i++) {
      const sql = fs.readFileSync(path.join(migrationsDir, migrationDirs[i], "migration.sql"), "utf-8");
      await pg.exec(sql);
    }

    const rerunJournals = await pg.query<{ id: string; status: string; referenceType: string; totalDebit: string; lineCount: string }>(
      `SELECT je.id, je.status, je."referenceType", je."totalDebit"::text, COUNT(jel.id)::text AS "lineCount"
       FROM "JournalEntry" je
       LEFT JOIN "JournalEntryLine" jel ON jel."journalEntryId" = je.id
       WHERE je.id IN ('jv-posted-100', 'jv-posted-250')
       GROUP BY je.id, je.status, je."referenceType", je."totalDebit"
       ORDER BY je.id;`
    );
    const rerunPostedTotals = await pg.query<{ debit_sum: string; credit_sum: string }>(
      `SELECT COALESCE(SUM(jel.debit), 0)::text AS debit_sum, COALESCE(SUM(jel.credit), 0)::text AS credit_sum
       FROM "JournalEntryLine" jel
       JOIN "JournalEntry" je ON je.id = jel."journalEntryId"
       WHERE je.status = 'POSTED';`
    );
    const rerunAllRetainedTotals = await pg.query<{ debit_sum: string; credit_sum: string }>(
      `SELECT COALESCE(SUM(jel.debit), 0)::text AS debit_sum, COALESCE(SUM(jel.credit), 0)::text AS credit_sum
       FROM "JournalEntryLine" jel
       JOIN "JournalEntry" je ON je.id = jel."journalEntryId"
       WHERE je.id IN ('jv-posted-100', 'jv-posted-250');`
    );
    const rerunBalances = await pg.query<{ code: string; balance: string }>(
      `SELECT code, balance::text FROM "Account" WHERE code IN ('1200', '4010') ORDER BY code;`
    );

    expect(rerunJournals.rows).toEqual([
      { id: "jv-posted-100", status: "POSTED", referenceType: "INVOICE", totalDebit: "100", lineCount: "2" },
      { id: "jv-posted-250", status: "DISCREPANCY_REVIEW", referenceType: "DISCREPANCY_INVOICE", totalDebit: "250", lineCount: "2" },
    ]);
    expect(Number(rerunAllRetainedTotals.rows[0].debit_sum)).toBe(350.0);
    expect(Number(rerunPostedTotals.rows[0].debit_sum)).toBe(100.0);
    expect(Number(rerunPostedTotals.rows[0].credit_sum)).toBe(100.0);
    expect(Number(rerunBalances.rows[0].balance)).toBe(100.0);
    expect(Number(rerunBalances.rows[1].balance)).toBe(100.0);
  });

  it("11. Smoke-tests the CommonJS production bundle (`node dist/server.cjs`) against migrated PostgreSQL 18.6 (PGlite TCP) from both extracted archive layout and Docker runner layout, including readiness when migrations are pending or DB is unavailable", async () => {
    const { createDisposablePostgresServer, seedPrismaMigrationsHistory } = await import("./lib/pglite-tcp-server");
    const { spawn } = await import("child_process");
    const os = await import("os");
    const net = await import("net");
    const jwt = (await import("jsonwebtoken")).default;

    // Ensure dist/server.cjs is freshly bundled with the fixed server/db.ts and server.ts
    bundleServerForReconciliationTest();
    const distServerPath = path.join(process.cwd(), "dist", "server.cjs");
    expect(fs.existsSync(distServerPath)).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "server", "generated", "prisma-postgres"))).toBe(true);

    const getFreePort = (): Promise<number> =>
      new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, "127.0.0.1", () => {
          const port = (srv.address() as { port: number }).port;
          srv.close((err) => (err ? reject(err) : resolve(port)));
        });
      });

    const pgServer = await createDisposablePostgresServer();
    try {
      const pgVerRes = await pgServer.pg.query<{ version: string }>("SELECT version();");
      expect(pgVerRes.rows[0]?.version).toContain("PostgreSQL 18.6");

      await seedPrismaMigrationsHistory(pgServer.pg, migrationDirs);

      const smokeUser = {
        id: "prod-smoke-admin-01",
        email: "prod-smoke-admin@amoagc.com",
        name: "Prod Bundle Smoke Admin",
        role: "Admin",
      };
      await pgServer.pg.query(
        `INSERT INTO "User" ("id", "email", "name", "role", "passwordHash", "isActive")
         VALUES ($1, $2, $3, $4, 'hash-smoke', true)
         ON CONFLICT ("id") DO NOTHING;`,
        [smokeUser.id, smokeUser.email, smokeUser.name, smokeUser.role]
      );
      await pgServer.pg.query(
        `INSERT INTO "Client" ("id", "code", "name", "type", "status", "createdAt", "updatedAt")
         VALUES ('cl-prod-smoke-1', 'CL-PROD-SMOKE-01', 'AMOAGC Production Smoke Client', 'CLIENT', 'ACTIVE', NOW(), NOW())
         ON CONFLICT ("id") DO NOTHING;`
      );

      const prodJwtSecret = "K9#vM2$pQ8!xL5@zR3&wN7*tB4^yF6%hJ1_dG0+cS8";
      const prodCronSecret = "X4!qW9#eR2$tY7%uI1^oP6&aS3*dF8_gH5+jK0-lZ2";
      const authToken = jwt.sign({...smokeUser,amr:["pwd","otp"]}, prodJwtSecret, { expiresIn: "10m" });

      const verifyBundleLayout = async (layoutCwd: string, layoutLabel: string) => {
        // Start with Migration 10 pending in _prisma_migrations to verify pending-migration readiness (503)
        await pgServer.pg.query(
          `DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261113000000_enforce_consumed_download_token_uniqueness';`
        );

        const port = await getFreePort();
        const child = spawn("node", ["dist/server.cjs", "--port", String(port), "--host", "127.0.0.1"], {
          cwd: layoutCwd,
          env: {
            ...process.env,
            NODE_ENV: "production",
            PORT: String(port),
            DATABASE_URL: pgServer.databaseUrl,
            JWT_SECRET: prodJwtSecret,
            CRON_SECRET: prodCronSecret,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => {
          stdout += d.toString();
        });
        child.stderr.on("data", (d) => {
          stderr += d.toString();
        });

        try {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => {
              reject(new Error(`[${layoutLabel}] Timed out waiting for dist/server.cjs startup. stdout=${stdout} stderr=${stderr}`));
            }, 20000);
            const interval = setInterval(() => {
              if (stdout.includes("Server running on http://")) {
                clearTimeout(timeout);
                clearInterval(interval);
                resolve();
              } else if (child.exitCode !== null) {
                clearTimeout(timeout);
                clearInterval(interval);
                reject(new Error(`[${layoutLabel}] dist/server.cjs exited prematurely (code=${child.exitCode}). stdout=${stdout} stderr=${stderr}`));
              }
            }, 100);
          });

          // 1. Liveness check (/health) -> 200 alive even while migrations are pending
          const healthPendingRes = await fetch(`http://127.0.0.1:${port}/health`);
          expect(healthPendingRes.status).toBe(200);
          const healthPendingBody = await healthPendingRes.json();
          expect(healthPendingBody.status).toBe("alive");

          // 2. Readiness check (/ready) while Migration 10 is pending -> 503 unhealthy (migrationsPending: true)
          const readyPendingRes = await fetch(`http://127.0.0.1:${port}/ready`);
          expect(readyPendingRes.status).toBe(503);
          const readyPendingBody = await readyPendingRes.json();
          expect(readyPendingBody.status).toBe("unhealthy");
          expect(readyPendingBody.dbConnected).toBe(true);
          expect(readyPendingBody.migrationsPending).toBe(true);
          expect(readyPendingBody.pendingMigrations).toEqual(["20261113000000_enforce_consumed_download_token_uniqueness"]);

          // 3. Apply Migration 10 and record it in _prisma_migrations, then verify /ready transitions to 200 ready
          const crypto = await import("crypto");
          const m10Name = "20261113000000_enforce_consumed_download_token_uniqueness";
          const m10Path = path.join(migrationsDir, m10Name, "migration.sql");
          const m10Sql = fs.readFileSync(m10Path, "utf-8");
          const m10Hash = crypto.createHash("sha256").update(fs.readFileSync(m10Path)).digest("hex");
          await pgServer.pg.exec(m10Sql);
          await pgServer.pg.query(
            `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
             VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
            ["m10-" + Date.now(), m10Hash, m10Name]
          );

          const readyRes = await fetch(`http://127.0.0.1:${port}/ready`);
          expect(readyRes.status).toBe(200);
          const readyBody = await readyRes.json();
          expect(readyBody.status).toBe("ready");
          expect(readyBody.dbConnected).toBe(true);
          expect(readyBody.initialized).toBe(true);
          expect(readyBody.migrationsPending).toBe(false);

          // 4. Exercise database-backed authenticated endpoint (GET /api/clients)
          const clientsRes = await fetch(`http://127.0.0.1:${port}/api/clients`, {
            headers: { Authorization: `Bearer ${authToken}` },
          });
          expect(clientsRes.status).toBe(200);
          const clientsData = await clientsRes.json();
          const clientsList = Array.isArray(clientsData) ? clientsData : clientsData.data || [];
          expect(clientsList.some((c: any) => c.code === "CL-PROD-SMOKE-01")).toBe(true);
        } finally {
          if (child.exitCode === null && !child.killed) {
            child.kill("SIGTERM");
            await new Promise<void>((r) => {
              child.once("exit", () => r());
              setTimeout(() => {
                if (child.exitCode === null) child.kill("SIGKILL");
                r();
              }, 2000).unref();
            });
          }
        }
      };

      // Layout A: Extracted archive layout (/app/applet with server/generated/prisma-postgres present)
      await verifyBundleLayout(process.cwd(), "Extracted Archive Layout");

      // Layout B: Docker runner stage layout (isolated /app runner directory with package.json, node_modules, dist, prisma, scripts, server/generated)
      const runnerDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-docker-runner-"));
      try {
        fs.copyFileSync(path.join(process.cwd(), "package.json"), path.join(runnerDir, "package.json"));
        fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(runnerDir, "node_modules"), "dir");
        fs.symlinkSync(path.join(process.cwd(), "dist"), path.join(runnerDir, "dist"), "dir");
        fs.symlinkSync(path.join(process.cwd(), "prisma"), path.join(runnerDir, "prisma"), "dir");
        fs.symlinkSync(path.join(process.cwd(), "scripts"), path.join(runnerDir, "scripts"), "dir");
        fs.mkdirSync(path.join(runnerDir, "server"), { recursive: true });
        fs.symlinkSync(
          path.join(process.cwd(), "server", "generated"),
          path.join(runnerDir, "server", "generated"),
          "dir"
        );

        await verifyBundleLayout(runnerDir, "Docker Runner Stage Layout");

        // Layout B + Database Unavailable Check: verify /health (200) and /ready (503 dbConnected: false) when PostgreSQL is unreachable
        const closedDbPort = await getFreePort();
        const unavailPort = await getFreePort();
        const unavailChild = spawn("node", ["dist/server.cjs", "--port", String(unavailPort), "--host", "127.0.0.1"], {
          cwd: runnerDir,
          env: {
            ...process.env,
            NODE_ENV: "production",
            PORT: String(unavailPort),
            DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${closedDbPort}/gcm_erp_unavailable?schema=public&connect_timeout=1`,
            JWT_SECRET: prodJwtSecret,
            CRON_SECRET: prodCronSecret,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });

        let uStdout = "";
        let uStderr = "";
        unavailChild.stdout.on("data", (d) => {
          uStdout += d.toString();
        });
        unavailChild.stderr.on("data", (d) => {
          uStderr += d.toString();
        });

        try {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => {
              reject(new Error(`[DB Unavailable Check] Timed out waiting for startup. stdout=${uStdout} stderr=${uStderr}`));
            }, 20000);
            const interval = setInterval(() => {
              if (uStdout.includes("Server running on http://")) {
                clearTimeout(timeout);
                clearInterval(interval);
                resolve();
              } else if (unavailChild.exitCode !== null) {
                clearTimeout(timeout);
                clearInterval(interval);
                reject(new Error(`[DB Unavailable Check] Exited prematurely (${unavailChild.exitCode}). stdout=${uStdout} stderr=${uStderr}`));
              }
            }, 100);
          });

          const uHealthRes = await fetch(`http://127.0.0.1:${unavailPort}/health`);
          expect(uHealthRes.status).toBe(200);
          const uHealthBody = await uHealthRes.json();
          expect(uHealthBody.status).toBe("alive");

          const uReadyRes = await fetch(`http://127.0.0.1:${unavailPort}/ready`);
          expect(uReadyRes.status).toBe(503);
          const uReadyBody = await uReadyRes.json();
          expect(uReadyBody.status).toBe("unhealthy");
          expect(uReadyBody.dbConnected).toBe(false);
          expect(uReadyBody.initialized).toBe(false);
        } finally {
          if (unavailChild.exitCode === null && !unavailChild.killed) {
            unavailChild.kill("SIGTERM");
            await new Promise<void>((r) => {
              unavailChild.once("exit", () => r());
              setTimeout(() => {
                if (unavailChild.exitCode === null) unavailChild.kill("SIGKILL");
                r();
              }, 2000).unref();
            });
          }
        }
      } finally {
        fs.rmSync(runnerDir, { recursive: true, force: true });
      }
    } finally {
      await pgServer.close();
    }
  }, 120000);

  it("12. Enforces fail-closed production readiness (/ready -> 503 and prevents accounting service initialization) at Migration 8 when prisma/migrations is missing, empty, missing/empty/checksum-mismatched SQL, pending (M9 & M10), incomplete, or DB is unavailable, and recovers to 200 after M9 & M10 are applied", async () => {
    const { createDisposablePostgresServer, seedPrismaMigrationsHistory } = await import("./lib/pglite-tcp-server");
    const { spawn } = await import("child_process");
    const os = await import("os");
    const net = await import("net");
    const crypto = await import("crypto");
    const jwt = (await import("jsonwebtoken")).default;

    // Static verification of canonical Dockerfile.prod builder ordering, runner stage & /ready healthcheck
    const dockerfileProdPath = path.join(process.cwd(), "Dockerfile.prod");
    expect(fs.existsSync(dockerfileProdPath)).toBe(true);
    const dockerfileProd = fs.readFileSync(dockerfileProdPath, "utf-8");
    const copyScriptIdx = dockerfileProd.indexOf("COPY scripts/generate-postgres-client.ts ./scripts/generate-postgres-client.ts");
    const npmCiIdx = dockerfileProd.indexOf("RUN npm ci");
    expect(copyScriptIdx).toBeGreaterThan(-1);
    expect(npmCiIdx).toBeGreaterThan(copyScriptIdx);
    expect(dockerfileProd).toContain("COPY --chown=node:node --from=builder /app/prisma ./prisma");
    expect(dockerfileProd).toContain("COPY --chown=node:node --from=builder /app/server/generated ./server/generated");
    expect(dockerfileProd).toContain("USER node");
    expect(dockerfileProd).toContain('CMD ["node", "dist/server.cjs"]');
    expect(dockerfileProd).toContain("/ready");

    const getFreePort = (): Promise<number> =>
      new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, "127.0.0.1", () => {
          const port = (srv.address() as { port: number }).port;
          srv.close((err) => (err ? reject(err) : resolve(port)));
        });
      });

    // Seed disposable PostgreSQL 18.6 at Migration 8 (M1..M8 applied; M9 and M10 not applied)
    const m1ToM8 = migrationDirs.slice(0, 8);
    const m7Name = "20261110000000_schema_parity_and_accounting_reconciliation";
    const m8Name = "20261111000000_safe_journal_discrepancy_forward_fix";
    const m9Name = "20261112000000_consumed_download_token_forward_fix";
    const m10Name = "20261113000000_enforce_consumed_download_token_uniqueness";
    const m11Name = "20261114000000_payroll_batch_source_provenance";
    const m12Name = "20261115000000_wave2_sales_inventory_billing";
    const m13Name = "20261116000000_wave3_pos_b2c_reporting";
    const m14Name = "20261117000000_wave4_payroll_hr_portal";
    const m15Name = "20261118000000_wave5_treasury_fiscal_governance";
    const m16Name = "20261119000000_manpower_m3_compliance_billing";
    const m17Name = "20261120000000_wave_c5_structural_fks_fleet_ksa_compliance";
    const m18Name = "20261201000000_personnel_domain_hr_review";
    const m19Name = "20261202000000_company_monthly_payroll";
    const m20Name = "20261203000000_project_resource_requisitions";
    const m21Name = "20261204000000_enquiry_classification";
    const m22Name = "20261205000000_project_time_and_independent_requests";
    const m23Name = "20261206000000_commercial_details_and_material_cost_separation";

    const pgServer = await createDisposablePostgresServer();

    bundleServerForReconciliationTest();

    const runnerDir = fs.mkdtempSync(path.join(os.tmpdir(), "gcm-fail-closed-runner-"));

    try {
      await seedPrismaMigrationsHistory(pgServer.pg, m1ToM8);

      // Ensure Account table starts completely empty so we can detect whether ensureChartOfAccounts() ran
      await pgServer.pg.exec(`DELETE FROM "JournalEntryLine"; DELETE FROM "JournalEntry"; DELETE FROM "Account";`);
      const getAccountCount = async (): Promise<number> => {
        const res = await pgServer.pg.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "Account";`);
        return res.rows[0]?.cnt ?? 0;
      };
      expect(await getAccountCount()).toBe(0);

      // Prepare runner directory layout without symlinking the project's prisma/migrations yet
      fs.copyFileSync(path.join(process.cwd(), "package.json"), path.join(runnerDir, "package.json"));
      fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(runnerDir, "node_modules"), "dir");
      fs.symlinkSync(path.join(process.cwd(), "dist"), path.join(runnerDir, "dist"), "dir");
      fs.symlinkSync(path.join(process.cwd(), "scripts"), path.join(runnerDir, "scripts"), "dir");
      fs.mkdirSync(path.join(runnerDir, "server"), { recursive: true });
      fs.symlinkSync(
        path.join(process.cwd(), "server", "generated"),
        path.join(runnerDir, "server", "generated"),
        "dir"
      );
      fs.mkdirSync(path.join(runnerDir, "prisma"), { recursive: true });
      fs.copyFileSync(
        path.join(process.cwd(), "prisma", "schema.prisma"),
        path.join(runnerDir, "prisma", "schema.prisma")
      );

      const prodJwtSecret = "K9#vM2$pQ8!xL5@zR3&wN7*tB4^yF6%hJ1_dG0+cS8";
      const prodCronSecret = "X4!qW9#eR2$tY7%uI1^oP6&aS3*dF8_gH5+jK0-lZ2";
      const port = await getFreePort();

      const child = spawn("node", ["dist/server.cjs", "--port", String(port), "--host", "127.0.0.1"], {
        cwd: runnerDir,
        env: {
          ...process.env,
          NODE_ENV: "production",
          PORT: String(port),
          DATABASE_URL: pgServer.databaseUrl,
          JWT_SECRET: prodJwtSecret,
          CRON_SECRET: prodCronSecret,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => {
        stdout += d.toString();
      });
      child.stderr.on("data", (d) => {
        stderr += d.toString();
      });

      try {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error(`[Fail-Closed Runner] Timed out waiting for startup. stdout=${stdout} stderr=${stderr}`));
          }, 20000);
          const interval = setInterval(() => {
            if (stdout.includes("Server running on http://")) {
              clearTimeout(timeout);
              clearInterval(interval);
              resolve();
            } else if (child.exitCode !== null) {
              clearTimeout(timeout);
              clearInterval(interval);
              reject(new Error(`[Fail-Closed Runner] Exited prematurely (${child.exitCode}). stdout=${stdout} stderr=${stderr}`));
            }
          }, 100);
        });

        const runnerMigrationsDir = path.join(runnerDir, "prisma", "migrations");

        // Case 1: Missing prisma/migrations directory -> /health is 200, /ready is 503, Account count remains 0
        expect(fs.existsSync(runnerMigrationsDir)).toBe(false);
        const healthMissingRes = await fetch(`http://127.0.0.1:${port}/health`);
        expect(healthMissingRes.status).toBe(200);
        expect((await healthMissingRes.json()).status).toBe("alive");

        const readyMissingRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyMissingRes.status).toBe(503);
        const readyMissingBody = await readyMissingRes.json();
        expect(readyMissingBody.status).toBe("unhealthy");
        expect(readyMissingBody.dbConnected).toBe(true);
        expect(readyMissingBody.initialized).toBe(false);
        expect(readyMissingBody.inventoryValid).toBe(false);
        expect(readyMissingBody.migrationsPending).toBe(true);
        expect(readyMissingBody.error).toContain("Migration inventory missing");
        expect(await getAccountCount()).toBe(0);

        // Case 2: Empty prisma/migrations directory -> /ready is 503, Account count remains 0
        fs.mkdirSync(runnerMigrationsDir, { recursive: true });
        const readyEmptyRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyEmptyRes.status).toBe(503);
        const readyEmptyBody = await readyEmptyRes.json();
        expect(readyEmptyBody.status).toBe("unhealthy");
        expect(readyEmptyBody.initialized).toBe(false);
        expect(readyEmptyBody.inventoryValid).toBe(false);
        expect(readyEmptyBody.migrationsPending).toBe(true);
        expect(readyEmptyBody.error).toContain("Migration inventory empty");
        expect(await getAccountCount()).toBe(0);

        // Case 3a: Migration directory with missing migration.sql file -> /ready is 503, Account count remains 0
        const brokenMigDir = path.join(runnerMigrationsDir, "20260811000000_init_postgres");
        fs.mkdirSync(brokenMigDir, { recursive: true });
        const readyMissingSqlRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyMissingSqlRes.status).toBe(503);
        const readyMissingSqlBody = await readyMissingSqlRes.json();
        expect(readyMissingSqlBody.status).toBe("unhealthy");
        expect(readyMissingSqlBody.initialized).toBe(false);
        expect(readyMissingSqlBody.inventoryValid).toBe(false);
        expect(readyMissingSqlBody.migrationsPending).toBe(true);
        expect(readyMissingSqlBody.error).toContain("missing migration.sql");
        expect(await getAccountCount()).toBe(0);

        // Case 3b: Migration directory with 0-byte empty migration.sql and whitespace-only migration.sql -> /ready is 503, Account count remains 0
        fs.writeFileSync(path.join(brokenMigDir, "migration.sql"), "", "utf-8");
        const readyZeroByteSqlRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyZeroByteSqlRes.status).toBe(503);
        const readyZeroByteSqlBody = await readyZeroByteSqlRes.json();
        expect(readyZeroByteSqlBody.inventoryValid).toBe(false);
        expect(readyZeroByteSqlBody.initialized).toBe(false);
        expect(readyZeroByteSqlBody.error).toContain("empty or whitespace-only");

        fs.writeFileSync(path.join(brokenMigDir, "migration.sql"), "   \n\t  ", "utf-8");
        const readyWhitespaceRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyWhitespaceRes.status).toBe(503);
        const readyWhitespaceBody = await readyWhitespaceRes.json();
        expect(readyWhitespaceBody.status).toBe("unhealthy");
        expect(readyWhitespaceBody.initialized).toBe(false);
        expect(readyWhitespaceBody.inventoryValid).toBe(false);
        expect(readyWhitespaceBody.migrationsPending).toBe(true);
        expect(readyWhitespaceBody.error).toContain("empty or whitespace-only");
        expect(await getAccountCount()).toBe(0);

        // Case 3c: Migration inventory with modified/corrupted migration.sql checksum mismatch against _prisma_migrations -> /ready is 503, Account count remains 0
        fs.rmSync(runnerMigrationsDir, { recursive: true, force: true });
        fs.mkdirSync(runnerMigrationsDir, { recursive: true });
        for (const migName of migrationDirs) {
          const dstDir = path.join(runnerMigrationsDir, migName);
          fs.mkdirSync(dstDir, { recursive: true });
          fs.copyFileSync(
            path.join(process.cwd(), "prisma", "migrations", migName, "migration.sql"),
            path.join(dstDir, "migration.sql")
          );
        }
        // Corrupt Migration 1 SQL on disk in the isolated runner copy without touching the repository file
        fs.writeFileSync(
          path.join(runnerMigrationsDir, "20260811000000_init_postgres", "migration.sql"),
          "-- tampered migration file\nSELECT 1;\n",
          "utf-8"
        );
        const readyChecksumMismatchRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyChecksumMismatchRes.status).toBe(503);
        const readyChecksumMismatchBody = await readyChecksumMismatchRes.json();
        expect(readyChecksumMismatchBody.status).toBe("unhealthy");
        expect(readyChecksumMismatchBody.initialized).toBe(false);
        expect(readyChecksumMismatchBody.inventoryValid).toBe(false);
        expect(readyChecksumMismatchBody.migrationsPending).toBe(true);
        expect(readyChecksumMismatchBody.error).toContain("checksum mismatch against _prisma_migrations");
        expect(readyChecksumMismatchBody.pendingMigrations).toContain("20260811000000_init_postgres");
        expect(await getAccountCount()).toBe(0);

        // Case 3d: Changing an allowlisted historical migration's on-disk SQL STILL causes /ready to return 503
        // Restore valid Migration 1 SQL, set DB recorded M7 checksum to authentic historical Revision 8 (f1967b1f...),
        // and modify M7's on-disk SQL in the isolated runner copy -> must return 503 checksum mismatch!
        fs.copyFileSync(
          path.join(process.cwd(), "prisma", "migrations", "20260811000000_init_postgres", "migration.sql"),
          path.join(runnerMigrationsDir, "20260811000000_init_postgres", "migration.sql")
        );
        const m7CurrentHash = crypto
          .createHash("sha256")
          .update(fs.readFileSync(path.join(process.cwd(), "prisma", "migrations", m7Name, "migration.sql")))
          .digest("hex");
        const m7HistoricalRevision8Hash = "f1967b1f35c794b527521e5e1d25bffb141b9a2ec1b115aa5a2f157abbc80637";
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "checksum" = $1 WHERE "migration_name" = $2;`,
          [m7HistoricalRevision8Hash, m7Name]
        );
        fs.writeFileSync(
          path.join(runnerMigrationsDir, m7Name, "migration.sql"),
          "-- tampered allowlisted migration M7 SQL\nSELECT 1;\n",
          "utf-8"
        );
        const readyTamperedAllowlistedRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyTamperedAllowlistedRes.status).toBe(503);
        const readyTamperedAllowlistedBody = await readyTamperedAllowlistedRes.json();
        expect(readyTamperedAllowlistedBody.status).toBe("unhealthy");
        expect(readyTamperedAllowlistedBody.initialized).toBe(false);
        expect(readyTamperedAllowlistedBody.inventoryValid).toBe(false);
        expect(readyTamperedAllowlistedBody.migrationsPending).toBe(true);
        expect(readyTamperedAllowlistedBody.error).toContain("checksum mismatch against _prisma_migrations");
        expect(readyTamperedAllowlistedBody.pendingMigrations).toContain(m7Name);
        expect(await getAccountCount()).toBe(0);

        // Case 3e: Simulated test-only M9 checksum (a4000000...) is NOT allowlisted in production server.ts -> returns 503 checksum mismatch
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "checksum" = $1 WHERE "migration_name" = $2;`,
          [m7CurrentHash, m7Name]
        );

        // Case 4: Valid prisma/migrations inventory, but DB is at Migration 8 (M9 and M10 pending) -> /ready is 503, lists M9 & M10, Account count remains 0
        fs.rmSync(runnerMigrationsDir, { recursive: true, force: true });
        fs.symlinkSync(path.join(process.cwd(), "prisma", "migrations"), runnerMigrationsDir, "dir");

        const readyAtM8Res = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyAtM8Res.status).toBe(503);
        const readyAtM8Body = await readyAtM8Res.json();
        expect(readyAtM8Body.status).toBe("unhealthy");
        expect(readyAtM8Body.dbConnected).toBe(true);
        expect(readyAtM8Body.initialized).toBe(false);
        expect(readyAtM8Body.inventoryValid).toBe(true);
        expect(readyAtM8Body.migrationsPending).toBe(true);
        expect(readyAtM8Body.pendingMigrations).toEqual([m9Name, m10Name, m11Name, m12Name, m13Name, m14Name, m15Name, m16Name, m17Name, m18Name, m19Name, m20Name, m21Name, m22Name, m23Name, ...migrationDirs.slice(23)]);
        expect(await getAccountCount()).toBe(0);

        // Case 5: Incomplete migration row in _prisma_migrations (finished_at IS NULL) -> /ready is 503, Account count remains 0
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ('incomplete-m9', 'deadbeef', NULL, $1, 'failed mid-flight', NULL, NOW(), 0);`,
          [m9Name]
        );
        const readyIncompleteRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyIncompleteRes.status).toBe(503);
        const readyIncompleteBody = await readyIncompleteRes.json();
        expect(readyIncompleteBody.status).toBe("unhealthy");
        expect(readyIncompleteBody.initialized).toBe(false);
        expect(readyIncompleteBody.migrationsPending).toBe(true);
        expect(readyIncompleteBody.pendingMigrations).toContain(m9Name);
        expect(await getAccountCount()).toBe(0);

        // Clean up incomplete row and apply M9, M10, and M11 properly
        await pgServer.pg.query(`DELETE FROM "_prisma_migrations" WHERE "id" = 'incomplete-m9';`);
        for (const migName of [m9Name, m10Name, m11Name]) {
          const migPath = path.join(migrationsDir, migName, "migration.sql");
          const migSql = fs.readFileSync(migPath, "utf-8");
          const migHash = crypto.createHash("sha256").update(fs.readFileSync(migPath)).digest("hex");
          await pgServer.pg.exec(migSql);
          await pgServer.pg.query(
            `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
             VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
            [crypto.randomUUID(), migHash, migName]
          );
        }

        // Case 5b: Verify historical M7 compatibility tuple requires BOTH approved on-disk M7 checksum AND prerequisite forward migrations (M8, M9, M10)
        // First, set M7 to historical Revision 8 checksum while removing M8 from _prisma_migrations -> must return 503 with M8 pending!
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "checksum" = $1 WHERE "migration_name" = $2;`,
          [m7HistoricalRevision8Hash, m7Name]
        );
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "finished_at" = NULL WHERE "migration_name" = $1;`,
          [m8Name]
        );
        const readyMissingPrereqM8Res = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyMissingPrereqM8Res.status).toBe(503);
        const readyMissingPrereqM8Body = await readyMissingPrereqM8Res.json();
        expect(readyMissingPrereqM8Body.migrationsPending).toBe(true);
        expect(readyMissingPrereqM8Body.pendingMigrations).toContain(m8Name);
        expect(await getAccountCount()).toBe(0);

        // Restore M8 finished_at -> now historical M7 (f1967b1f...) + approved on-disk M7 (b12a8178...) + applied M8, M9, M10 satisfies compatibility!
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "finished_at" = NOW() WHERE "migration_name" = $1;`,
          [m8Name]
        );

        // Also verify that if M9 has the simulated test-only checksum a4000000..., /ready rejects it with 503 checksum mismatch
        const m9RealHash = crypto
          .createHash("sha256")
          .update(fs.readFileSync(path.join(migrationsDir, m9Name, "migration.sql")))
          .digest("hex");
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "checksum" = 'a400000000000000000000000000000000000000000000000000000000000004' WHERE "migration_name" = $1;`,
          [m9Name]
        );
        const readySimulatedM9Res = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readySimulatedM9Res.status).toBe(503);
        const readySimulatedM9Body = await readySimulatedM9Res.json();
        expect(readySimulatedM9Body.inventoryValid).toBe(false);
        expect(readySimulatedM9Body.error).toContain("checksum mismatch against _prisma_migrations");
        expect(readySimulatedM9Body.pendingMigrations).toContain(m9Name);
        expect(await getAccountCount()).toBe(0);

        // Restore M9 real hash and apply M12 so full inventory (M1..M12) is applied
        await pgServer.pg.query(
          `UPDATE "_prisma_migrations" SET "checksum" = $1 WHERE "migration_name" = $2;`,
          [m9RealHash, m9Name]
        );
        const m12Path = path.join(migrationsDir, m12Name, "migration.sql");
        const m12Sql = fs.readFileSync(m12Path, "utf-8");
        const m12Hash = crypto.createHash("sha256").update(fs.readFileSync(m12Path)).digest("hex");
        await pgServer.pg.exec(m12Sql);
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
          ["m12-rec-" + Date.now(), m12Hash, m12Name]
        );
        const m13Path = path.join(migrationsDir, m13Name, "migration.sql");
        const m13Sql = fs.readFileSync(m13Path, "utf-8");
        const m13Hash = crypto.createHash("sha256").update(fs.readFileSync(m13Path)).digest("hex");
        await pgServer.pg.exec(m13Sql);
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
          ["m13-rec-" + Date.now(), m13Hash, m13Name]
        );
        const m14Path = path.join(migrationsDir, m14Name, "migration.sql");
        const m14Sql = fs.readFileSync(m14Path, "utf-8");
        const m14Hash = crypto.createHash("sha256").update(fs.readFileSync(m14Path)).digest("hex");
        await pgServer.pg.exec(m14Sql);
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
          ["m14-rec-" + Date.now(), m14Hash, m14Name]
        );
        const m15Path = path.join(migrationsDir, m15Name, "migration.sql");
        const m15Sql = fs.readFileSync(m15Path, "utf-8");
        const m15Hash = crypto.createHash("sha256").update(fs.readFileSync(m15Path)).digest("hex");
        await pgServer.pg.exec(m15Sql);
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
          ["m15-rec-" + Date.now(), m15Hash, m15Name]
        );
        const m16Path = path.join(migrationsDir, m16Name, "migration.sql");
        const m16Sql = fs.readFileSync(m16Path, "utf-8");
        const m16Hash = crypto.createHash("sha256").update(fs.readFileSync(m16Path)).digest("hex");
        await pgServer.pg.exec(m16Sql);
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
          ["m16-rec-" + Date.now(), m16Hash, m16Name]
        );
        const m17Path = path.join(migrationsDir, m17Name, "migration.sql");
        const m17Sql = fs.readFileSync(m17Path, "utf-8");
        const m17Hash = crypto.createHash("sha256").update(fs.readFileSync(m17Path)).digest("hex");
        await pgServer.pg.exec(m17Sql);
        await pgServer.pg.query(
          `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
           VALUES ($1, $2, NOW(), $3, NULL, NULL, NOW(), 1);`,
          ["m17-rec-" + Date.now(), m17Hash, m17Name]
        );

        const m18Sql = fs.readFileSync(path.join(migrationsDir, m18Name, "migration.sql"), "utf8");
        await pgServer.pg.exec(m18Sql);
        await pgServer.pg.query(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ($1,$2,NOW(),$3,NOW(),1)`, ["m18-rec-" + Date.now(), crypto.createHash("sha256").update(m18Sql).digest("hex"), m18Name]);

        const m19Sql = fs.readFileSync(path.join(migrationsDir, m19Name, "migration.sql"), "utf8");
        await pgServer.pg.exec(m19Sql);
        await pgServer.pg.query(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ($1,$2,NOW(),$3,NOW(),1)`, ["m19-rec-" + Date.now(), crypto.createHash("sha256").update(m19Sql).digest("hex"), m19Name]);

        const m20Sql = fs.readFileSync(path.join(migrationsDir, m20Name, "migration.sql"), "utf8");
        await pgServer.pg.exec(m20Sql);
        await pgServer.pg.query(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ($1,$2,NOW(),$3,NOW(),1)`, ["m20-rec-" + Date.now(), crypto.createHash("sha256").update(m20Sql).digest("hex"), m20Name]);

        for (const migrationName of [m21Name, m22Name, m23Name, ...migrationDirs.slice(23)]) {
          const sql = fs.readFileSync(path.join(migrationsDir, migrationName, "migration.sql"), "utf8");
          await pgServer.pg.exec(sql);
          await pgServer.pg.query(`INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES ($1,$2,NOW(),$3,NOW(),1)`, [crypto.randomUUID(), crypto.createHash("sha256").update(sql).digest("hex"), migrationName]);
        }

        // Case 6: Recovery to 200 OK after M9–M22 are applied -> initializes accounting services (Account count > 0)
        const readyRecoveredRes = await fetch(`http://127.0.0.1:${port}/ready`);
        expect(readyRecoveredRes.status).toBe(200);
        const readyRecoveredBody = await readyRecoveredRes.json();
        expect(readyRecoveredBody.status).toBe("ready");
        expect(readyRecoveredBody.dbConnected).toBe(true);
        expect(readyRecoveredBody.initialized).toBe(true);
        expect(readyRecoveredBody.inventoryValid).toBe(true);
        expect(readyRecoveredBody.migrationsPending).toBe(false);
        expect(await getAccountCount()).toBeGreaterThan(0);

        // Verify authenticated database-backed endpoint succeeds after recovery
        await pgServer.pg.query(
          `INSERT INTO "User" ("id", "email", "name", "role", "passwordHash", "isActive")
           VALUES ('m8-recovery-admin', 'admin@amoagc.com', 'Admin', 'Admin', 'hash-smoke', true)
           ON CONFLICT ("id") DO NOTHING;`
        );
        const adminToken = jwt.sign(
          { amr:["pwd","otp"], id: "m8-recovery-admin", email: "admin@amoagc.com", name: "Admin", role: "Admin" },
          prodJwtSecret,
          { expiresIn: "10m" }
        );
        const clientsRes = await fetch(`http://127.0.0.1:${port}/api/clients`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        expect(clientsRes.status).toBe(200);
      } catch (err: any) {
        throw new Error(
          `[Test 12 Fail-Closed Runner Failure] ${err?.message || String(err)}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}\nPG Protocol Errors: ${pgServer.protocolErrors.join(" | ")}`
        );
      } finally {
        if (child.exitCode === null && !child.killed) {
          child.kill("SIGTERM");
          await new Promise<void>((r) => {
            child.once("exit", () => r());
            setTimeout(() => {
              if (child.exitCode === null) child.kill("SIGKILL");
              r();
            }, 2000).unref();
          });
        }
      }

      // Case 7: Database unavailable -> /health stays 200 alive, /ready returns 503 with dbConnected: false and initialized: false
      const closedDbPort = await getFreePort();
      const unavailPort = await getFreePort();
      const unavailChild = spawn("node", ["dist/server.cjs", "--port", String(unavailPort), "--host", "127.0.0.1"], {
        cwd: runnerDir,
        env: {
          ...process.env,
          NODE_ENV: "production",
          PORT: String(unavailPort),
          DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${closedDbPort}/gcm_erp_unavailable?schema=public&connect_timeout=1`,
          JWT_SECRET: prodJwtSecret,
          CRON_SECRET: prodCronSecret,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      let uStdout = "";
      let uStderr = "";
      unavailChild.stdout.on("data", (d) => {
        uStdout += d.toString();
      });
      unavailChild.stderr.on("data", (d) => {
        uStderr += d.toString();
      });

      try {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error(`[Test 12 DB Unavailable] Timed out waiting for startup. stdout=${uStdout} stderr=${uStderr}`));
          }, 20000);
          const interval = setInterval(() => {
            if (uStdout.includes("Server running on http://")) {
              clearTimeout(timeout);
              clearInterval(interval);
              resolve();
            } else if (unavailChild.exitCode !== null) {
              clearTimeout(timeout);
              clearInterval(interval);
              reject(new Error(`[Test 12 DB Unavailable] Exited prematurely (${unavailChild.exitCode}). stdout=${uStdout} stderr=${uStderr}`));
            }
          }, 100);
        });

        const uHealthRes = await fetch(`http://127.0.0.1:${unavailPort}/health`);
        expect(uHealthRes.status).toBe(200);
        expect((await uHealthRes.json()).status).toBe("alive");

        const uReadyRes = await fetch(`http://127.0.0.1:${unavailPort}/ready`);
        expect(uReadyRes.status).toBe(503);
        const uReadyBody = await uReadyRes.json();
        expect(uReadyBody.status).toBe("unhealthy");
        expect(uReadyBody.dbConnected).toBe(false);
        expect(uReadyBody.initialized).toBe(false);
      } finally {
        if (unavailChild.exitCode === null && !unavailChild.killed) {
          unavailChild.kill("SIGTERM");
          await new Promise<void>((r) => {
            unavailChild.once("exit", () => r());
            setTimeout(() => {
              if (unavailChild.exitCode === null) unavailChild.kill("SIGKILL");
              r();
            }, 2000).unref();
          });
        }
      }
    } finally {
      fs.rmSync(runnerDir, { recursive: true, force: true });
      await pgServer.close();
    }
  }, 120000);

  it("Test 13 — PGlite TCP server cleanly reassembles fragmented and coalesced PostgreSQL v3 wire messages", async () => {
    const net = await import("net");
    const { extractCompletePgMessages, createDisposablePostgresServer } = await import("./lib/pglite-tcp-server");

    const buildSslRequest = () => {
      const b = Buffer.alloc(8);
      b.writeInt32BE(8, 0);
      b.writeInt32BE(80877103, 4);
      return b;
    };
    const buildStartupMessage = () => {
      const body = Buffer.from("user\0postgres\0database\0postgres\0\0", "utf8");
      const b = Buffer.alloc(8 + body.length);
      b.writeInt32BE(b.length, 0);
      b.writeInt32BE(196608, 4);
      body.copy(b, 8);
      return b;
    };
    const buildSimpleQuery = (sql: string) => {
      const sqlBuf = Buffer.from(`${sql}\0`, "utf8");
      const b = Buffer.alloc(1 + 4 + sqlBuf.length);
      b[0] = 0x51; // 'Q'
      b.writeInt32BE(4 + sqlBuf.length, 1);
      sqlBuf.copy(b, 5);
      return b;
    };
    const buildTerminate = () => {
      const b = Buffer.alloc(5);
      b[0] = 0x58; // 'X'
      b.writeInt32BE(4, 1);
      return b;
    };

    // 1. Pure framer unit check: coalesced SSLRequest + Startup + 2 Queries + Terminate
    const fullStream = Buffer.concat([
      buildSslRequest(),
      buildStartupMessage(),
      buildSimpleQuery("SELECT 42 AS answer"),
      buildSimpleQuery("SELECT 'ok' AS tag"),
      buildTerminate(),
    ]);

    const coalesced = extractCompletePgMessages(fullStream, false);
    expect(coalesced.error).toBeUndefined();
    expect(coalesced.remainder.length).toBe(0);
    expect(coalesced.startupCompleted).toBe(true);
    expect(coalesced.messages.map((m) => m.kind)).toEqual([
      "ssl_request",
      "startup",
      "regular",
      "regular",
      "terminate",
    ]);

    // 2. Pure framer byte-by-byte fragmentation check
    let acc: Buffer = Buffer.alloc(0);
    let started = false;
    const reassembledKinds: string[] = [];
    for (let i = 0; i < fullStream.length; i += 3) {
      acc = Buffer.concat([acc, fullStream.subarray(i, Math.min(i + 3, fullStream.length))]);
      const step = extractCompletePgMessages(acc, started);
      expect(step.error).toBeUndefined();
      acc = step.remainder;
      started = step.startupCompleted;
      for (const m of step.messages) reassembledKinds.push(m.kind);
    }
    expect(acc.length).toBe(0);
    expect(reassembledKinds).toEqual(["ssl_request", "startup", "regular", "regular", "terminate"]);

    // 3. Live TCP integration test against PGlite TCP server (both fragmented & coalesced streams)
    const pgServer = await createDisposablePostgresServer();
    try {
      const runRawSession = (chunks: Buffer[]): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          const received: Buffer[] = [];
          const socket = net.createConnection({ host: "127.0.0.1", port: pgServer.port }, async () => {
            try {
              for (const chunk of chunks) {
                socket.write(chunk);
                await new Promise((r) => setTimeout(r, 4));
              }
            } catch (err) {
              reject(err);
            }
          });
          socket.on("data", (d) => received.push(Buffer.from(d)));
          socket.on("error", reject);
          socket.on("end", () => resolve(Buffer.concat(received)));
        });

      // A. Coalesced single TCP write: SSLRequest + Startup + Query + Terminate
      const coalescedRes = await runRawSession([
        Buffer.concat([
          buildSslRequest(),
          buildStartupMessage(),
          buildSimpleQuery("SELECT 'COALESCED_OK' AS status"),
          buildTerminate(),
        ]),
      ]);
      expect(coalescedRes[0]).toBe("N".charCodeAt(0));
      expect(coalescedRes.toString("utf8")).toContain("COALESCED_OK");

      // B. Fragmented 2-byte chunks across SSLRequest, Startup, Query, Terminate
      const fragmentedStream = Buffer.concat([
        buildSslRequest(),
        buildStartupMessage(),
        buildSimpleQuery("SELECT 'FRAGMENTED_OK' AS status"),
        buildTerminate(),
      ]);
      const tinyChunks: Buffer[] = [];
      for (let i = 0; i < fragmentedStream.length; i += 2) {
        tinyChunks.push(fragmentedStream.subarray(i, Math.min(i + 2, fragmentedStream.length)));
      }
      const fragmentedRes = await runRawSession(tinyChunks);
      expect(fragmentedRes[0]).toBe("N".charCodeAt(0));
      expect(fragmentedRes.toString("utf8")).toContain("FRAGMENTED_OK");

      expect(pgServer.protocolErrors).toEqual([]);
    } finally {
      await pgServer.close();
    }
  }, 60000);

  it("Test 14 — Independent immutability guard: every migration on disk older than the newest one is pinned and unchanged against hard-coded SHA-256 checksums", async () => {
    const { computeMigrationChecksum } = await import("./lib/pglite-tcp-server");

    const diskMigrationDirs = fs
      .readdirSync(migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    expect(diskMigrationDirs.length).toBeGreaterThanOrEqual(Object.keys(PINNED_HISTORICAL_MIGRATION_CHECKSUMS).length);

    // Every migration older than the newest one on disk MUST be present in the independent
    // hard-coded PINNED_HISTORICAL_MIGRATION_CHECKSUMS ledger and match its on-disk SHA-256.
    const olderThanNewest = diskMigrationDirs.slice(0, -1);
    for (const dirName of olderThanNewest) {
      const pinnedHash = PINNED_HISTORICAL_MIGRATION_CHECKSUMS[dirName];
      expect(
        pinnedHash,
        `Historical migration '${dirName}' is missing from PINNED_HISTORICAL_MIGRATION_CHECKSUMS`
      ).toBeDefined();
      const actualHash = computeMigrationChecksum(dirName);
      expect(
        actualHash,
        `Historical migration '${dirName}' was modified after being pinned (expected ${pinnedHash}, got ${actualHash})`
      ).toBe(pinnedHash);
    }

    // And every entry in the manifest must also match on-disk SHA-256 (manifest check in addition to pinned ledger)
    const manifestByName = Object.fromEntries(manifest.migrations.map((m) => [m.name, m.sha256]));
    for (const dirName of diskMigrationDirs) {
      expect(manifestByName[dirName]).toBeDefined();
      expect(computeMigrationChecksum(dirName)).toBe(manifestByName[dirName]);
    }
  });
});




