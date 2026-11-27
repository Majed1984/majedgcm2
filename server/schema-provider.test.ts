import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import fs from "fs";
import path from "path";

describe("Prisma Schema & Database Provider Verification", () => {
  it("verifies prisma/schema.prisma exists and specifies valid datasource and generator", () => {
    const schemaPath = path.join(process.cwd(), "prisma", "schema.prisma");
    expect(fs.existsSync(schemaPath)).toBe(true);

    const schemaContent = fs.readFileSync(schemaPath, "utf-8");
    expect(schemaContent).toContain('generator client');
    expect(schemaContent).toContain('datasource db');
  });

  it("verifies StageCostLineItem model exists in Prisma DMMF datamodel", () => {
    const modelNames = Prisma.dmmf.datamodel.models.map((m) => m.name);
    expect(modelNames).toContain("StageCostLineItem");
    expect(modelNames).toContain("Stage");
    expect(modelNames).toContain("Milestone");
    expect(modelNames).toContain("Project");
    expect(modelNames).toContain("Account");
    expect(modelNames).toContain("JournalEntry");
    expect(modelNames).toContain("JournalEntryLine");
  });

  it("verifies StageCostLineItem schema fields and constraints", () => {
    const model = Prisma.dmmf.datamodel.models.find((m) => m.name === "StageCostLineItem");
    expect(model).toBeDefined();

    const fieldNames = model!.fields.map((f) => f.name);
    expect(fieldNames).toContain("id");
    expect(fieldNames).toContain("stageId");
    expect(fieldNames).toContain("category");
    expect(fieldNames).toContain("isActual");
    expect(fieldNames).toContain("itemName");
    expect(fieldNames).toContain("unit");
    expect(fieldNames).toContain("quantity");
    expect(fieldNames).toContain("unitPrice");
    expect(fieldNames).toContain("createdAt");
    expect(fieldNames).toContain("updatedAt");
    expect(fieldNames).toContain("stage");

    const stageRelation = model!.fields.find((f) => f.name === "stage");
    expect(stageRelation?.type).toBe("Stage");
  });

  it("verifies Stage model includes costLineItems relation to StageCostLineItem", () => {
    const stageModel = Prisma.dmmf.datamodel.models.find((m) => m.name === "Stage");
    expect(stageModel).toBeDefined();

    const costLineItemsField = stageModel!.fields.find((f) => f.name === "costLineItems");
    expect(costLineItemsField).toBeDefined();
    expect(costLineItemsField?.type).toBe("StageCostLineItem");
    expect(costLineItemsField?.isList).toBe(true);
  });

  it("verifies migration SQL file exists for StageCostLineItem", () => {
    const migrationDir = path.join(
      process.cwd(),
      "prisma",
      "migrations",
      "20261021000000_add_stage_cost_line_item"
    );
    expect(fs.existsSync(migrationDir)).toBe(true);

    const migrationSqlPath = path.join(migrationDir, "migration.sql");
    expect(fs.existsSync(migrationSqlPath)).toBe(true);

    const sqlContent = fs.readFileSync(migrationSqlPath, "utf-8");
    expect(sqlContent).toContain('CREATE TABLE IF NOT EXISTS "StageCostLineItem"');
    expect(sqlContent).toContain('"stageId" TEXT NOT NULL');
    expect(sqlContent).toContain('"itemName" TEXT NOT NULL');
  });
});
