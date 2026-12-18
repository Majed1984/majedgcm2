import {paymentIdentity} from "./services/payroll-identity";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";

let server: http.Server;
let baseUrl: string;
let prisma: any;
let adminToken: string;
let viewerToken: string;
const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;

  const { authenticateToken } = await import("./utils");
  const payrollRouter = (await import("./routes/payroll")).default;

  const app = express();
  app.use(express.json());

  app.use("/api", (req, res, next) => {
    authenticateToken(req, res, next);
  });
  app.use("/api/payroll", payrollRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address() as any;
      baseUrl = `http://127.0.0.1:${address.port}/api/payroll`;
      resolve();
    });
  });

  const hrUser = await prisma.user.upsert({
    where: { email: "hr.wps.test@gcm.sa" },
    update: { role: "HR / Payroll", isActive: true },
    create: {
      email: "hr.wps.test@gcm.sa",
      name: "HR WPS Admin",
      role: "HR / Payroll",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  const viewerUser = await prisma.user.upsert({
    where: { email: "viewer.wps.test@gcm.sa" },
    update: { role: "Viewer", isActive: true },
    create: {
      email: "viewer.wps.test@gcm.sa",
      name: "WPS Viewer",
      role: "Viewer",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  adminToken = jwt.sign(
    { id: hrUser.id, email: hrUser.email, username: "admin", role: "HR / Payroll" },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  viewerToken = jwt.sign(
    { id: viewerUser.id, email: viewerUser.email, username: "viewer", role: "Viewer" },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("Saudi Wage Protection System (WPS / MHRSD SIF) Payroll Export", () => {
  it("rejects unauthenticated requests with 401 NO_TOKEN", async () => {
    const res = await fetch(`${baseUrl}/batches/test-batch-id/export-sif`);
    expect(res.status).toBe(401);
  });

  it("rejects unauthorized roles (e.g. Viewer) with 403", async () => {
    const res = await fetch(`${baseUrl}/batches/test-batch-id/export-sif`, {
      headers: {
        Authorization: `Bearer ${viewerToken}`,
      },
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain("Access denied");
  });

  it("returns 404 for a non-existent payroll batch ID", async () => {
    const res = await fetch(`${baseUrl}/batches/non-existent-uuid-99999/export-sif`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });
    expect(res.status).toBe(404);
  });

  it("generates and downloads valid MHRSD SIF file with reconciled math totals", async () => {
    // 1. Create a test worker with Iqama, IBAN, and allowances
    const uniqueWorkerCode = `WRK-WPS-${Date.now().toString().slice(-5)}`;
    const worker = await prisma.worker.create({
      data: {
        code: uniqueWorkerCode,
        first_name: "Tariq",
        last_name: "Al-Harbi",
        full_name: "Tariq Mansour Al-Harbi",
        iqama_number: "2450123456",
        bank_name: "Al Rajhi Bank",
        iban: "SA5980000201608010167519",
        housing_allowance: 1250.00,
        transportation_allowance: 500.00,
        status: "ACTIVE",
      },
    });

    const worker2 = await prisma.worker.create({
      data: {
        code: `WRK-WPS-2-${Date.now().toString().slice(-5)}`,
        first_name: "Suresh",
        last_name: "Kumar",
        full_name: "Suresh Kumar Nair",
        iqama_number: "2390887654",
        bank_name: "Riyad Bank",
        iban: "SA6820000001234567890123",
        housing_allowance: 800.00,
        status: "ACTIVE",
      },
    });

    // 2. Create Payroll Batch with Payslips
    const batchCode = `PB-WPS-${Date.now().toString().slice(-5)}`;
    const totalBatchAmount = 14250.00; // 8500 + 5750

    const batch = await prisma.payrollBatch.create({
      data: {
        code: batchCode,
        name: "Yanbu Refinery Expansion - Monthly Payroll",
        status: "APPROVED",
        totalAmount: totalBatchAmount,
        payslips: {
          create: [
            {
              code: `SLIP-1-${Date.now().toString().slice(-4)}`,
              workerId: worker.id, paymentIdentityHash:paymentIdentity(worker),
              regularHours: 176,
              overtimeHours: 24,
              basicSalary: 6000.00,
              overtimeSalary: 1250.00,
              allowances: 1500.00,
              deductions: 250.00,
              netSalary: 8500.00, // 6000 + 1250 + 1500 - 250 = 8500
              status: "PENDING",
              paymentMethod: "WPS",
            },
            {
              code: `SLIP-2-${Date.now().toString().slice(-4)}`,
              workerId: worker2.id, paymentIdentityHash:paymentIdentity(worker2),
              regularHours: 176,
              overtimeHours: 10,
              basicSalary: 4500.00,
              overtimeSalary: 550.00,
              allowances: 800.00,
              deductions: 100.00,
              netSalary: 5750.00, // 4500 + 550 + 800 - 100 = 5750
              status: "PENDING",
              paymentMethod: "WPS",
            },
          ],
        },
      },
      include: { payslips: true },
    });

    // 3. Request WPS SIF Export
    const res = await fetch(`${baseUrl}/batches/${batch.id}/export-sif`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="GCM_WPS_BATCH_${batch.code}.sif"`
    );

    const sifText = await res.text();
    const lines = sifText.trim().split("\n");

    // 4. Validate Header Record (SCR)
    expect(lines.length).toBe(3); // 1 header + 2 employees
    const header = lines[0];
    const headerParts = header.split("|");

    expect(headerParts[0]).toBe("SCR");
    expect(headerParts[1]).toMatch(/^\d{10}$/); // Employer 10-digit CR from SystemSetting
    expect(headerParts[2]).toBe("RIBL"); // Employer Bank
    expect(headerParts[3]).toMatch(/^\d{4}-\d{2}-\d{2}$/); // Date YYYY-MM-DD
    expect(headerParts[4]).toMatch(/^\d{2}:\d{2}:\d{2}$/); // Time HH:mm:ss
    expect(headerParts[5]).toBe("14250.00"); // Reconciled Total Amount (8500 + 5750)
    expect(headerParts[6]).toBe("2"); // Employee Count
    expect(headerParts[7]).toBe("SAR"); // Currency SAR

    // 5. Validate Employee Records (SDR) — strictly reconciled without double-counting housing allowance
    const emp1 = lines[1].split("|");
    expect(emp1[0]).toBe("SDR");
    expect(emp1[1]).toBe("2450123456"); // Worker 1 Iqama
    expect(emp1[2]).toBe("Tariq Mansour Al-Harbi"); // Worker Name
    expect(emp1[4]).toBe("SA5980000201608010167519"); // IBAN
    expect(emp1[5]).toBe("6000.00"); // Basic Salary
    expect(emp1[6]).toBe("1250.00"); // Housing Allowance (subset of 1500 total allowances)
    expect(emp1[7]).toBe("1500.00"); // Other Earnings (OT 1250 + non-housing allowances 250) -> 6000+1250+1500-250 = 8500.00
    expect(emp1[8]).toBe("250.00"); // Deductions

    const emp2 = lines[2].split("|");
    expect(emp2[0]).toBe("SDR");
    expect(emp2[1]).toBe("2390887654"); // Worker 2 Iqama
    expect(emp2[2]).toBe("Suresh Kumar Nair");
    expect(emp2[5]).toBe("4500.00"); // Basic Salary
    expect(emp2[6]).toBe("800.00"); // Housing Allowance (subset of 800 total allowances)
    expect(emp2[7]).toBe("550.00"); // Other Earnings (OT 550 + non-housing allowances 0) -> 4500+800+550-100 = 5750.00
    expect(emp2[8]).toBe("100.00"); // Deductions

    // 6. Verify AuditLog entry was recorded
    const auditRecord = await prisma.auditLog.findFirst({
      where: {
        action: "EXPORT",
        entity: "PayrollBatch",
        entityId: batch.id,
      },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRecord).toBeDefined();
    expect(auditRecord.details).toContain("WPS / SIF");
  });
  it("blocks inconsistent approved payroll amounts instead of exporting a different payment", async () => {
    const suffix = Date.now().toString();
    const worker = await prisma.worker.create({ data: { code: 'WPS-INTEGRITY-' + suffix, first_name: 'Integrity', last_name: 'Review', full_name: 'Integrity|Review\nInjected', iqama_number: '2450123456', iban: 'SA5980000201608010167519', status: 'ACTIVE' } });
    const batch = await prisma.payrollBatch.create({ data: { code: 'WPS-INTEGRITY-' + suffix, name: 'Payment integrity', status: 'APPROVED', totalAmount: 100, payslips: { create: { code: 'WPS-SLIP-' + suffix, workerId: worker.id, paymentIdentityHash:paymentIdentity(worker), regularHours: 1, overtimeHours: 0, basicSalary: 100, overtimeSalary: 0, deductions: 0, netSalary: 90 } } }, include: { payslips: true } });
    const request = () => fetch(`${baseUrl}/batches/${batch.id}/export-sif`, { headers: { Authorization: `Bearer ${adminToken}` } });
    expect((await request()).status).toBe(422);
    await prisma.payslip.update({ where: { id: batch.payslips[0].id }, data: { netSalary: 100 } });
    await prisma.payrollBatch.update({ where: { id: batch.id }, data: { totalAmount: 101 } });
    expect((await request()).status).toBe(422);
    await prisma.payrollBatch.update({ where: { id: batch.id }, data: { totalAmount: 100 } });
    const valid = await request(); expect(valid.status).toBe(200);
    await prisma.worker.update({where:{id:worker.id},data:{iqama_number:"2450123457"}});
    expect((await request()).status).toBe(422);
    await prisma.worker.update({where:{id:worker.id},data:{iqama_number:worker.iqama_number}});
    const rows = (await valid.text()).trim().split('\n');
    expect(rows).toHaveLength(2); expect(rows[1].split('|')).toHaveLength(9);
    await prisma.payslip.update({ where: { id: batch.payslips[0].id }, data: { deductions: 150, netSalary: -50 } });
    await prisma.payrollBatch.update({ where: { id: batch.id }, data: { totalAmount: -50 } });
    expect((await request()).status).toBe(422);
    expect(await prisma.auditLog.count({ where: { entityId: batch.id, action: 'EXPORT' } })).toBe(1);
  });

});
