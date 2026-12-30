import ts from "typescript";
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { findUnindexedForeignKeys } from "../scripts/check-unindexed-fks";
import { resolveDatasourceUrl } from "./db";

const repoRoot = process.cwd();
const schemaPath = path.join(repoRoot, "prisma", "schema.prisma");
const m50Path = path.join(
  repoRoot,
  "prisma",
  "migrations",
  "20270102000000_data_model_indexes_restrict_checks",
  "migration.sql"
);

describe("Group 6 — Data Model, Ops & Docs Regression Suite (6a–6e)", () => {
  it("6a. Zero unindexed relation foreign keys in prisma/schema.prisma and checker catches missing indexes", () => {
    const schema = fs.readFileSync(schemaPath, "utf8");
    const result = findUnindexedForeignKeys(schema);
    // M61 dropped 4 legacy POS tables (9 relation FKs) and M62 added RfqLineSourcing (4 relation FKs); enforce floor >= 285 with 0 unindexed FKs.
    expect(result.totalRelationFks).toBeGreaterThanOrEqual(285);
    expect(result.unindexed).toEqual([]);

    // Prove the checker fails on an unindexed FK
    const syntheticUnindexed = `
      model SyntheticChild {
        id       String @id
        parentId String
        parent   Parent @relation(fields: [parentId], references: [id])
      }
    `;
    const checkFail = findUnindexedForeignKeys(syntheticUnindexed);
    expect(checkFail.unindexed).toHaveLength(1);
    expect(checkFail.unindexed[0]).toMatchObject({
      model: "SyntheticChild",
      fields: ["parentId"],
    });
  });

  it("6b. All 14 financial/audit/project models use onDelete: Restrict (zero Cascade) and M50 reads real pg_constraint names", () => {
    const schema = fs.readFileSync(schemaPath, "utf8");
    const m50Sql = fs.readFileSync(m50Path, "utf8");

    const targetModels = [
      "JournalEntryLine",
      "FinanceInvoiceLine",
      "Payslip",
      "PayrollBatchSource",
      "BankReconciliation",
      "ProjectCost",
      "SubcontractIpc",
      "SubcontractBackcharge",
      "ProjectWipRun",
      "BoqItem",
      "FinalSettlement",
      "PayrollLoanRecovery",
      "MaterialMovement",
      "ProjectAudit",
    ];

    const lines = schema.split(/\r?\n/);
    for (const modelName of targetModels) {
      const startIdx = lines.findIndex((l) => new RegExp(`^model\\s+${modelName}\\s*\\{`).test(l.trim()));
      expect(startIdx, `Model ${modelName} must exist`).toBeGreaterThanOrEqual(0);
      let endIdx = startIdx + 1;
      while (endIdx < lines.length && lines[endIdx].trim() !== "}") endIdx++;
      const block = lines.slice(startIdx, endIdx).join("\n");

      expect(block, `${modelName} must not use onDelete: Cascade`).not.toContain("onDelete: Cascade");
      expect(block, `${modelName} must use onDelete: Restrict`).toContain("onDelete: Restrict");
      expect(m50Sql, `M50 must inspect pg_constraint for ${modelName}`).toContain(`tbl.relname = '${modelName}'`);
    }

    expect(m50Sql).toContain("FROM pg_constraint c");
    expect(m50Sql).toContain("ON DELETE RESTRICT ON UPDATE CASCADE");
  });

  it("6c. M50 adds guarded CHECK constraints for all 8 status tables in docs/sql/status-vocabulary-audit.sql with RAISE NOTICE skip", () => {
    const m50Sql = fs.readFileSync(m50Path, "utf8");
    const statusTables = [
      "Project",
      "InvoiceRequest",
      "Milestone",
      "ProjectAmendment",
      "Subcontract",
      "SubcontractIpc",
      "SubcontractBackcharge",
      "ProjectRequisition",
    ];

    for (const tbl of statusTables) {
      expect(m50Sql).toContain(`'${tbl}_status_check'`);
      expect(m50Sql).toContain(`'${tbl}'`);
    }
    expect(m50Sql).toContain("RAISE NOTICE 'Skipping CHECK constraint % on %");
  });

  it("6d. auditLog.create passes actorId, server/db.ts sets Postgres pool defaults, server.ts handles crashes with <10s watchdog, CI & cloudbuild hardened", () => {
    // 1. Every production auditLog.create in server/ passes actorId
    const productionAuditFiles = [
      "server/utils.ts",
      "server/lib/admin-provisioning.ts",
      "server/routes/manpower.ts",
      "server/routes/cron.ts",
      "server/routes/auth.ts",
      "server/services/zatca-queue.ts",
      "server/services/mfa.ts",
    ];
    for (const rel of productionAuditFiles) {
      const content = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      const matches = [...content.matchAll(/auditLog\.create\s*\(/g)];
      expect(matches.length, `${rel} should have auditLog.create calls`).toBeGreaterThan(0);
      for (const m of matches) {
        const snippet = content.slice(m.index!, m.index! + 400);
        expect(snippet, `Missing actorId in ${rel}: ${snippet.slice(0, 120)}`).toContain("actorId");
      }
    }

    // 2. server/db.ts appends connection_limit and pool_timeout defaults for Postgres URLs
    const pgDefault = resolveDatasourceUrl("postgresql://user:pass@localhost:5432/erp");
    expect(pgDefault).toContain("connection_limit=");
    expect(pgDefault).toContain("pool_timeout=");

    // Preserves explicit params if already set
    const pgExplicit = resolveDatasourceUrl("postgresql://user:pass@localhost:5432/erp?connection_limit=25&pool_timeout=30");
    expect(pgExplicit).toBe("postgresql://user:pass@localhost:5432/erp?connection_limit=25&pool_timeout=30");

    // 3. server.ts registers uncaughtException + unhandledRejection and watchdog < 10000ms
    const serverTs = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf8");
    expect(serverTs).toContain('process.on("uncaughtException"');
    expect(serverTs).toContain('process.on("unhandledRejection"');
    const watchdogMatch = serverTs.match(/setTimeout\([\s\S]*?Forced shutdown deadline reached[\s\S]*?,\s*(\d+)\)\.unref\(\)/);
    expect(watchdogMatch).not.toBeNull();
    const watchdogMs = Number(watchdogMatch![1]);
    expect(watchdogMs).toBeGreaterThan(0);
    expect(watchdogMs).toBeLessThan(10000);

    // 4. CI workflow includes check-unindexed-fks and prisma migrate diff --exit-code
    const ciYaml = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "native-postgres-verification.yml"), "utf8");
    expect(ciYaml).toContain("scripts/check-unindexed-fks.ts");
    expect(ciYaml).toContain("prisma migrate diff");
    expect(ciYaml).toContain("--exit-code");

    // 5. cloudbuild.yaml runs Cloud SQL backup before migrate-db
    const cloudbuild = fs.readFileSync(path.join(repoRoot, "cloudbuild.yaml"), "utf8");
    const backupIdx = cloudbuild.indexOf("gcloud sql backups create");
    const migrateIdx = cloudbuild.indexOf("npx prisma migrate deploy");
    expect(backupIdx).toBeGreaterThan(0);
    expect(migrateIdx).toBeGreaterThan(backupIdx);
  });

  it("6e. ADR-0004 money migration plan exists and enterprise docs reflect 50 migrations and 154 models", () => {
    const adr = fs.readFileSync(path.join(repoRoot, "docs", "adr", "ADR-0004-money-decimal.md"), "utf8");
    expect(adr).toContain("Halalas");
    expect(adr).toContain("Backfill");
    expect(adr).toContain("Cutover");
    expect(adr).toContain("Rollback");

    const migGuide = fs.readFileSync(path.join(repoRoot, "MIGRATION_AND_ROLLBACK_GUIDE.md"), "utf8");
    expect(migGuide).toContain("54 immutable PostgreSQL migrations");
    expect(migGuide).toContain("154 Prisma models");

    const verification = fs.readFileSync(path.join(repoRoot, "docs", "ENTERPRISE-VERIFICATION.md"), "utf8");
    expect(verification).toContain("54 PostgreSQL migrations");
    expect(verification).toContain("154 Prisma models");

    const remediation = fs.readFileSync(path.join(repoRoot, "docs", "ERP-REVIEW-REMEDIATION.md"), "utf8");
    expect(remediation).toContain("54 PostgreSQL migrations");
    expect(remediation).toContain("154 Prisma models");
  });
});

it("classifies every numeric field on core money models and enforces role visibility", async () => {
  const { numericFields, applyNumericAccess } = await import("./services/money-field-access");
  const { ROLES, shouldMask } = await import("../src/lib/erp-engines");
  const schema = fs.readFileSync(schemaPath, "utf8");
  for (const [,name,body] of schema.matchAll(/model (\w+)\s*\{([\s\S]+?)\n\}/g)) {
    if (/^\s*\w+\s+(?:Int|Float|Decimal|BigInt)\b/m.test(body)) expect(numericFields,name).toHaveProperty(name);
  }
  for (const [name, entries] of Object.entries(numericFields)) {
    const body = schema.split("model " + name + " {")[1].split("\n}")[0];
    const fields = [...body.matchAll(/^\s*(\w+)\s+(?:Int|Float|Decimal|BigInt)\b/gm)].map(m=>m[1]);
    expect(Object.values(entries).flat().sort(),name).toEqual(fields.sort());
    for (const role of [...ROLES, "Unknown"]) {
      const row = Object.fromEntries(fields.map(f=>[f,123]));
      applyNumericAccess(row,role);
      for (const [category, keys] of Object.entries(entries)) {
        const hidden = category==="trade" ? shouldMask(role,"finance_totals") && shouldMask(role,"procurement_costs") : category !== "public" && shouldMask(role,category as "finance_totals"|"payroll_salaries");
        for (const key of keys) expect(row[key],name+"."+key+" "+role).toBe(hidden ? "Restricted" : 123);
      }
    }
  }
});

// No inline response exceptions. Validation payloads go through sendRouteError,
// which invokes the callback only for explicit 4xx statuses without Prisma codes.
function unsafeResponses(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  function visit(node: ts.Node, errors: Set<string>, inCatch = false) {
    if (ts.isCatchClause(node) && node.variableDeclaration) {
      inCatch = true;
      errors = new Set(errors).add(node.variableDeclaration.name.getText(tree));
    }
    function referencesError(value: ts.Node): boolean {
      // A choice between two literal messages cannot serialize the condition.
      if (ts.isConditionalExpression(value)) return referencesError(value.whenTrue) || referencesError(value.whenFalse);
      if (ts.isIdentifier(value)) {
        const parent = value.parent;
        if ((ts.isPropertyAssignment(parent) || ts.isPropertyAccessExpression(parent)) && parent.name === value) return false;
        return errors.has(value.text);
      }
      return !!ts.forEachChild(value, referencesError);
    }
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name) &&
        inCatch && referencesError(node.initializer)) errors.add(node.name.text);
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const response = ts.isPropertyAccessExpression(callee) && /^(json|send)$/.test(callee.name.text)
        && /^(res|response|reply)\b/.test(callee.expression.getText(tree));
      const args = response ? node.arguments :
        ts.isIdentifier(callee) && callee.text === "sendServerError" ? node.arguments.slice(3) :
        ts.isIdentifier(callee) && callee.text === "sendRouteError" ? node.arguments.slice(4,5) : [];
      if (args.some(referencesError)) {
        violations.push(file + ":" + (tree.getLineAndCharacterOfPosition(node.getStart()).line + 1));
      }
    }
    ts.forEachChild(node, child => visit(child, errors, inCatch));
  }
  visit(tree, new Set(["e","err","error"]));
  return violations;
}

it("rejects raw exceptions in responses across every route and server.ts", () => {
  const routes = path.join(repoRoot, "server/routes");
  const files = fs.readdirSync(routes, {recursive:true, encoding:"utf8"})
    .filter(name => /\.[cm]?[jt]sx?$/.test(name)).map(name => path.join(routes, name));
  expect(files.length).toBeGreaterThan(0);
  files.push(path.join(repoRoot, "server.ts"));
  expect(files.flatMap(file => unsafeResponses(file, fs.readFileSync(file,"utf8")))).toEqual([]);
});

it("detects computed statuses, nested diagnostics, templates and plain sends", () => {
  for (const expression of ["e.message","err?.message","error.message","String(e)","e.stack",
    "JSON.stringify(failure)", "`failed ${failure}`", "failure", "alias"]) {
    const code = "try {} catch (failure) { const alias = failure.message; res.status(status).json({nested:[" +
      expression + "]}); res.send(" + expression + "); }";
    expect(unsafeResponses("example.ts", code), expression).toHaveLength(2);
  }
});

it("does not leak embedded money through details and uploadMetadata", async()=>{
  const {maskEntity}=await import("./utils");
  for(const key of ["details","uploadMetadata"]) {
    const blob=JSON.stringify({nested:[{base_salary:"9915",floorPrice:7832}]});
    expect(maskEntity({[key]:blob},"Viewer")[key]).toBe("Restricted");
    expect(maskEntity({[key]:blob},"Finance Manager")[key]).toBe(blob);
  }
});
