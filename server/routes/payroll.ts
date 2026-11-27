import { format } from "date-fns";
import express from "express";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, recalculateAccountBalances, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generatePayslipHtml } from "../lib/templates/payslipPdfTemplate";

const router = express.Router();

  const PAYROLL_PRIVILEGED_ROLES = ["Admin", "System Admin", "MD / Executive Director", "HR / Payroll", "Finance Manager"];

  router.get("/payslips/:id/pdf", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "payroll", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      if (shouldMask(role, "payroll_salaries")) {
        return res.status(403).json({ error: "Access denied: Salary details are restricted for your role." });
      }

      const payslip = await prisma.payslip.findUnique({
        where: { id: req.params.id },
        include: { worker: true, batch: true }
      });
      if (!payslip) return res.status(404).json({ error: "Payslip not found" });

      const html = generatePayslipHtml({ payslip });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_PAYSLIP_${payslip.code || payslip.id}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate payslip PDF:", e);
      return res.status(500).json({ error: "Failed to generate payslip PDF", details: e.message });
    }
  });

  router.get("/batches", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (role === "CLIENT_REP" || !hasPermission(role, "payroll", "view")) {
      return res.status(403).json({ error: "Access denied." });
    }
    const items = await prisma.payrollBatch.findMany({
      include: { payslips: { include: { worker: true } } },
      orderBy: { createdAt: "desc" }
    });
    // Server-side masking of sensitive wages/costs for restricted roles
    const isRestricted = !PAYROLL_PRIVILEGED_ROLES.includes(role);
    const processedItems = items.map(batch => {
      return {
        ...batch,
        totalAmount: isRestricted ? 0 : batch.totalAmount,
        payslips: batch.payslips.map(ps => ({
          ...ps,
          basicSalary: isRestricted ? 0 : ps.basicSalary,
          overtimeSalary: isRestricted ? 0 : ps.overtimeSalary,
          allowances: isRestricted ? 0 : ps.allowances,
          deductions: isRestricted ? 0 : ps.deductions,
          netSalary: isRestricted ? 0 : ps.netSalary,
          worker: {
            ...ps.worker,
            hourly_rate: isRestricted ? 0 : ps.worker.hourly_rate
          }
        }))
      };
    });
    res.json(processedItems);
  });


  router.post("/batches", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "create")) {
      return res.status(403).json({ error: "Access denied: unauthorized role to compile payroll batches." });
    }

    const compileLogs: string[] = [];
    const logDiag = (msg: string) => {
      const ts = new Date().toISOString();
      const line = `[${ts}] ${msg}`;
      compileLogs.push(line);
      console.log(`[PAYROLL_COMPILE] ${line}`);
    };

    const flushLogsToFile = () => {
      try {
        const logFilePath = path.join(process.cwd(), "payroll_compile.log");
        fs.appendFileSync(logFilePath, compileLogs.join("\n") + "\n---\n");
      } catch (err) {
        console.error("Failed to write compile logs to file:", err);
      }
    };

    logDiag("=== Starting Payroll Compilation Process ===");
    logDiag(`Initiated by role: ${role}`);

    try {
      const { name, timesheetIds } = req.body;
      logDiag(`Request Payload - Name: "${name || "Default"}", Selected Timesheet IDs Count: ${timesheetIds?.length || 0}`);
      logDiag(`Selected IDs: ${JSON.stringify(timesheetIds)}`);

      if (!timesheetIds || timesheetIds.length === 0) {
        logDiag("ERROR: No timesheets selected for payroll processing.");
        flushLogsToFile();
        return res.status(400).json({ error: "No timesheets selected for payroll processing." });
      }

      // Fetch approved timesheets only
      logDiag("Querying database for selected timesheets with APPROVED status...");
      const timesheets = await prisma.groupTimesheet.findMany({ 
        where: { 
          id: { in: timesheetIds },
          status: "APPROVED" // CRITICAL FIX: Only compile timesheets that are currently APPROVED!
        },
        include: { workers: { include: { worker: true } } }
      });

      logDiag(`Database Query Result: Found ${timesheets.length} APPROVED timesheets out of ${timesheetIds.length} requested.`);
      
      const missingOrNotApproved = timesheetIds.filter(id => !timesheets.some(t => t.id === id));
      if (missingOrNotApproved.length > 0) {
        logDiag(`WARNING: The following requested timesheet IDs were not found or are not in APPROVED status: ${JSON.stringify(missingOrNotApproved)}`);
      }

      if (timesheets.length === 0) {
        logDiag("ERROR: None of the selected timesheets are approved and ready for compilation.");
        flushLogsToFile();
        return res.status(400).json({ error: "No APPROVED timesheets found matching the selected IDs." });
      }

      // Aggregate timesheets by worker using approved hours
      logDiag("Aggregating timesheet lines by unique worker...");
      const memberTimesheets: Record<string, { member: any, regularHours: number, overtimeHours: number }> = {};
      
      for (const ts of timesheets) {
        logDiag(`Processing timesheet code: ${ts.code} (ID: ${ts.id}) with ${ts.workers.length} lines`);
        for (const line of ts.workers) {
          const workerId = line.worker_id;
          if (!workerId) {
            logDiag(`WARNING: Found timesheet worker line without a worker_id! Line ID: ${line.id}`);
            continue;
          }
          if (!memberTimesheets[workerId]) {
            memberTimesheets[workerId] = {
              member: line.worker,
              regularHours: 0,
              overtimeHours: 0
            };
            logDiag(`Added worker: ${line.worker ? line.worker.full_name : "Unknown"} (ID: ${workerId}) to aggregation map`);
          }
          
          const reg = line.approved_regular_hours || 0;
          const ot = line.approved_overtime_hours || 0;
          memberTimesheets[workerId].regularHours += reg;
          memberTimesheets[workerId].overtimeHours += ot;
          logDiag(`  Aggregated line for worker ${line.worker?.full_name || workerId}: RegApproved=${reg} hrs, OTApproved=${ot} hrs`);
        }
      }

      logDiag(`Total unique workers aggregated: ${Object.keys(memberTimesheets).length}`);

      const year = new Date().getFullYear();
      
      // CRITICAL FIX: Robust Batch Code Generation to avoid Unique constraint violation on code deletes/out-of-order indexes
      logDiag("Generating robust unique batch code...");
      let batchCode = "";
      let baseBatchCount = await prisma.payrollBatch.count();
      let batchAttempts = 0;
      while (batchAttempts < 100) {
        const candidateCode = `PAY-${year}-${String(baseBatchCount + 1 + batchAttempts).padStart(6, '0')}`;
        const existingBatch = await prisma.payrollBatch.findUnique({ where: { code: candidateCode } });
        if (!existingBatch) {
          batchCode = candidateCode;
          break;
        }
        logDiag(`Collision detected for batch code candidate: ${candidateCode}. Retrying...`);
        batchAttempts++;
      }
      if (!batchCode) {
        batchCode = `PAY-${year}-${Date.now()}`;
        logDiag(`FALLBACK: Generated unique batch code: ${batchCode}`);
      } else {
        logDiag(`Successfully generated unique batch code: ${batchCode}`);
      }

      // Calculate totals and compile individual worker payslip data list
      logDiag("Calculating basic, overtime, and net salaries for each worker...");
      let totalAmount = 0;
      const payslipDataList: any[] = [];

      for (const [workerId, data] of Object.entries(memberTimesheets)) {
        const workerName = data.member?.full_name || "Unknown Worker";
        const rate = parseFloat(data.member?.hourly_rate?.toString() || "0");
        const overtimeRate = parseFloat(data.member?.overtime_rate?.toString() || "0") || (rate * 1.5);
        
        const basic = Math.round(data.regularHours * rate * 100) / 100;
        const ot = Math.round(data.overtimeHours * overtimeRate * 100) / 100;
        const net = Math.round((basic + ot) * 100) / 100;
        
        totalAmount += net;
        
        logDiag(`- Worker "${workerName}" (ID: ${workerId}):`);
        logDiag(`  Regular hours: ${data.regularHours} * Rate: ${rate} = Basic Salary: $${basic}`);
        logDiag(`  Overtime hours: ${data.overtimeHours} * Overtime Rate: ${overtimeRate} = Overtime Salary: $${ot}`);
        logDiag(`  Net salary: $${net}`);

        payslipDataList.push({
          workerId,
          regularHours: data.regularHours,
          overtimeHours: data.overtimeHours,
          basicSalary: basic,
          overtimeSalary: ot,
          netSalary: net,
          workerName
        });
      }
      
      totalAmount = Math.round(totalAmount * 100) / 100;
      logDiag(`Calculated grand total for payroll batch: $${totalAmount}`);

      logDiag("Starting database transaction to create Batch and Payslips, and update timesheet states...");
      const result = await prisma.$transaction(async (tx) => {
        logDiag(`Tx: Creating PayrollBatch ${batchCode}...`);
        const batch = await tx.payrollBatch.create({
          data: {
            code: batchCode,
            name: name || `Payroll Batch - ${format(new Date(), "MMM yyyy")}`,
            status: "DRAFT",
            totalAmount
          }
        });
        logDiag(`Tx: PayrollBatch created with database ID: ${batch.id}`);

        logDiag("Tx: Starting generation and creation of worker payslips...");
        // CRITICAL FIX: Robust unique payslip code generation inside transaction
        let basePayslipCount = await tx.payslip.count();
        let payslipAttempts = 0;

        for (const ps of payslipDataList) {
          let payslipCode = "";
          while (payslipAttempts < 100) {
            const candidateCode = `SLP-${year}-${String(basePayslipCount + 1 + payslipAttempts).padStart(6, '0')}`;
            const existingPayslip = await tx.payslip.findUnique({ where: { code: candidateCode } });
            if (!existingPayslip) {
              payslipCode = candidateCode;
              break;
            }
            logDiag(`Tx Collision: Payslip code ${candidateCode} already exists. Incrementing counter...`);
            payslipAttempts++;
          }
          if (!payslipCode) {
            payslipCode = `SLP-${year}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
            logDiag(`Tx: Using fallback payslip code: ${payslipCode}`);
          }
          
          logDiag(`Tx: Creating Payslip ${payslipCode} for worker: ${ps.workerName}...`);
          await tx.payslip.create({
            data: {
              code: payslipCode,
              batchId: batch.id,
              workerId: ps.workerId,
              regularHours: ps.regularHours,
              overtimeHours: ps.overtimeHours,
              basicSalary: ps.basicSalary,
              overtimeSalary: ps.overtimeSalary,
              allowances: 0,
              deductions: 0,
              netSalary: ps.netSalary,
              status: "PENDING"
            }
          });
          
          basePayslipCount += 1 + payslipAttempts;
          payslipAttempts = 0; // reset attempts for next iteration
        }

        // Update timesheets status to PROCESSED so they are closed
        logDiag(`Tx: Closing and marking ${timesheets.length} timesheets as PROCESSED...`);
        const processedTimesheetIds = timesheets.map(t => t.id);
        await tx.groupTimesheet.updateMany({
          where: { id: { in: processedTimesheetIds } },
          data: { status: "PROCESSED" }
        });

        // Update corresponding PayrollReadyRecords to PROCESSED
        logDiag("Tx: Closing corresponding PayrollReadyRecord items...");
        await tx.payrollReadyRecord.updateMany({
          where: { group_timesheet_id: { in: processedTimesheetIds } },
          data: { status: "PROCESSED", processing_status: "PROCESSED" }
        });

        logDiag("Tx: Transaction steps completed successfully.");
        return batch;
      });

      await logAudit(
        "CREATE",
        "PayrollBatch",
        result.id,
        `Compiled payroll batch ${result.code} for ${payslipDataList.length} crew members, amount: $${totalAmount}`,
        role
      );

      logDiag(`=== Success: Payroll compilation completed successfully. Batch Code: ${result.code} ===`);
      flushLogsToFile();
      res.json(result);
    } catch (e: any) {
      logDiag(`=== ERROR: Payroll compilation failed. Error Details: ${e?.message || String(e)} ===`);
      if (e?.stack) {
        logDiag(`Error Stack Trace: ${e.stack}`);
      }
      flushLogsToFile();
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: `Failed to compile payroll batch. Details: ${e?.message || String(e)}` });
    }
  });


  router.put("/batches/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    const { status } = req.body;
    const requiresApproval = status === "APPROVED" || status === "PAID";
    if (requiresApproval ? !hasPermission(role, "payroll", "approve") : !hasPermission(role, "payroll", "edit")) {
      return res.status(403).json({ error: "Access denied: Approving or disbursing payroll batches requires Finance/Executive approval authority." });
    }
    try {
      const batch = await prisma.payrollBatch.findUnique({
        where: { id: req.params.id },
        include: { payslips: true }
      });
      if (!batch) return res.status(404).json({ error: "Payroll batch not found." });

      if (status && !checkTransition("PayrollBatch", batch.status, status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }

      const wasAlreadyPaid = batch.status === "PAID";

      const updatedBatch = await prisma.payrollBatch.update({
        where: { id: req.params.id },
        data: { status }
      });

      if (status === "APPROVED" || status === "PAID") {
        await prisma.payslip.updateMany({
          where: { batchId: batch.id },
          data: { 
            status: status === "PAID" ? "PAID" : "PENDING", 
            paymentMethod: req.body.paymentMethod || "WPS" 
          }
        });
      }

      // Automated SOCPA / IFRS General Ledger Double-Entry Posting for Paid Payroll Batch (idempotent):
      // Debit 5010 Direct Operating & Labor Costs (or 2020 Accrued Salaries)
      // Credit 1010 Cash and Bank Balances
      if (status === "PAID" && !wasAlreadyPaid && batch.totalAmount > 0) {
        try {
          const existingGl = await prisma.journalEntry.findFirst({
            where: { referenceType: "PAYROLL_BATCH", referenceId: batch.id }
          });
          if (!existingGl) {
            let expenseAccount = await prisma.account.findUnique({ where: { code: "5010" } });
            if (!expenseAccount) {
              expenseAccount = await prisma.account.findUnique({ where: { code: "2020" } });
            }
            if (!expenseAccount) {
              expenseAccount = await prisma.account.findFirst({ where: { type: "EXPENSE" } });
            }

            let cashAccount = await prisma.account.findUnique({ where: { code: "1010" } });
            if (!cashAccount) {
              cashAccount = await prisma.account.findFirst({ where: { type: "ASSET" } });
            }

            if (expenseAccount && cashAccount) {
              const jvCode = await generateCode("JournalEntry", "finance");
              const postAmount = Number(batch.totalAmount.toFixed(2));
              await prisma.journalEntry.create({
                data: {
                  code: jvCode,
                  entryDate: new Date(),
                  description: `Automated payroll disbursement for Batch ${batch.code} (${batch.name})`,
                  referenceType: "PAYROLL_BATCH",
                  referenceId: batch.id,
                  status: "POSTED",
                  totalDebit: postAmount,
                  totalCredit: postAmount,
                  lines: {
                    create: [
                      {
                        accountId: expenseAccount.id,
                        debit: postAmount,
                        credit: 0,
                        description: `Debit Labor Operating Expense for Payroll Batch ${batch.code}`
                      },
                      {
                        accountId: cashAccount.id,
                        debit: 0,
                        credit: postAmount,
                        description: `Credit Cash and Bank Balances for Payroll Batch ${batch.code}`
                      }
                    ]
                  }
                }
              });
              await recalculateAccountBalances(prisma);
            }
          }
        } catch (glErr) {
          console.warn(`[GL WARNING] General ledger posting failed for payroll batch ${batch.code}:`, glErr);
        }
      }

      await logAudit(
        "UPDATE",
        "PayrollBatch",
        batch.id,
        `Updated payroll batch ${batch.code} status to ${status}`,
        role
      );

      res.json(updatedBatch);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update payroll batch." });
    }
  });

  // --- Saudi Wage Protection System (WPS / MHRSD SIF) Payroll Export ---

  router.get("/batches/:id/export-sif", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) {
        return res.status(403).json({ error: "Access denied: Role cannot export official WPS files." });
      }

      const batch = await prisma.payrollBatch.findUnique({
        where: { id: req.params.id },
        include: {
          payslips: {
            include: { worker: true }
          }
        }
      });

      if (!batch) {
        return res.status(404).json({ error: "Payroll batch not found." });
      }

      if (!["APPROVED", "PAID"].includes(batch.status)) {
        return res.status(400).json({
          error: `Only APPROVED or PAID payroll batches can be exported to WPS SIF (current status: ${batch.status}).`,
          code: "DRAFT_BATCH_EXPORT_BLOCKED"
        });
      }

      const now = new Date();
      const fileDate = format(now, "yyyy-MM-dd");
      const fileTime = format(now, "HH:mm:ss");

      const employerCr = "2050012345";
      const bankCode = "RIBL";
      const totalSalaries = Number(batch.totalAmount || 0).toFixed(2);
      const employeeCount = batch.payslips.length;

      // Header Record (SCR): Employer CR, Bank, Creation Date, Creation Time, Total Net Amount, Employee Count, Currency
      const headerRecord = `SCR|${employerCr}|${bankCode}|${fileDate}|${fileTime}|${totalSalaries}|${employeeCount}|SAR`;

      // Helper to detect Saudi bank routing codes from IBAN
      const detectBankCode = (iban?: string | null): string => {
        if (!iban) return "RIBL";
        const cleanIban = iban.toUpperCase().replace(/\s+/g, "");
        if (cleanIban.length >= 6) {
          const bankId = cleanIban.substring(4, 6);
          switch (bankId) {
            case "80": return "ALBI"; // Al Bilad
            case "10": return "NCBK"; // SNB / NCB
            case "55": return "RJHI"; // Al Rajhi
            case "20": return "RIBL"; // Riyad Bank
            case "05": return "ALIN"; // Alinma
            case "45": return "SABB"; // SAB
            case "65": return "BSFR"; // Banque Saudi Fransi
            case "15": return "BJAZ"; // Bank AlJazira
            case "30": return "ARNB"; // Arab National Bank
          }
        }
        return "RIBL";
      };

      // Employee Records (SDR): Iqama/ID, Name, Bank Code, IBAN, Basic Salary, Housing, Other Earnings, Deductions
      const employeeRecords = batch.payslips.map(ps => {
        const worker = ps.worker;
        const iqamaNumber = worker?.iqama_number || worker?.passport_number || "2000000001";
        const empName = worker?.full_name || `${worker?.first_name || "Employee"} ${worker?.last_name || ""}`.trim();
        const empBankCode = detectBankCode(worker?.iban);
        const iban = (worker?.iban && worker.iban.trim().length > 10) ? worker.iban.trim() : "SA0380000000608010167519";
        
        const basicSalary = Number(ps.basicSalary || 0).toFixed(2);
        const housingAllowance = Number(worker?.housing_allowance || 0).toFixed(2);
        const otherEarnings = Number((Number(ps.overtimeSalary || 0) + Number(ps.allowances || 0))).toFixed(2);
        const deductions = Number(ps.deductions || 0).toFixed(2);

        return `SDR|${iqamaNumber}|${empName}|${empBankCode}|${iban}|${basicSalary}|${housingAllowance}|${otherEarnings}|${deductions}`;
      });

      const sifContent = [headerRecord, ...employeeRecords].join("\n");

      await logAudit(
        "EXPORT",
        "PayrollBatch",
        batch.id,
        `Exported official MHRSD Wage Protection System (WPS / SIF) file for batch ${batch.code} (${employeeCount} workers, SR ${Number(totalSalaries).toLocaleString()})`,
        role
      );

      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_WPS_BATCH_${batch.code}.sif"`);
      return res.send(sifContent);
    } catch (e: any) {
      console.error("WPS SIF export failed:", e);
      res.status(500).json({ error: "Failed to generate WPS SIF export file", message: e.message });
    }
  });

export default router;
