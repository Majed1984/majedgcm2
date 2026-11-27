import { format } from "date-fns";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();


  router.get("/dashboard", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const requirements = await prisma.manpowerRequirement.groupBy({
        by: ['status'],
        _count: { _all: true }
      });
      const reqStatusCount = (status) => requirements.find(r => r.status === status)?._count?._all || 0;

      const linesAggr = await prisma.manpowerRequirementLine.aggregate({
        _sum: {
          required_quantity: true,
          assigned_quantity: true,
          mobilized_quantity: true,
          active_quantity: true,
          remaining_quantity: true
        }
      });

      const timesheets = await prisma.groupTimesheet.groupBy({
        by: ['status'],
        _count: { _all: true }
      });
      const tsStatusCount = (status) => timesheets.find(t => t.status === status)?._count?._all || 0;

      const payrollReadyCount = await prisma.payrollReadyRecord.count({ where: { status: "PENDING" } });
      const invoiceReadyAggr = await prisma.invoiceReadyRecord.aggregate({
        where: { status: "PENDING" },
        _sum: { billing_amount: true }
      });

      const mobilizationIssues = await prisma.mobilizationRecord.count({ where: { status: "BLOCKED" } });

      res.json({
        stats: {
          openRequirements: reqStatusCount("DRAFT") + reqStatusCount("PENDING_APPROVAL"),
          pendingApproval: reqStatusCount("PENDING_APPROVAL"),
          approvedRequirements: reqStatusCount("APPROVED"),
          inStaffing: reqStatusCount("RESOURCE_MATCHING"),
          mobilizing: reqStatusCount("MOBILIZING"),
          activeRequirements: reqStatusCount("ACTIVE"),
          closing: reqStatusCount("CLOSING"),
          completed: reqStatusCount("COMPLETED"),

          totalRequired: linesAggr._sum.required_quantity || 0,
          totalAssigned: linesAggr._sum.assigned_quantity || 0,
          totalMobilized: linesAggr._sum.mobilized_quantity || 0,
          totalActive: linesAggr._sum.active_quantity || 0,
          remainingVacancies: linesAggr._sum.remaining_quantity || 0,

          timesheetsPending: tsStatusCount("PENDING_VERIFICATION") + tsStatusCount("UNDER_REVIEW") + tsStatusCount("SUBMITTED"),
          timesheetsApproved: tsStatusCount("APPROVED"),
          payrollReadyCount,
          invoiceReadyValue: shouldMask(role, "finance_totals") ? "Restricted" : (invoiceReadyAggr._sum.billing_amount || 0),
          
          mobilizationIssues,
          documentAlerts: 0 // Placeholder
        },
        recentRequirements: await prisma.manpowerRequirement.findMany({
          take: 5,
          orderBy: { created_at: 'desc' },
          include: { client: true, project: true }
        }),
        recentAssignments: await prisma.workerAssignment.findMany({
          take: 5,
          orderBy: { createdAt: 'desc' },
          include: { worker: true, deployment_group: true }
        })
      });
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to load dashboard statistics" });
    }
  });

  router.get("/dashboard/action-items", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    try {
      const now = new Date();
      const in30Days = new Date();
      in30Days.setDate(in30Days.getDate() + 30);

      // a. Requirements needing workers: ManpowerRequirementLine where fulfilment_percentage < 100
      const unfulfilledLines = await prisma.manpowerRequirementLine.findMany({
        where: {
          OR: [
            { fulfilment_percentage: { lt: 100 } },
            { remaining_quantity: { gt: 0 } }
          ],
          manpower_requirement: {
            status: { notIn: ["CANCELLED", "COMPLETED", "REJECTED"] }
          }
        },
        include: {
          manpower_requirement: {
            include: {
              client: { select: { id: true, name: true, code: true } },
              project: { select: { id: true, title: true, code: true } }
            }
          }
        },
        orderBy: [
          { manpower_requirement: { priority: 'asc' } },
          { manpower_requirement: { required_start_date: 'asc' } }
        ]
      });

      const unfulfilledRequirements = unfulfilledLines.map(line => {
        const needed = Math.max(0, line.required_quantity - line.assigned_quantity);
        return {
          id: line.id,
          requirementId: line.manpower_requirement_id,
          requirementCode: line.manpower_requirement?.code || "MRQ",
          requirementTitle: line.manpower_requirement?.request_title || "Requirement",
          clientName: line.manpower_requirement?.client?.name || "Client",
          projectName: line.manpower_requirement?.project?.title || null,
          trade: line.trade,
          jobTitle: line.job_title || line.trade,
          requiredQuantity: line.required_quantity,
          assignedQuantity: line.assigned_quantity,
          reservedQuantity: line.reserved_quantity,
          neededQuantity: needed,
          fulfilmentPercentage: Math.round(line.fulfilment_percentage),
          priority: line.manpower_requirement?.priority || "MEDIUM",
          requiredStartDate: line.manpower_requirement?.required_start_date,
          matchUrl: `/manpower/requirements/${line.manpower_requirement_id}/matching`
        };
      });

      // b. Timesheets awaiting approval: GroupTimesheet where status is not yet APPROVED
      const pendingTimesheetRecords = await prisma.groupTimesheet.findMany({
        where: {
          status: { not: "APPROVED" }
        },
        include: {
          deployment_group: {
            select: { id: true, name: true, code: true }
          },
          manpower_requirement: {
            select: { 
              id: true, 
              code: true, 
              request_title: true,
              client: { select: { id: true, name: true } }
            }
          }
        },
        orderBy: { created_at: 'desc' }
      });

      const pendingTimesheets = pendingTimesheetRecords.map(ts => ({
        id: ts.id,
        code: ts.code,
        deploymentGroupName: ts.deployment_group?.name || ts.deployment_group?.code || "Deployment Group",
        deploymentGroupCode: ts.deployment_group?.code || "",
        requirementCode: ts.manpower_requirement?.code || "",
        clientName: ts.manpower_requirement?.client?.name || "",
        periodStart: ts.period_start,
        periodEnd: ts.period_end,
        periodType: ts.period_type,
        workerCount: ts.worker_count,
        totalRegularHours: ts.total_regular_hours,
        totalOvertimeHours: ts.total_overtime_hours,
        status: ts.status,
        createdAt: ts.created_at,
        timesheetUrl: `/manpower/group-timesheets/${ts.id}`
      }));

      // c. Worker documents expiring soon or already expired
      const workersWithExpiringDocs = await prisma.worker.findMany({
        where: {
          OR: [
            { iqama_expiry: { lte: in30Days } },
            { passport_expiry: { lte: in30Days } }
          ]
        },
        select: {
          id: true,
          code: true,
          full_name: true,
          trade: true,
          job_title: true,
          status: true,
          iqama_number: true,
          iqama_expiry: true,
          passport_number: true,
          passport_expiry: true
        }
      });

      const expiringWorkerDocuments: Array<{
        id: string;
        workerId: string;
        workerCode: string;
        workerName: string;
        trade: string | null;
        documentType: "Iqama" | "Passport";
        documentNumber: string | null;
        expiryDate: Date;
        daysRemaining: number;
        isExpired: boolean;
        status: "EXPIRED" | "EXPIRING_SOON";
        workerUrl: string;
      }> = [];

      workersWithExpiringDocs.forEach(w => {
        if (w.iqama_expiry && new Date(w.iqama_expiry) <= in30Days) {
          const expDate = new Date(w.iqama_expiry);
          const diffTime = expDate.getTime() - now.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          const isExpired = diffDays < 0;
          expiringWorkerDocuments.push({
            id: `${w.id}-iqama`,
            workerId: w.id,
            workerCode: w.code,
            workerName: w.full_name,
            trade: w.trade,
            documentType: "Iqama",
            documentNumber: w.iqama_number,
            expiryDate: expDate,
            daysRemaining: diffDays,
            isExpired,
            status: isExpired ? "EXPIRED" : "EXPIRING_SOON",
            workerUrl: `/manpower/workers/${w.id}`
          });
        }

        if (w.passport_expiry && new Date(w.passport_expiry) <= in30Days) {
          const expDate = new Date(w.passport_expiry);
          const diffTime = expDate.getTime() - now.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          const isExpired = diffDays < 0;
          expiringWorkerDocuments.push({
            id: `${w.id}-passport`,
            workerId: w.id,
            workerCode: w.code,
            workerName: w.full_name,
            trade: w.trade,
            documentType: "Passport",
            documentNumber: w.passport_number,
            expiryDate: expDate,
            daysRemaining: diffDays,
            isExpired,
            status: isExpired ? "EXPIRED" : "EXPIRING_SOON",
            workerUrl: `/manpower/workers/${w.id}`
          });
        }
      });

      // Sort: Expired (most negative days) first, then expiring soonest (smallest positive days)
      expiringWorkerDocuments.sort((a, b) => a.daysRemaining - b.daysRemaining);

      res.json({
        unfulfilledRequirements,
        pendingTimesheets,
        expiringWorkerDocuments
      });
    } catch (e) {
      console.error("Failed to load action items:", e);
      res.status(500).json({ error: "Failed to load manpower action items" });
    }
  });

  // --- WORKERS ---

  router.get("/workers", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();
      
      const trade = req.query.trade as string || "ALL";
      const status = req.query.status as string || "ALL";
      
      const where: any = {};
      if (search) {
        where.OR = [
          { code: { contains: search } },
          { full_name: { contains: search } },
          { iqama_number: { contains: search } },
          { nationality: { contains: search } }
        ];
      }
      if (trade && trade !== "ALL") {
        where.trade = trade;
      }
      if (status && status !== "ALL") {
        where.status = status;
      }
      
      const [workers, total] = await Promise.all([
        prisma.worker.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.worker.count({ where })
      ]);
      
      res.json({ items: maskEntity(workers, role), total, page, pageSize });
    } catch (e) {
      res.status(500).json({ error: "Failed to fetch workers" });
    }
  });


  router.get("/workers/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const worker = await prisma.worker.findUnique({
        where: { id: req.params.id },
        include: {
          assignments: {
            include: { deployment_group: true }
          }
        }
      });
      if (!worker) return res.status(404).json({ error: "Worker not found" });
      res.json(maskEntity(worker, role));
    } catch (e) {
      res.status(500).json({ error: "Failed to fetch worker details" });
    }
  });


  router.post("/workers", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.code) {
        const count = await prisma.worker.count();
        data.code = `WRK-${String(count + 1).padStart(4, '0')}`;
      }
      if (!data.full_name) {
        data.full_name = `${data.first_name || ""} ${data.last_name || ""}`.trim();
      }
      
      const newWorker = await prisma.worker.create({
        data: {
          code: data.code,
          first_name: data.first_name || "New",
          last_name: data.last_name || "Worker",
          full_name: data.full_name,
          nationality: data.nationality,
          passport_number: data.passport_number,
          passport_expiry: data.passport_expiry ? new Date(data.passport_expiry) : null,
          iqama_number: data.iqama_number,
          iqama_expiry: data.iqama_expiry ? new Date(data.iqama_expiry) : null,
          date_of_birth: data.date_of_birth ? new Date(data.date_of_birth) : null,
          gender: data.gender,
          blood_group: data.blood_group,
          trade: data.trade,
          job_title: data.job_title,
          skill_level: data.skill_level,
          email: data.email,
          phone: data.phone,
          emergency_contact_name: data.emergency_contact_name || null,
          emergency_contact_phone: data.emergency_contact_phone || null,
          status: data.status || "ACTIVE",
          base_salary: data.base_salary ? parseFloat(data.base_salary) : 0,
          hourly_rate: data.hourly_rate ? parseFloat(data.hourly_rate) : 0,
          overtime_rate: data.overtime_rate ? parseFloat(data.overtime_rate) : 0,
          housing_allowance: data.housing_allowance ? parseFloat(data.housing_allowance) : 0,
          transportation_allowance: data.transportation_allowance ? parseFloat(data.transportation_allowance) : 0,
          other_allowances: data.other_allowances ? parseFloat(data.other_allowances) : 0,
          bank_name: data.bank_name || null,
          iban: data.iban || null,
          accommodation_location: data.accommodation_location || null,
          transport_route: data.transport_route || null,
          notes: data.notes
        }
      });
      res.status(201).json(maskEntity(newWorker, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create worker" });
    }
  });


  router.put("/workers/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.full_name) {
        data.full_name = `${data.first_name || ""} ${data.last_name || ""}`.trim();
      }
      const updated = await prisma.worker.update({
        where: { id: req.params.id },
        data: {
          first_name: data.first_name,
          last_name: data.last_name,
          full_name: data.full_name,
          nationality: data.nationality,
          passport_number: data.passport_number,
          passport_expiry: data.passport_expiry ? new Date(data.passport_expiry) : null,
          iqama_number: data.iqama_number,
          iqama_expiry: data.iqama_expiry ? new Date(data.iqama_expiry) : null,
          date_of_birth: data.date_of_birth ? new Date(data.date_of_birth) : null,
          gender: data.gender,
          blood_group: data.blood_group,
          trade: data.trade,
          job_title: data.job_title,
          skill_level: data.skill_level,
          email: data.email,
          phone: data.phone,
          emergency_contact_name: data.emergency_contact_name !== undefined ? data.emergency_contact_name : undefined,
          emergency_contact_phone: data.emergency_contact_phone !== undefined ? data.emergency_contact_phone : undefined,
          status: data.status,
          base_salary: data.base_salary !== undefined ? parseFloat(data.base_salary) : undefined,
          hourly_rate: data.hourly_rate !== undefined ? parseFloat(data.hourly_rate) : undefined,
          overtime_rate: data.overtime_rate !== undefined ? parseFloat(data.overtime_rate) : undefined,
          housing_allowance: data.housing_allowance !== undefined ? parseFloat(data.housing_allowance) : undefined,
          transportation_allowance: data.transportation_allowance !== undefined ? parseFloat(data.transportation_allowance) : undefined,
          other_allowances: data.other_allowances !== undefined ? parseFloat(data.other_allowances) : undefined,
          bank_name: data.bank_name !== undefined ? data.bank_name : undefined,
          iban: data.iban !== undefined ? data.iban : undefined,
          accommodation_location: data.accommodation_location !== undefined ? data.accommodation_location : undefined,
          transport_route: data.transport_route !== undefined ? data.transport_route : undefined,
          notes: data.notes
        }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update worker" });
    }
  });

  // --- REQUIREMENTS ---

  const mapRequirementLines = (lines: any[]) =>
    (lines || []).map((l: any) => ({
      ...l,
      required_headcount: l.required_quantity,
      hourly_rate_sar: Number(l.client_regular_rate || 0),
      overtime_rate_sar: Number(l.client_overtime_rate || 0),
    }));

  router.get("/requirements", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { request_title: { contains: search } },
          { code: { contains: search } },
          { client: { name: { contains: search } } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.manpowerRequirement.findMany({
          where,
          orderBy: { created_at: 'desc' },
          include: { client: true, contract: true, project: true, lines: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.manpowerRequirement.count({ where })
      ]);
      const mapped = records.map(r => ({
        ...r,
        lines: mapRequirementLines(r.lines)
      }));
      res.json({ items: maskEntity(mapped, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch requirements" });
    }
  });


  router.get("/requirements/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const reqId = req.params.id;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id: reqId },
        include: {
          client: true,
          contract: true,
          project: true,
          lines: true,
          assignments: {
            include: { worker: true, deployment_group: true }
          },
          attendances: {
            include: { worker: true }
          },
          deployment_groups: {
            include: { workers: { include: { worker: true } } }
          }
        }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      res.json(maskEntity({
        ...record,
        lines: mapRequirementLines(record.lines)
      }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch requirement details" });
    }
  });


  router.post("/requirements", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.code) {
        const count = await prisma.manpowerRequirement.count();
        data.code = `REQ-${String(count + 1).padStart(4, '0')}`;
      }
      
      let contractId = data.contract_id || null;
      if (!contractId && data.client_id) {
        const firstContract = await prisma.contract.findFirst({
          where: { clientId: data.client_id, status: { in: ["ACTIVE", "APPROVED"] } }
        }) || await prisma.contract.findFirst({ where: { clientId: data.client_id } });
        if (firstContract) contractId = firstContract.id;
      }

      const newRequirement = await prisma.manpowerRequirement.create({
        data: {
          code: data.code,
          client_id: data.client_id,
          contract_id: contractId,
          project_id: data.project_id || null,
          site_location: data.site_location,
          request_title: data.request_title,
          request_description: data.request_description,
          request_date: data.request_date ? new Date(data.request_date) : new Date(),
          required_start_date: data.required_start_date ? new Date(data.required_start_date) : new Date(),
          expected_end_date: data.expected_end_date ? new Date(data.expected_end_date) : null,
          shift_type: data.shift_type || "DAY",
          standard_hours_per_day: data.standard_hours_per_day ? parseFloat(data.standard_hours_per_day) : 8.0,
          standard_days_per_week: data.standard_days_per_week ? parseInt(data.standard_days_per_week) : 6,
          priority: data.priority || "MEDIUM",
          status: "DRAFT",
          requested_by: data.requested_by || role || "Admin",
          notes: data.notes
        }
      });

      // Create lines if provided
      if (Array.isArray(data.lines) && data.lines.length > 0) {
        for (let i = 0; i < data.lines.length; i++) {
          const line = data.lines[i];
          const reqQty = Number(line.required_quantity ?? line.required_headcount ?? 1);
          const regRate = Number(line.client_regular_rate ?? line.hourly_rate_sar ?? 0);
          const otRate = Number(line.client_overtime_rate ?? line.overtime_rate_sar ?? 0);
          const costRate = Number(line.default_worker_cost_rate ?? line.worker_cost_rate ?? 0);
          const startDate = line.start_date ? new Date(line.start_date) : new Date(data.required_start_date || Date.now());
          await prisma.manpowerRequirementLine.create({
            data: {
              code: `${newRequirement.code}-L${i + 1}`,
              manpower_requirement_id: newRequirement.id,
              trade: line.trade,
              job_title: line.job_title || line.trade,
              required_quantity: reqQty,
              remaining_quantity: reqQty,
              client_regular_rate: regRate,
              client_overtime_rate: otRate,
              default_worker_cost_rate: costRate,
              start_date: startDate
            }
          });
        }
      }

      const fullReq = await prisma.manpowerRequirement.findUnique({
        where: { id: newRequirement.id },
        include: { client: true, contract: true, project: true, lines: true }
      });

      res.status(201).json(maskEntity({
        ...(fullReq || newRequirement),
        lines: mapRequirementLines(fullReq?.lines || [])
      }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create requirement" });
    }
  });


  router.put("/requirements/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      const updated = await prisma.manpowerRequirement.update({
        where: { id: req.params.id },
        data: {
          client_id: data.client_id,
          contract_id: data.contract_id || undefined,
          project_id: data.project_id !== undefined ? (data.project_id || null) : undefined,
          site_location: data.site_location,
          request_title: data.request_title,
          request_description: data.request_description,
          required_start_date: data.required_start_date ? new Date(data.required_start_date) : undefined,
          expected_end_date: data.expected_end_date ? new Date(data.expected_end_date) : null,
          shift_type: data.shift_type,
          standard_hours_per_day: data.standard_hours_per_day ? parseFloat(data.standard_hours_per_day) : undefined,
          standard_days_per_week: data.standard_days_per_week ? parseInt(data.standard_days_per_week) : undefined,
          priority: data.priority,
          status: data.status,
          notes: data.notes
        }
      });

      if (Array.isArray(data.lines) && data.lines.length > 0) {
        const existingLines = await prisma.manpowerRequirementLine.findMany({
          where: { manpower_requirement_id: req.params.id },
          orderBy: { created_at: 'asc' }
        });
        for (let i = 0; i < data.lines.length; i++) {
          const line = data.lines[i];
          const reqQty = Number(line.required_quantity ?? line.required_headcount ?? 1);
          const regRate = Number(line.client_regular_rate ?? line.hourly_rate_sar ?? 0);
          const otRate = Number(line.client_overtime_rate ?? line.overtime_rate_sar ?? 0);
          const costRate = Number(line.default_worker_cost_rate ?? line.worker_cost_rate ?? 0);
          const startDate = line.start_date ? new Date(line.start_date) : new Date(data.required_start_date || updated.required_start_date || Date.now());
          const existing = line.id ? existingLines.find(el => el.id === line.id) : existingLines[i];

          if (existing) {
            await prisma.manpowerRequirementLine.update({
              where: { id: existing.id },
              data: {
                trade: line.trade,
                job_title: line.job_title || line.trade,
                required_quantity: reqQty,
                client_regular_rate: regRate,
                client_overtime_rate: otRate,
                default_worker_cost_rate: costRate,
                start_date: startDate
              }
            });
          } else {
            await prisma.manpowerRequirementLine.create({
              data: {
                code: `${updated.code}-L${existingLines.length + i + 1}-${Date.now().toString().slice(-3)}`,
                manpower_requirement_id: updated.id,
                trade: line.trade,
                job_title: line.job_title || line.trade,
                required_quantity: reqQty,
                remaining_quantity: reqQty,
                client_regular_rate: regRate,
                client_overtime_rate: otRate,
                default_worker_cost_rate: costRate,
                start_date: startDate
              }
            });
          }
        }
      }

      const fullReq = await prisma.manpowerRequirement.findUnique({
        where: { id: req.params.id },
        include: { client: true, contract: true, project: true, lines: true }
      });

      res.json(maskEntity({
        ...(fullReq || updated),
        lines: mapRequirementLines(fullReq?.lines || [])
      }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update requirement" });
    }
  });

  // --- DEPLOYMENT GROUPS ---

  const ensureRequirementLine = async (dg: any, worker: any) => {
    const reqLines = dg.manpower_requirement?.lines || [];
    let matchedLine = reqLines.find((l: any) => l.trade === worker?.trade) || reqLines[0] || null;
    if (!matchedLine && dg.manpower_requirement_id) {
      const existingLine = await prisma.manpowerRequirementLine.findFirst({
        where: { manpower_requirement_id: dg.manpower_requirement_id }
      });
      if (existingLine) {
        matchedLine = existingLine;
      } else {
        const lineCount = await prisma.manpowerRequirementLine.count({
          where: { manpower_requirement_id: dg.manpower_requirement_id }
        });
        matchedLine = await prisma.manpowerRequirementLine.create({
          data: {
            code: `${dg.manpower_requirement?.code || 'REQ'}-L${lineCount + 1}-${Date.now().toString().slice(-4)}`,
            manpower_requirement_id: dg.manpower_requirement_id,
            trade: worker?.trade || "General Laborer",
            job_title: worker?.job_title || worker?.trade || "General Laborer",
            required_quantity: 1,
            remaining_quantity: 1,
            client_regular_rate: 0,
            client_overtime_rate: 0,
            start_date: new Date()
          }
        });
      }
    }
    return matchedLine;
  };

  const assignWorkersToGroup = async (dgId: string, workerIds: string[], startDateInput?: any, notesInput?: string) => {
    const dg = await prisma.deploymentGroup.findUnique({
      where: { id: dgId },
      include: { manpower_requirement: { include: { lines: true } } }
    });
    if (!dg) return [];

    const created = [];
    for (const workerId of workerIds) {
      if (!workerId) continue;
      // Avoid duplicate active DeploymentGroupWorker for same group & worker
      const existingDgw = await prisma.deploymentGroupWorker.findFirst({
        where: { deployment_group_id: dg.id, worker_id: workerId, status: "ACTIVE" }
      });
      if (existingDgw) continue;

      const count = await prisma.workerAssignment.count();
      const code = `ASG-${String(count + 1).padStart(4, '0')}-${Date.now().toString().slice(-3)}`;
      const worker = await prisma.worker.findUnique({ where: { id: workerId } });
      const matchedLine = await ensureRequirementLine(dg, worker);

      const asg = await prisma.workerAssignment.create({
        data: {
          code,
          manpower_requirement_id: dg.manpower_requirement_id,
          manpower_requirement_line_id: matchedLine?.id || null,
          deployment_group_id: dg.id,
          client_id: dg.client_id || null,
          clientId: dg.client_id || null,
          contract_id: dg.contract_id || null,
          contractId: dg.contract_id || null,
          project_id: dg.project_id || null,
          projectId: dg.project_id || null,
          worker_id: workerId,
          status: "ACTIVE",
          start_date: startDateInput ? new Date(startDateInput) : new Date(),
          notes: notesInput || "Assigned to deployment group"
        }
      });

      if (matchedLine?.id) {
        const dgwCode = `DGW-${String(await prisma.deploymentGroupWorker.count() + 1).padStart(4, '0')}-${Date.now().toString().slice(-3)}`;
        await prisma.deploymentGroupWorker.create({
          data: {
            code: dgwCode,
            deployment_group_id: dg.id,
            worker_id: workerId,
            manpower_requirement_id: dg.manpower_requirement_id,
            manpower_requirement_line_id: matchedLine.id,
            worker_assignment_id: asg.id,
            trade: worker?.trade || "Labourer",
            job_title: worker?.job_title || worker?.trade || "Labourer",
            client_regular_rate: matchedLine?.client_regular_rate || 0,
            client_overtime_rate: matchedLine?.client_overtime_rate || 0,
            start_date: startDateInput ? new Date(startDateInput) : new Date(),
            status: "ACTIVE",
            added_by: "Admin"
          }
        });
      }

      const mobCount = await prisma.mobilizationRecord.count();
      const mobCode = `MOB-${String(mobCount + 1).padStart(4, '0')}-${Date.now().toString().slice(-3)}`;
      await prisma.mobilizationRecord.create({
        data: {
          code: mobCode,
          manpower_requirement_id: dg.manpower_requirement_id,
          deployment_group_id: dg.id,
          worker_assignment_id: asg.id,
          worker_id: workerId,
          transport_status: "PENDING",
          accommodation_status: "PENDING",
          site_access_status: "PENDING",
          gate_pass_status: "PENDING",
          safety_induction_status: "PENDING",
          medical_clearance_status: "PENDING",
          ppe_issue_status: "PENDING",
          planned_mobilization_date: startDateInput ? new Date(startDateInput) : new Date(),
          status: "PENDING",
          notes: notesInput || "Onboarding initiated automatically upon assignment"
        }
      });

      created.push(asg);
    }
    return created;
  };

  router.get("/deployment-groups", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { name: { contains: search } },
          { code: { contains: search } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.deploymentGroup.findMany({
          where,
          orderBy: { created_at: 'desc' },
          include: {
            manpower_requirement: { include: { client: true } },
            workers: { include: { worker: true } }
          },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.deploymentGroup.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch deployment groups" });
    }
  });


  router.get("/deployment-groups/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const record = await prisma.deploymentGroup.findUnique({
        where: { id: req.params.id },
        include: {
          manpower_requirement: { include: { client: true, contract: true, project: true } },
          workers: { include: { worker: true } },
          worker_assignments: { include: { worker: true } }
        }
      });
      if (!record) return res.status(404).json({ error: "Deployment group not found" });
      res.json(maskEntity(record, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch deployment group details" });
    }
  });


  router.post("/deployment-groups", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      if (!data.code) {
        const count = await prisma.deploymentGroup.count();
        data.code = `DG-${String(count + 1).padStart(4, '0')}`;
      }

      const targetReqId = data.manpower_requirement_id || data.requirementId;
      let requirement = targetReqId
        ? await prisma.manpowerRequirement.findUnique({ where: { id: targetReqId } })
        : await prisma.manpowerRequirement.findFirst({ orderBy: { created_at: 'desc' } });

      if (!requirement) {
        return res.status(404).json({ error: "Manpower Requirement not found" });
      }

      const startDateVal = data.start_date || data.startDate;
      const plannedEndVal = data.planned_end_date || data.endDate;

      const newGroup = await prisma.deploymentGroup.create({
        data: {
          code: data.code,
          manpower_requirement_id: requirement.id,
          name: data.name || data.groupName || `Deployment Group for ${requirement.code}`,
          client_id: data.client_id || requirement.client_id,
          contract_id: data.contract_id || requirement.contract_id,
          project_id: data.project_id || requirement.project_id,
          site_location: data.site_location || data.siteName || requirement.site_location,
          supervisor_id: data.supervisor_id || data.supervisorName,
          coordinator_id: data.coordinator_id || data.coordinatorName,
          shift_type: data.shift_type || data.shift || requirement.shift_type,
          standard_hours_per_day: data.standard_hours_per_day ? parseFloat(data.standard_hours_per_day) : requirement.standard_hours_per_day,
          standard_days_per_week: data.standard_days_per_week ? parseInt(data.standard_days_per_week) : requirement.standard_days_per_week,
          start_date: startDateVal ? new Date(startDateVal) : new Date(),
          planned_end_date: plannedEndVal ? new Date(plannedEndVal) : null,
          status: data.status || "DRAFT",
          created_by: data.created_by || "Admin",
          notes: data.notes
        }
      });

      const workerIds = data.workers || data.worker_ids || data.workerIds;
      if (Array.isArray(workerIds) && workerIds.length > 0) {
        const ids = workerIds.map((w: any) => (typeof w === "string" ? w : w.worker_id || w.id)).filter(Boolean);
        await assignWorkersToGroup(newGroup.id, ids, startDateVal, data.notes);
      }

      const fullGroup = await prisma.deploymentGroup.findUnique({
        where: { id: newGroup.id },
        include: {
          manpower_requirement: { include: { client: true, contract: true, project: true } },
          workers: { include: { worker: true } },
          worker_assignments: { include: { worker: true } }
        }
      });

      res.status(201).json(maskEntity(fullGroup || newGroup, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create deployment group" });
    }
  });


  router.put("/deployment-groups/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      const startDateVal = data.start_date || data.startDate;
      const plannedEndVal = data.planned_end_date || data.endDate;
      const targetReqId = data.manpower_requirement_id || data.requirementId;

      const updated = await prisma.deploymentGroup.update({
        where: { id: req.params.id },
        data: {
          manpower_requirement_id: targetReqId || undefined,
          name: data.name || data.groupName || undefined,
          site_location: (data.site_location ?? data.siteName) !== undefined ? (data.site_location ?? data.siteName) : undefined,
          supervisor_id: (data.supervisor_id ?? data.supervisorName) !== undefined ? (data.supervisor_id ?? data.supervisorName) : undefined,
          coordinator_id: (data.coordinator_id ?? data.coordinatorName) !== undefined ? (data.coordinator_id ?? data.coordinatorName) : undefined,
          shift_type: (data.shift_type ?? data.shift) !== undefined ? (data.shift_type ?? data.shift) : undefined,
          standard_hours_per_day: data.standard_hours_per_day !== undefined ? parseFloat(data.standard_hours_per_day) : undefined,
          standard_days_per_week: data.standard_days_per_week !== undefined ? parseInt(data.standard_days_per_week) : undefined,
          start_date: startDateVal ? new Date(startDateVal) : undefined,
          planned_end_date: plannedEndVal !== undefined ? (plannedEndVal ? new Date(plannedEndVal) : null) : undefined,
          status: data.status,
          notes: data.notes
        }
      });

      const workerIds = data.workers || data.worker_ids || data.workerIds;
      if (Array.isArray(workerIds) && workerIds.length > 0) {
        const ids = workerIds.map((w: any) => (typeof w === "string" ? w : w.worker_id || w.id)).filter(Boolean);
        await assignWorkersToGroup(updated.id, ids, startDateVal, data.notes);
      }

      const fullGroup = await prisma.deploymentGroup.findUnique({
        where: { id: updated.id },
        include: {
          manpower_requirement: { include: { client: true, contract: true, project: true } },
          workers: { include: { worker: true } },
          worker_assignments: { include: { worker: true } }
        }
      });

      res.json(maskEntity(fullGroup || updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update deployment group" });
    }
  });

  // --- BULK ASSIGNMENTS ---

  const mapAssignmentRecord = (r: any) => ({
    ...r,
    client: r.Client || r.client || null,
    contract: r.Contract || r.contract || null,
    project: r.Project || r.project || null,
    requirement: r.manpower_requirement || null,
    role: r.worker?.trade || r.manpower_requirement_line?.trade || "General Craftsman",
    regular_rate: Number(r.manpower_requirement_line?.client_regular_rate || r.worker?.hourly_rate || 0),
    overtime_rate: Number(r.manpower_requirement_line?.client_overtime_rate || r.worker?.overtime_rate || 0),
    worker: r.worker ? { ...r.worker, worker_code: r.worker.code } : null,
  });

  router.get("/assignments", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { worker: { first_name: { contains: search } } },
          { worker: { last_name: { contains: search } } },
          { worker: { code: { contains: search } } },
          { code: { contains: search } },
          { worker: { trade: { contains: search } } },
          { deployment_group: { name: { contains: search } } },
          { deployment_group: { code: { contains: search } } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.workerAssignment.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            worker: true,
            deployment_group: true,
            manpower_requirement: true,
            manpower_requirement_line: true,
            Client: true,
            Contract: true,
            Project: true
          },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.workerAssignment.count({ where })
      ]);
      const mapped = records.map(mapAssignmentRecord);
      res.json({ items: maskEntity(mapped, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch assignments" });
    }
  });


  router.get("/assignments/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const record = await prisma.workerAssignment.findUnique({
        where: { id: req.params.id },
        include: {
          worker: true,
          deployment_group: true,
          manpower_requirement: true,
          manpower_requirement_line: true,
          Client: true,
          Contract: true,
          Project: true
        }
      });
      if (!record) return res.status(404).json({ error: "Worker assignment not found" });
      res.json(maskEntity(mapAssignmentRecord(record), role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch assignment details" });
    }
  });


  router.post("/assignments", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { deployment_group_id, project_id, worker_ids, notes, start_date } = req.body;
      if ((!deployment_group_id && !project_id) || !Array.isArray(worker_ids) || worker_ids.length === 0) {
        return res.status(400).json({ error: "Invalid deployment group, project, or worker list." });
      }

      let dg: any = null;
      if (deployment_group_id) {
        dg = await prisma.deploymentGroup.findUnique({
          where: { id: deployment_group_id },
          include: { manpower_requirement: { include: { lines: true } } }
        });
        if (!dg) return res.status(404).json({ error: "Deployment group not found" });
      }

      let projectObj: any = null;
      if (project_id && !dg) {
        projectObj = await prisma.project.findUnique({ where: { id: project_id } });
      }

      const createdAssignments = [];
      for (const workerId of worker_ids) {
        const count = await prisma.workerAssignment.count();
        const code = `ASG-${String(count + 1).padStart(4, '0')}`;

        const worker = await prisma.worker.findUnique({ where: { id: workerId } });
        let matchedLine = null;
        if (dg) {
          matchedLine = await ensureRequirementLine(dg, worker);
        }

        const resolvedClientId = dg?.client_id || projectObj?.clientId || null;
        const resolvedContractId = dg?.contract_id || projectObj?.contractId || null;
        const resolvedProjectId = project_id || dg?.project_id || null;

        // Create WorkerAssignment
        const asg = await prisma.workerAssignment.create({
          data: {
            code,
            manpower_requirement_id: dg?.manpower_requirement_id || null,
            manpower_requirement_line_id: dg ? (matchedLine?.id || null) : null,
            deployment_group_id: dg?.id || null,
            client_id: resolvedClientId,
            clientId: resolvedClientId,
            contract_id: resolvedContractId,
            contractId: resolvedContractId,
            project_id: resolvedProjectId,
            projectId: resolvedProjectId,
            worker_id: workerId,
            status: "ACTIVE",
            start_date: start_date ? new Date(start_date) : new Date(),
            notes: notes || "Assigned via bulk selector"
          }
        });

        if (dg && matchedLine?.id) {
          // Add to DeploymentGroupWorker
          const dgwCode = `DGW-${String(await prisma.deploymentGroupWorker.count() + 1).padStart(4, '0')}`;
          await prisma.deploymentGroupWorker.create({
            data: {
              code: dgwCode,
              deployment_group_id: dg.id,
              worker_id: workerId,
              manpower_requirement_id: dg.manpower_requirement_id,
              manpower_requirement_line_id: matchedLine.id,
              worker_assignment_id: asg.id,
              trade: worker?.trade || "Labourer",
              job_title: worker?.job_title || worker?.trade || "Labourer",
              client_regular_rate: matchedLine?.client_regular_rate || 0,
              client_overtime_rate: matchedLine?.client_overtime_rate || 0,
              start_date: start_date ? new Date(start_date) : new Date(),
              status: "ACTIVE",
              added_by: "Admin"
            }
          });

          // Automatically create Mobilization Record
          const mobCount = await prisma.mobilizationRecord.count();
          const mobCode = `MOB-${String(mobCount + 1).padStart(4, '0')}`;
          await prisma.mobilizationRecord.create({
            data: {
              code: mobCode,
              manpower_requirement_id: dg.manpower_requirement_id,
              deployment_group_id: dg.id,
              worker_assignment_id: asg.id,
              worker_id: workerId,
              transport_status: "PENDING",
              accommodation_status: "PENDING",
              site_access_status: "PENDING",
              gate_pass_status: "PENDING",
              safety_induction_status: "PENDING",
              medical_clearance_status: "PENDING",
              ppe_issue_status: "PENDING",
              planned_mobilization_date: start_date ? new Date(start_date) : new Date(),
              status: "PENDING",
              notes: "Onboarding initiated automatically upon assignment"
            }
          });
        }

        createdAssignments.push(asg);
      }

      res.status(201).json({ message: `Successfully assigned ${worker_ids.length} workers`, assignments: createdAssignments });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create assignments" });
    }
  });

  // --- MOBILIZATION ENDPOINTS ---

  router.get("/mobilizations", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();
      const status = (req.query.status as string || "ALL").trim();

      const existingCount = await prisma.mobilizationRecord.count();
      // Synchronize and auto-fill if empty to keep the app immediately useful
      if (existingCount === 0) {
        const assignments = await prisma.workerAssignment.findMany({
          where: {
            manpower_requirement_id: { not: null },
            deployment_group_id: { not: null }
          },
          include: { worker: true, deployment_group: true }
        });

        for (const asg of assignments) {
          if (!asg.manpower_requirement_id || !asg.deployment_group_id) continue;
          const mobCount = await prisma.mobilizationRecord.count();
          const code = `MOB-${String(mobCount + 1).padStart(4, '0')}`;
          await prisma.mobilizationRecord.create({
            data: {
              code,
              manpower_requirement_id: asg.manpower_requirement_id,
              deployment_group_id: asg.deployment_group_id,
              worker_assignment_id: asg.id,
              worker_id: asg.worker_id,
              transport_status: "PENDING",
              accommodation_status: "PENDING",
              site_access_status: "PENDING",
              gate_pass_status: "PENDING",
              safety_induction_status: "PENDING",
              medical_clearance_status: "PENDING",
              ppe_issue_status: "PENDING",
              planned_mobilization_date: asg.start_date || new Date(),
              status: "PENDING",
              notes: "Synchronized from existing assignments"
            }
          });
        }
      }

      const conditions: any[] = [];
      if (search) {
        conditions.push({
          OR: [
            { code: { contains: search } },
            { worker: { first_name: { contains: search } } },
            { worker: { last_name: { contains: search } } },
            { worker: { code: { contains: search } } },
            { deployment_group: { name: { contains: search } } },
            { deployment_group: { code: { contains: search } } }
          ]
        });
      }
      if (status && status !== "ALL") {
        conditions.push({ status });
      }

      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const [records, total] = await Promise.all([
        prisma.mobilizationRecord.findMany({
          where,
          include: {
            worker: true,
            deployment_group: true,
            manpower_requirement: true,
            worker_assignment: true
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.mobilizationRecord.count({ where })
      ]);

      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch mobilization records" });
    }
  });


  router.put("/mobilizations/:id", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const data = req.body;
      const updated = await prisma.mobilizationRecord.update({
        where: { id: req.params.id },
        data: {
          transport_status: data.transport_status,
          accommodation_status: data.accommodation_status,
          site_access_status: data.site_access_status,
          gate_pass_status: data.gate_pass_status,
          safety_induction_status: data.safety_induction_status,
          medical_clearance_status: data.medical_clearance_status,
          ppe_issue_status: data.ppe_issue_status,
          status: data.status,
          notes: data.notes,
          actual_mobilization_date: data.actual_mobilization_date ? new Date(data.actual_mobilization_date) : null,
          completed_by: data.completed_by || "Admin",
          completed_at: data.status === "COMPLETED" ? new Date() : null
        }
      });
      res.json(updated);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update mobilization status" });
    }
  });

  // --- ATTENDANCE ---

  router.get("/attendance", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { worker: { full_name: { contains: search } } },
          { worker: { code: { contains: search } } },
          { deployment_group: { name: { contains: search } } },
          { deployment_group: { code: { contains: search } } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.attendance.findMany({
          where,
          orderBy: { work_date: 'desc' },
          include: { worker: true, deployment_group: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.attendance.count({ where })
      ]);
      const mapped = records.map(r => ({
        ...r,
        status: r.attendance_status,
        notes: r.supervisor_notes,
        remarks: r.supervisor_notes
      }));
      res.json({ items: maskEntity(mapped, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch attendance" });
    }
  });


  router.post("/attendance", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { deployment_group_id, work_date, attendance_rows } = req.body;

      // Support single attendance log payload from AttendanceList inline form as well as bulk attendance_rows
      const rows = Array.isArray(attendance_rows)
        ? attendance_rows
        : req.body.worker_id
          ? [req.body]
          : null;

      if (!work_date || !rows || rows.length === 0) {
        return res.status(400).json({ error: "Missing required attendance parameters" });
      }

      let dg = deployment_group_id
        ? await prisma.deploymentGroup.findUnique({ where: { id: deployment_group_id as string } })
        : null;

      const savedAttendance = [];
      for (const row of rows) {
        const targetGroupId = row.deployment_group_id || deployment_group_id;
        let rowDg = dg;
        if (!rowDg && targetGroupId) {
          rowDg = await prisma.deploymentGroup.findUnique({ where: { id: targetGroupId } });
        }

        // Query to find worker assignment
        let assignment = row.worker_assignment_id
          ? await prisma.workerAssignment.findUnique({ where: { id: row.worker_assignment_id } })
          : null;

        if (!assignment && rowDg) {
          assignment = await prisma.workerAssignment.findFirst({
            where: {
              worker_id: row.worker_id,
              deployment_group_id: rowDg.id,
              status: "ACTIVE"
            }
          });
          if (!assignment) {
            assignment = await prisma.workerAssignment.findFirst({
              where: {
                worker_id: row.worker_id,
                deployment_group_id: rowDg.id
              }
            });
          }
        }
        if (!assignment) {
          assignment = await prisma.workerAssignment.findFirst({
            where: { worker_id: row.worker_id },
            orderBy: { createdAt: "desc" }
          });
        }

        if (!rowDg && assignment?.deployment_group_id) {
          rowDg = await prisma.deploymentGroup.findUnique({ where: { id: assignment.deployment_group_id } });
        }
        if (!rowDg) {
          rowDg = await prisma.deploymentGroup.findFirst({
            where: row.manpower_requirement_id ? { manpower_requirement_id: row.manpower_requirement_id } : undefined
          });
        }
        if (!rowDg) {
          return res.status(404).json({ error: "Deployment group not found for attendance record" });
        }

        const manpower_requirement_id = row.manpower_requirement_id || assignment?.manpower_requirement_id || rowDg.manpower_requirement_id;
        let worker_assignment_id = assignment?.id;

        if (!worker_assignment_id) {
          const asgCount = await prisma.workerAssignment.count();
          const asgCode = `ASG-${String(asgCount + 1).padStart(4, '0')}`;
          const newAsg = await prisma.workerAssignment.create({
            data: {
              code: asgCode,
              manpower_requirement_id: rowDg.manpower_requirement_id,
              deployment_group_id: rowDg.id,
              client_id: rowDg.client_id,
              clientId: rowDg.client_id,
              contract_id: rowDg.contract_id,
              contractId: rowDg.contract_id,
              project_id: rowDg.project_id,
              projectId: rowDg.project_id,
              worker_id: row.worker_id,
              status: "ACTIVE",
              start_date: new Date(),
              notes: "Auto-created for attendance mapping"
            }
          });
          worker_assignment_id = newAsg.id;
        }

        const resolvedStatus = row.attendance_status || row.status || "PRESENT";
        const resolvedNotes = row.supervisor_notes ?? row.notes ?? row.remarks ?? "";
        const regHrs = row.regular_hours !== undefined ? parseFloat(row.regular_hours) : 8.0;
        const otHrs = row.overtime_hours !== undefined ? parseFloat(row.overtime_hours) : 0.0;

        // Upsert by checking if an attendance already exists on the same day for this worker in this group
        const existing = await prisma.attendance.findFirst({
          where: {
            deployment_group_id: rowDg.id,
            worker_id: row.worker_id,
            work_date: new Date(work_date)
          }
        });

        if (existing) {
          const record = await prisma.attendance.update({
            where: { id: existing.id },
            data: {
              attendance_status: resolvedStatus,
              regular_hours: isNaN(regHrs) ? 0.0 : regHrs,
              overtime_hours: isNaN(otHrs) ? 0.0 : otHrs,
              supervisor_notes: resolvedNotes,
              created_by: role || "Supervisor"
            }
          });
          savedAttendance.push(record);
        } else {
          const count = await prisma.attendance.count();
          let code = `ATT-${String(count + 1).padStart(4, '0')}`;
          
          let isUnique = false;
          let attempts = 0;
          while (!isUnique && attempts < 10) {
            const dup = await prisma.attendance.findUnique({ where: { code } });
            if (!dup) {
              isUnique = true;
            } else {
              code = `ATT-${String(count + 1 + Math.floor(Math.random() * 1000)).padStart(4, '0')}`;
              attempts++;
            }
          }

          const record = await prisma.attendance.create({
            data: {
              code,
              manpower_requirement_id,
              deployment_group_id: rowDg.id,
              worker_assignment_id: worker_assignment_id!,
              worker_id: row.worker_id,
              work_date: new Date(work_date),
              attendance_status: resolvedStatus,
              regular_hours: isNaN(regHrs) ? 0.0 : regHrs,
              overtime_hours: isNaN(otHrs) ? 0.0 : otHrs,
              supervisor_notes: resolvedNotes,
              created_by: role || "Supervisor",
              site_location: rowDg.site_location || ""
            }
          });
          savedAttendance.push(record);
        }
      }

      res.status(201).json({ message: "Attendance saved successfully", count: savedAttendance.length, items: savedAttendance });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to save attendance records" });
    }
  });

  // --- GROUP TIMESHEETS ---
  const handleGetTimesheets = async (req: any, res: any) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { code: { contains: search } },
          { deployment_group: { name: { contains: search } } },
          { deployment_group: { code: { contains: search } } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.groupTimesheet.findMany({
          where,
          orderBy: { created_at: 'desc' },
          include: { deployment_group: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.groupTimesheet.count({ where })
      ]);

      const mapped = records.map(r => ({
        ...r,
        title: `Group Timesheet [${format(new Date(r.period_start), "yyyy-MM-dd")} to ${format(new Date(r.period_end), "yyyy-MM-dd")}]`,
        start_date: r.period_start,
        end_date: r.period_end
      }));

      res.json({ items: maskEntity(mapped, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      console.error(e); res.status(500).json({ error: "Failed to fetch timesheets", details: String(e) });
    }
  };

  const handleGetTimesheetDetail = async (req: any, res: any) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const record = await prisma.groupTimesheet.findUnique({
        where: { id: req.params.id },
        include: {
          deployment_group: true,
          manpower_requirement: true,
          workers: {
            include: { worker: true, deployment_group_worker: true }
          }
        }
      });
      if (!record) return res.status(404).json({ error: "Timesheet not found" });

      const lines = record.workers.map(w => {
        const rateRegular = parseFloat(w.worker?.hourly_rate?.toString() || "0");
        const rateOvertime = parseFloat(w.worker?.overtime_rate?.toString() || (rateRegular * 1.5).toString());
        const clientRateRegular = parseFloat(w.deployment_group_worker?.client_regular_rate?.toString() || "0");
        const clientRateOvertime = parseFloat(w.deployment_group_worker?.client_overtime_rate?.toString() || "0");

        return {
          id: w.id,
          worker_id: w.worker_id,
          worker: w.worker,
          regular_hours: w.regular_hours,
          overtime_hours: w.overtime_hours,
          calculated_cost_amount: (w.approved_regular_hours * rateRegular) + (w.approved_overtime_hours * rateOvertime),
          calculated_billing_amount: (w.approved_regular_hours * clientRateRegular) + (w.approved_overtime_hours * clientRateOvertime)
        };
      });

      const mapped = {
        ...record,
        title: `Group Timesheet [${format(new Date(record.period_start), "yyyy-MM-dd")} to ${format(new Date(record.period_end), "yyyy-MM-dd")}]`,
        start_date: record.period_start,
        end_date: record.period_end,
        lines
      };
      res.json(maskEntity(mapped, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch timesheet details" });
    }
  };

  const handleCreateTimesheet = async (req: any, res: any) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { deployment_group_id, start_date, end_date, period_start, period_end, workers_attendance, notes } = req.body;
      const targetGroupId = deployment_group_id;
      const targetStart = start_date || period_start;
      const targetEnd = end_date || period_end;

      if (!targetGroupId || !targetStart || !targetEnd) {
        return res.status(400).json({ error: "Missing required timesheet fields" });
      }

      const dg = await prisma.deploymentGroup.findUnique({
        where: { id: targetGroupId },
        include: { workers: { include: { worker: true } } }
      });
      if (!dg) return res.status(404).json({ error: "Deployment group not found" });

      const count = await prisma.groupTimesheet.count();
      const code = `TS-${String(count + 1).padStart(4, '0')}`;

      const sDate = new Date(targetStart);
      const eDate = new Date(targetEnd);
      if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) {
        return res.status(400).json({ error: "Invalid date format provided" });
      }
      sDate.setHours(0, 0, 0, 0);
      eDate.setHours(23, 59, 59, 999);

      // Fetch all attendance records for this deployment group in the date range
      const attendanceRecords = await prisma.attendance.findMany({
        where: {
          deployment_group_id: targetGroupId,
          work_date: {
            gte: sDate,
            lte: eDate
          }
        }
      });

      // Calculate total aggregated hours
      let total_regular_hours = 0;
      let total_overtime_hours = 0;

      const itemsToCreate = dg.workers.map(dgw => {
        const workerAttendances = attendanceRecords.filter(att => att.worker_id === dgw.worker_id);
        const regular_hours = workerAttendances.reduce((sum, att) => sum + (att.regular_hours || 0), 0);
        const overtime_hours = workerAttendances.reduce((sum, att) => sum + (att.overtime_hours || 0), 0);
        total_regular_hours += regular_hours;
        total_overtime_hours += overtime_hours;

        return {
          worker_id: dgw.worker_id,
          deployment_group_worker_id: dgw.id,
          regular_hours,
          overtime_hours
        };
      });

      // Create GroupTimesheet
      const timesheet = await prisma.groupTimesheet.create({
        data: {
          code,
          manpower_requirement_id: dg.manpower_requirement_id,
          deployment_group_id: dg.id,
          client_id: dg.client_id,
          contract_id: dg.contract_id,
          project_id: dg.project_id,
          period_start: new Date(targetStart),
          period_end: new Date(targetEnd),
          status: "PENDING_VERIFICATION",
          worker_count: dg.workers.length,
          total_regular_hours,
          total_overtime_hours,
          total_approved_regular_hours: total_regular_hours,
          total_approved_overtime_hours: total_overtime_hours,
          send_back_comment: notes || ""
        }
      });

      // Save workers logs
      for (const w of itemsToCreate) {
        await prisma.groupTimesheetWorker.create({
          data: {
            group_timesheet_id: timesheet.id,
            deployment_group_worker_id: w.deployment_group_worker_id,
            worker_id: w.worker_id,
            regular_hours: w.regular_hours,
            overtime_hours: w.overtime_hours,
            approved_regular_hours: w.regular_hours,
            approved_overtime_hours: w.overtime_hours,
            notes: "Aggregated from attendance logs"
          }
        });
      }

      res.status(201).json(timesheet);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to generate timesheet" });
    }
  };

  const handleUpdateTimesheet = async (req: any, res: any) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { status, approved_by, comments, workers } = req.body;
      const role = (req as any).user?.role as string;

      const ts = await prisma.groupTimesheet.findUnique({
        where: { id: req.params.id },
        include: { workers: { include: { worker: true, deployment_group_worker: true } }, deployment_group: true }
      });
      if (!ts) return res.status(404).json({ error: "Timesheet not found" });

      if (ts.status === "PROCESSED") {
        return res.status(409).json({
          error: "Processed timesheets are locked and cannot be modified or re-approved.",
          code: "TIMESHEET_ALREADY_PROCESSED"
        });
      }

      const lockedOutputs = await Promise.all([
        prisma.payrollReadyRecord.count({
          where: { group_timesheet_id: ts.id, status: { in: ["PROCESSED", "PAID"] } }
        }),
        prisma.invoiceReadyRecord.count({
          where: { group_timesheet_id: ts.id, status: { in: ["INVOICED", "PROCESSED"] } }
        })
      ]);
      if (lockedOutputs[0] > 0 || lockedOutputs[1] > 0) {
        return res.status(409).json({
          error: "Timesheet already has invoiced or payroll-processed downstream records and cannot be re-approved.",
          code: "DOWNSTREAM_OUTPUTS_LOCKED"
        });
      }

      const allowedApprovers = ["Admin", "System Admin", "MD / Executive Director", "HR / Payroll", "Manpower Manager", "Manager"];
      if (status === "APPROVED" && !allowedApprovers.includes(role)) {
        return res.status(403).json({ error: "Access denied: Only authorized roles can approve timesheets" });
      }

      // 1. If worker rows are provided for adjustments, update them first
      let final_approved_reg = ts.total_approved_regular_hours;
      let final_approved_ot = ts.total_approved_overtime_hours;

      if (workers && Array.isArray(workers)) {
        let total_reg = 0;
        let total_ot = 0;
        for (const w of workers) {
          const regHrs = parseFloat(w.approved_regular_hours);
          const otHrs = parseFloat(w.approved_overtime_hours);
          await prisma.groupTimesheetWorker.update({
            where: { id: w.id },
            data: {
              approved_regular_hours: isNaN(regHrs) ? 0 : regHrs,
              approved_overtime_hours: isNaN(otHrs) ? 0 : otHrs,
              notes: w.notes || "Adjusted during review"
            }
          });
          total_reg += isNaN(regHrs) ? 0 : regHrs;
          total_ot += isNaN(otHrs) ? 0 : otHrs;
        }
        final_approved_reg = total_reg;
        final_approved_ot = total_ot;
      }

      // 2. Perform main Timesheet status/comments update
      const updated = await prisma.groupTimesheet.update({
        where: { id: req.params.id },
        data: {
          status,
          approved_by: status === 'APPROVED' ? (approved_by || role || 'Manager') : null,
          approved_at: status === 'APPROVED' ? new Date() : null,
          send_back_comment: comments || null,
          total_approved_regular_hours: final_approved_reg,
          total_approved_overtime_hours: final_approved_ot
        }
      });

      // 3. If approved, trigger automatic creation of PayrollReadyRecord and InvoiceReadyRecord using the adjusted values
      if (status === "APPROVED") {
        // Query the refreshed list of workers with the updated/adjusted hours
        const refreshedWorkers = await prisma.groupTimesheetWorker.findMany({
          where: { group_timesheet_id: ts.id },
          include: { worker: true, deployment_group_worker: true }
        });

        for (const workerTs of refreshedWorkers) {
          const workerObj = workerTs.worker;
          const dgw = workerTs.deployment_group_worker;

          // Compute values
          const rateRegular = Number(workerObj.hourly_rate || 0);
          const rateOvertime = Number(workerObj.overtime_rate || 0);
          const payAmount = (workerTs.approved_regular_hours * rateRegular) + (workerTs.approved_overtime_hours * rateOvertime);

          // Delete only PENDING payroll ready records to prevent duplicates without touching processed records
          await prisma.payrollReadyRecord.deleteMany({
            where: { group_timesheet_worker_id: workerTs.id, status: "PENDING" }
          });

          // 1. Payroll Ready
          const prCode = await generateCode("PayrollReadyRecord", "payroll");
          await prisma.payrollReadyRecord.create({
            data: {
              code: prCode,
              manpower_requirement_id: ts.manpower_requirement_id,
              deployment_group_id: ts.deployment_group_id,
              group_timesheet_id: ts.id,
              group_timesheet_worker_id: workerTs.id,
              worker_id: workerTs.worker_id,
              normal_hours: workerTs.approved_regular_hours,
              overtime_hours: workerTs.approved_overtime_hours,
              hourly_cost_rate: rateRegular,
              overtime_cost_rate: rateOvertime,
              total_cost: payAmount,
              payroll_amount: payAmount,
              status: "PENDING",
              processing_status: "PENDING",
              period_start: ts.period_start,
              period_end: ts.period_end,
              source_module: "MANPOWER",
              source_type: "TIMESHEET",
              source_key: `${ts.code}-${workerObj.code}-PR`
            }
          });

          // 2. Invoice Ready (Billing to Client)
          const clientRateRegular = Number(dgw?.client_regular_rate || 0);
          const clientRateOvertime = Number(dgw?.client_overtime_rate || 0);
          const billingAmount = (workerTs.approved_regular_hours * clientRateRegular) + (workerTs.approved_overtime_hours * clientRateOvertime);

          // Delete only PENDING invoice ready records for this worker in this timesheet
          await prisma.invoiceReadyRecord.deleteMany({
            where: {
              group_timesheet_id: ts.id,
              worker_id: workerTs.worker_id,
              status: "PENDING"
            }
          });

          const invCode = await generateCode("InvoiceReadyRecord", "finance");
          await prisma.invoiceReadyRecord.create({
            data: {
              code: invCode,
              manpower_requirement_id: ts.manpower_requirement_id,
              deployment_group_id: ts.deployment_group_id,
              group_timesheet_id: ts.id,
              client_id: ts.client_id,
              clientId: ts.client_id,
              contract_id: ts.contract_id,
              contractId: ts.contract_id,
              project_id: ts.project_id,
              projectId: ts.project_id,
              worker_id: workerTs.worker_id,
              period_start: ts.period_start,
              period_end: ts.period_end,
              total_billable_hours: workerTs.approved_regular_hours + workerTs.approved_overtime_hours,
              billing_amount: billingAmount,
              total_billing: billingAmount,
              amount: billingAmount,
              vatAmount: Math.round(billingAmount * 0.15 * 100) / 100,
              totalAmount: Math.round(billingAmount * 1.15 * 100) / 100,
              status: "PENDING",
              source_module: "MANPOWER",
              sourceModule: "manpower",
              source_type: "TIMESHEET",
              sourceType: "timesheet",
              source_key: `${ts.code}-${workerObj.code}-INV`
            }
          });
        }
      }

      res.json(updated);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update timesheet" });
    }
  };

  // Register both base endpoints and group-timesheets aliases for optimal frontend-backend parity

  router.get("/timesheets", handleGetTimesheets);

  router.get("/group-timesheets", handleGetTimesheets);


  router.get("/group-timesheets/preview", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { deployment_group_id, start_date, end_date } = req.query;
      if (!deployment_group_id || !start_date || !end_date) {
        return res.status(400).json({ error: "Missing required query parameters" });
      }

      const dg = await prisma.deploymentGroup.findUnique({
        where: { id: deployment_group_id as string },
        include: { workers: { include: { worker: true } } }
      });
      if (!dg) return res.status(404).json({ error: "Deployment group not found" });

      const sDate = new Date(start_date as string);
      const eDate = new Date(end_date as string);
      if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) {
        return res.status(400).json({ error: "Invalid date format provided" });
      }
      sDate.setHours(0, 0, 0, 0);
      eDate.setHours(23, 59, 59, 999);

      const attendanceRecords = await prisma.attendance.findMany({
        where: {
          deployment_group_id: deployment_group_id as string,
          work_date: {
            gte: sDate,
            lte: eDate
          }
        }
      });

      const previewData = dg.workers.map(dgw => {
        const workerAttendances = attendanceRecords.filter(att => att.worker_id === dgw.worker_id);
        const regular_hours = workerAttendances.reduce((sum, att) => sum + (att.regular_hours || 0), 0);
        const overtime_hours = workerAttendances.reduce((sum, att) => sum + (att.overtime_hours || 0), 0);
        const client_rate = parseFloat(dgw.client_regular_rate?.toString() || "0");
        const client_ot_rate = parseFloat(dgw.client_overtime_rate?.toString() || "0");

        return {
          worker_id: dgw.worker_id,
          worker: dgw.worker || { first_name: "Unknown", last_name: "Worker", worker_code: "N/A" },
          trade: dgw.trade || dgw.worker?.trade || "Labourer",
          regular_hours,
          overtime_hours,
          estimated_billing: (regular_hours * client_rate) + (overtime_hours * client_ot_rate)
        };
      });

      res.json(previewData);
    } catch (e) {
      console.error("Error in timesheet preview generation:", e);
      res.status(500).json({ error: "Failed to generate timesheet preview" });
    }
  });


  router.get("/timesheets/:id", handleGetTimesheetDetail);

  router.get("/group-timesheets/:id", handleGetTimesheetDetail);


  router.post("/timesheets", handleCreateTimesheet);

  router.post("/group-timesheets", handleCreateTimesheet);


  router.put("/timesheets/:id", handleUpdateTimesheet);

  router.put("/group-timesheets/:id", handleUpdateTimesheet);

  router.put("/group-timesheets/:id/approve", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    // Treat as approval action
    req.body.status = "APPROVED";
    await handleUpdateTimesheet(req, res);
  });

  // --- REQUIREMENT WORKFLOW & TRANSITIONS ---

  router.post("/requirements/:id/submit", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status !== "DRAFT") {
        return res.status(400).json({ error: "Only DRAFT requirements can be submitted" });
      }
      if (!record.lines || record.lines.length === 0) {
        return res.status(400).json({ error: "At least one requirement line is required before submission" });
      }
      const updated = await prisma.manpowerRequirement.update({
        where: { id },
        data: {
          status: "PENDING_APPROVAL",
          submitted_by: role,
          submitted_at: new Date()
        }
      });
      await logAudit(
        "SUBMIT",
        "ManpowerRequirement",
        id,
        `Requirement submitted for approval by ${role}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to submit requirement" });
    }
  });


  router.post("/requirements/:id/approve", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status !== "PENDING_APPROVAL") {
        return res.status(400).json({ error: "Only PENDING_APPROVAL requirements can be approved" });
      }
      
      // Rule: Creator cannot approve own request
      if (record.requested_by === role || (role === "Admin" && record.requested_by === "Admin")) {
        if (role !== "System Admin" && role !== "MD / Executive Director") {
          return res.status(403).json({ error: "Request creator cannot approve their own requirement" });
        }
      }

      const updated = await prisma.manpowerRequirement.update({
        where: { id },
        data: {
          status: "APPROVED",
          approved_by: role,
          approved_at: new Date()
        }
      });
      await logAudit(
        "APPROVE",
        "ManpowerRequirement",
        id,
        `Requirement approved by ${role}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to approve requirement" });
    }
  });


  router.post("/requirements/:id/reject", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const { rejection_reason } = req.body;
      if (!rejection_reason) {
        return res.status(400).json({ error: "Rejection reason is required" });
      }
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      if (record.status !== "PENDING_APPROVAL") {
        return res.status(400).json({ error: "Only PENDING_APPROVAL requirements can be rejected" });
      }
      const updated = await prisma.manpowerRequirement.update({
        where: { id },
        data: {
          status: "REJECTED",
          rejected_by: role,
          rejected_at: new Date(),
          rejection_reason: rejection_reason
        }
      });
      await logAudit(
        "REJECT",
        "ManpowerRequirement",
        id,
        `Requirement rejected by ${role}. Reason: ${rejection_reason}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to reject requirement" });
    }
  });


  router.post("/requirements/:id/cancel", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const { cancellation_reason } = req.body;
      if (!cancellation_reason) {
        return res.status(400).json({ error: "Cancellation reason is required" });
      }
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });
      const updated = await prisma.manpowerRequirement.update({
        where: { id },
        data: {
          status: "CANCELLED",
          cancelled_by: role,
          cancelled_at: new Date(),
          cancellation_reason: cancellation_reason
        }
      });
      await logAudit(
        "CANCEL",
        "ManpowerRequirement",
        id,
        `Requirement cancelled by ${role}. Reason: ${cancellation_reason}`,
        role
      );
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to cancel requirement" });
    }
  });


  router.get("/requirements/:id/fulfilment", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: {
          lines: true,
          deployment_groups: {
            include: { workers: { include: { worker: true } } }
          }
        }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });

      const linesData = record.lines.map(line => {
        const reserved = line.reserved_quantity || 0;
        const assigned = line.assigned_quantity || 0;
        const mobilized = line.mobilized_quantity || 0;
        const active = line.active_quantity || 0;
        const remaining = Math.max(0, line.required_quantity - active);
        const fulfilmentPercentage = line.required_quantity > 0 ? (assigned / line.required_quantity) * 100 : 0;
        const mobilizationPercentage = line.required_quantity > 0 ? (mobilized / line.required_quantity) * 100 : 0;

        return {
          id: line.id,
          code: line.code,
          trade: line.trade,
          required: line.required_quantity,
          reserved,
          assigned,
          mobilized,
          active,
          remaining,
          fulfilmentPercentage,
          mobilizationPercentage
        };
      });

      res.json(maskEntity({
        requirement_id: record.id,
        code: record.code,
        status: record.status,
        lines: linesData
      }, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch fulfilment details" });
    }
  });



  router.get("/requirements/:id/workers", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await prisma.workerAssignment.findMany({
        where: { manpower_requirement_id: req.params.id },
        include: { worker: true, deployment_group: true }
      });
      res.json({ items: maskEntity(items, role) });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to load workers" });
    }
  });


  router.post("/requirements/:id/mobilization/bulk", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { id } = req.params;
      const { action, selectedIds } = req.body; 

      if (!action) return res.status(400).json({ error: "Missing action" });

      let whereClause: any = { worker_assignment: { manpower_requirement_id: id } };
      if (selectedIds && selectedIds.length > 0) {
        whereClause.id = { in: selectedIds };
      }
      if (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE") {
        // Only target non-deployed records to prevent double-incrementing line counts
        whereClause.status = { not: "DEPLOYED" };
      }

      const preTargets = (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE")
        ? await prisma.mobilizationRecord.findMany({
            where: whereClause,
            include: { worker_assignment: true }
          })
        : [];

      let dataToUpdate: any = {};
      if (action === "MARK_GATE_PASS") dataToUpdate.gate_pass_status = "COMPLETED";
      if (action === "MARK_TRANSPORT") dataToUpdate.transport_status = "COMPLETED";
      if (action === "MARK_SAFETY") dataToUpdate.safety_induction_status = "COMPLETED";
      if (action === "MARK_PPE") dataToUpdate.ppe_issue_status = "COMPLETED";
      if (action === "MARK_MEDICAL") dataToUpdate.medical_clearance_status = "COMPLETED";
      if (action === "MARK_SITE_ACCESS") dataToUpdate.site_access_status = "COMPLETED";
      if (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE") {
        dataToUpdate.status = "DEPLOYED";
        dataToUpdate.actual_mobilization_date = new Date();
      }

      await prisma.mobilizationRecord.updateMany({
        where: whereClause,
        data: dataToUpdate
      });

      // If mobilized, update worker assignments and requirement counts only for newly deployed records
      if (action === "MOBILIZE_SELECTED" || action === "MOBILIZE_ELIGIBLE") {
         for (const mob of preTargets) {
           if (mob.worker_assignment) {
             await prisma.workerAssignment.update({
               where: { id: mob.worker_assignment.id },
               data: { status: "MOBILIZED" }
             });
             
             await prisma.worker.update({
               where: { id: mob.worker_assignment.worker_id },
               data: { status: "MOBILIZED" }
             });

             if (mob.worker_assignment.manpower_requirement_line_id) {
               await prisma.manpowerRequirementLine.update({
                 where: { id: mob.worker_assignment.manpower_requirement_line_id },
                 data: { mobilized_quantity: { increment: 1 }, active_quantity: { increment: 1 } }
               });
             }
           }
         }
      }

      res.json({ success: true });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Failed to update mobilization" });
    }
  });
  router.get("/requirements/:id/mobilization", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await prisma.mobilizationRecord.findMany({
        where: { worker_assignment: { manpower_requirement_id: req.params.id } },
        include: { worker_assignment: { include: { worker: true, deployment_group: true } } }
      });
      res.json({ items });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to load mobilization records" });
    }
  });


  router.post("/requirements/:id/timesheets", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { id } = req.params;
      const { period_start, period_end, start_date, end_date, notes, workers_attendance, deployment_group_id } = req.body;
      const targetStart = period_start || start_date;
      const targetEnd = period_end || end_date;

      if (!targetStart || !targetEnd) {
        return res.status(400).json({ error: "Missing required timesheet fields" });
      }

      const requirement = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { 
           assignments: { 
             where: { status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED", "RESERVED"] } },
             include: { worker: true }
           } 
        }
      });

      if (!requirement) return res.status(404).json({ error: "Requirement not found" });

      let dg = deployment_group_id
        ? await prisma.deploymentGroup.findUnique({ where: { id: deployment_group_id } })
        : await prisma.deploymentGroup.findFirst({ where: { manpower_requirement_id: id } });

      if (!dg) {
        const dgCount = await prisma.deploymentGroup.count();
        dg = await prisma.deploymentGroup.create({
          data: {
            code: `DG-${String(dgCount + 1).padStart(4, "0")}`,
            manpower_requirement_id: id,
            name: `Deployment Group for ${requirement.code}`,
            client_id: requirement.client_id,
            contract_id: requirement.contract_id,
            project_id: requirement.project_id,
            site_location: requirement.site_location,
            shift_type: requirement.shift_type,
            start_date: requirement.required_start_date || new Date(),
            status: "ACTIVE",
            created_by: "Admin"
          }
        });
      }

      const count = await prisma.groupTimesheet.count();
      const code = `TS-${String(count + 1).padStart(4, '0')}`;

      const sDate = new Date(targetStart);
      const eDate = new Date(targetEnd);
      if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) {
        return res.status(400).json({ error: "Invalid date format provided" });
      }
      sDate.setHours(0, 0, 0, 0);
      eDate.setHours(23, 59, 59, 999);

      const existingDgWorkers = await prisma.deploymentGroupWorker.findMany({
        where: { deployment_group_id: dg.id }
      });
      const dgwByWorkerId = new Map(existingDgWorkers.map((w: any) => [w.worker_id, w]));

      let total_regular_hours = 0;
      let total_overtime_hours = 0;

      const itemsToCreate = requirement.assignments.map(asg => {
        const explicit = workers_attendance?.find((w: any) => w.worker_id === asg.worker_id);
        const regular_hours = explicit ? Number(explicit.regular_hours || 0) : 8 * 22;
        const overtime_hours = explicit ? Number(explicit.overtime_hours || 0) : 0;
        const matchedDgw = dgwByWorkerId.get(asg.worker_id);
        
        total_regular_hours += regular_hours;
        total_overtime_hours += overtime_hours;

        return {
          worker_id: asg.worker_id,
          deployment_group_worker_id: matchedDgw?.id || null,
          regular_hours,
          overtime_hours,
          holiday_hours: explicit ? Number(explicit.holiday_hours || 0) : 0,
          absence_hours: explicit ? Number(explicit.absence_hours || 0) : 0,
          leave_hours: explicit ? Number(explicit.leave_hours || 0) : 0,
          approved_regular_hours: regular_hours,
          approved_overtime_hours: overtime_hours
        };
      });

      const timesheet = await prisma.groupTimesheet.create({
        data: {
          code,
          manpower_requirement_id: id,
          deployment_group_id: dg.id,
          client_id: requirement.client_id,
          contract_id: requirement.contract_id,
          project_id: requirement.project_id,
          period_start: sDate,
          period_end: eDate,
          status: "PENDING_VERIFICATION",
          worker_count: itemsToCreate.length,
          total_regular_hours,
          total_overtime_hours,
          total_approved_regular_hours: total_regular_hours,
          total_approved_overtime_hours: total_overtime_hours,
          send_back_comment: notes || "",
          workers: {
            create: itemsToCreate
          }
        },
        include: { workers: { include: { worker: true } }, deployment_group: true }
      });

      res.status(201).json({ message: "Timesheet created successfully", timesheet });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Failed to create timesheet" });
    }
  });
  router.get("/requirements/:id/timesheets", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await prisma.groupTimesheet.findMany({
        where: {
          OR: [
            { manpower_requirement_id: req.params.id },
            { deployment_group: { manpower_requirement_id: req.params.id } }
          ]
        },
        include: { deployment_group: true, workers: { include: { worker: true } } },
        orderBy: { created_at: "desc" }
      });
      res.json({ items: maskEntity(items, role) });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to load timesheets" });
    }
  });

  router.get("/requirements/:id/matching", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });

      const requestedTrades = record.lines.map(l => l.trade);
      
      const matchingWorkers = await prisma.worker.findMany({
        where: {
          trade: { in: requestedTrades },
          status: { in: ["ACTIVE", "STANDBY", "AVAILABLE"] }
        }
      });

      res.json(maskEntity(matchingWorkers, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch matching workers" });
    }
  });


  router.get("/requirements/:id/deployment-groups", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const groups = await prisma.deploymentGroup.findMany({
        where: { manpower_requirement_id: id },
        include: { workers: { include: { worker: true } } }
      });
      res.json(maskEntity(groups, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch linked deployment groups" });
    }
  });


  // SINGLE-PAGE REGISTRATION WORKFLOW
  router.post("/requirements/:id/workers/register", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { id } = req.params;
      let workersToRegister = req.body.workers || [req.body]; // support bulk or single

      const requirement = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });

      if (!requirement) {
        return res.status(404).json({ error: "Requirement not found" });
      }

      const results = { submitted: workersToRegister.length, success: 0, reused: 0, blocked: 0, errors: [] as any[] };
      const createdAssignments = [];

      for (const workerData of workersToRegister) {
        try {
          await prisma.$transaction(async (tx) => {
            // Find existing worker by unique identifiers if provided
            let worker = null;
            const idNumber = workerData.iqama_number || workerData.national_id;
            if (idNumber || workerData.passport_number) {
              const orConditions = [];
              if (idNumber) orConditions.push({ iqama_number: idNumber });
              if (workerData.passport_number) orConditions.push({ passport_number: workerData.passport_number });

              if (orConditions.length > 0) {
                worker = await tx.worker.findFirst({
                  where: { OR: orConditions }
                });
              }
            }

            let reused = false;
            if (worker) {
              // Check if worker is already active on another requirement
              const activeAssignments = await tx.workerAssignment.findMany({
                where: {
                  worker_id: worker.id,
                  status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] }
                }
              });

              if (activeAssignments.length > 0) {
                // Block assignment
                results.blocked++;
                results.errors.push({ worker: workerData.full_name || "Unknown", reason: "Worker already assigned and active on another requirement." });
                return; // skip to next worker in loop by returning from transaction callback
              }
              reused = true;
            } else {
              // Create new worker
              const workerCode = await generateCode("WRK", "manpower", undefined, tx);
              worker = await tx.worker.create({
                data: {
                  code: workerCode,
                  full_name: workerData.full_name,
                  first_name: workerData.full_name.split(" ")[0] || "Unknown",
                  last_name: workerData.full_name.split(" ").slice(1).join(" ") || "Unknown",
                  trade: workerData.trade || "General Laborer",
                  job_title: workerData.job_title || workerData.trade || "Worker",
                  nationality: workerData.nationality || "Unknown",
                  iqama_number: idNumber || null,
                  passport_number: workerData.passport_number || null,
                  phone: workerData.mobile_number || workerData.phone || null,
                  base_salary: workerData.basic_salary || workerData.base_salary || 0,
                  hourly_rate: workerData.hourly_rate || 0,
                  overtime_rate: workerData.overtime_rate || 0,
                  housing_allowance: workerData.housing_allowance || workerData.accommodation_allowance || 0,
                  transportation_allowance: workerData.transportation_allowance || 0,
                  other_allowances: Number(workerData.other_allowances || 0) + Number(workerData.food_allowance || 0),
                  status: "AVAILABLE",
                  notes: workerData.employee_number ? `Employee #${workerData.employee_number}` : null
                }
              });
            }

            // Find matching requirement line
            let reqLine = requirement.lines.find(l => l.trade === worker?.trade || l.job_title === worker?.trade);
            if (!reqLine && workerData.line_id) {
              reqLine = requirement.lines.find(l => l.id === workerData.line_id);
            }
            if (!reqLine && requirement.lines.length > 0) {
              reqLine = requirement.lines[0]; // fallback to first line if single trade req
            }

            if (!reqLine || !worker) {
              throw new Error("Could not match worker trade to requirement line");
            }

            // Create Worker Assignment
            const assignmentCode = await generateCode("WAS", "manpower", undefined, tx);
            const assignment = await tx.workerAssignment.create({
              data: {
                code: assignmentCode,
                manpower_requirement_id: requirement.id,
                manpower_requirement_line_id: reqLine.id,
                worker_id: worker.id,
                client_id: requirement.client_id,
                clientId: requirement.client_id,
                contract_id: requirement.contract_id,
                contractId: requirement.contract_id,
                project_id: requirement.project_id,
                projectId: requirement.project_id,
                status: "RESERVED",
                start_date: new Date(),
              }
            });

            // Update Requirement Line counts
            await tx.manpowerRequirementLine.update({
              where: { id: reqLine.id },
              data: {
                reserved_quantity: { increment: 1 },
                assigned_quantity: { increment: 1 },
                remaining_quantity: { decrement: 1 },
              }
            });

            // Update Worker Status
            await tx.worker.update({
              where: { id: worker.id },
              data: { status: "RESERVED" }
            });

            // Audit using tx inside transaction
            await tx.auditLog.create({ 
              data: { 
                code: "AUDIT-" + Date.now() + "-" + Math.floor(Math.random()*10000), 
                action: "REGISTER_WORKER", 
                entity: "MANPOWER_REQUIREMENT", 
                entityId: requirement.id, 
                details: `Registered and assigned ${worker.full_name} (${worker.code}) (Reused: ${reused})` 
              } 
            });

            createdAssignments.push(assignment);
            results.success++;
            if (reused) results.reused++;

          }, { timeout: 20000, maxWait: 10000 }); // end transaction
        } catch (err: any) {
          results.errors.push({ worker: workerData.full_name || "Unknown", reason: err.message });
        }
      }

      // Final recalculation of percentages for requirement lines
      for (const line of requirement.lines) {
        const updatedLine = await prisma.manpowerRequirementLine.findUnique({ where: { id: line.id } });
        if (updatedLine && updatedLine.required_quantity > 0) {
          const fulfilment_percentage = (updatedLine.assigned_quantity / updatedLine.required_quantity) * 100;
          await prisma.manpowerRequirementLine.update({
            where: { id: line.id },
            data: { fulfilment_percentage }
          });
        }
      }

      res.json(results);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Failed to register workers" });
    }
  });
  router.post("/requirements/:id/workers/reserve", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const { worker_ids } = req.body;
      if (!Array.isArray(worker_ids)) {
        return res.status(400).json({ error: "Invalid worker list" });
      }

      await prisma.worker.updateMany({
        where: { id: { in: worker_ids } },
        data: { status: "STANDBY" }
      });

      const reqRecord = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (reqRecord) {
        for (const line of reqRecord.lines) {
          const matchedCount = await prisma.worker.count({
            where: {
              id: { in: worker_ids },
              trade: line.trade
            }
          });
          if (matchedCount > 0) {
            await prisma.manpowerRequirementLine.update({
              where: { id: line.id },
              data: {
                reserved_quantity: { increment: matchedCount }
              }
            });
          }
        }
      }

      res.json({ success: true, message: `Successfully reserved ${worker_ids.length} workers` });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to reserve workers" });
    }
  });


  router.post("/requirements/:id/workers/bulk-match", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      const record = await prisma.manpowerRequirement.findUnique({
        where: { id },
        include: { lines: true }
      });
      if (!record) return res.status(404).json({ error: "Requirement not found" });

      const results = [];
      for (const line of record.lines) {
        const available = await prisma.worker.findMany({
          where: {
            trade: line.trade,
            status: { in: ["ACTIVE", "AVAILABLE", "STANDBY"] }
          },
          take: line.required_quantity
        });
        results.push({
          line_id: line.id,
          trade: line.trade,
          required: line.required_quantity,
          matched: available.map(w => ({ id: w.id, code: w.code, full_name: w.full_name }))
        });
      }
      res.json(maskEntity(results, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to perform bulk matching" });
    }
  });


  router.post("/requirements/:id/deployment-groups", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const id = req.params.id;
      const role = (req as any).user?.role as string;
      req.body.manpower_requirement_id = id;
      const count = await prisma.deploymentGroup.count();
      req.body.code = `DG-${String(count + 1).padStart(4, '0')}`;
      const requirement = await prisma.manpowerRequirement.findUnique({
        where: { id }
      });
      if (!requirement) {
        return res.status(404).json({ error: "Manpower Requirement not found" });
      }
      const newGroup = await prisma.deploymentGroup.create({
        data: {
          code: req.body.code,
          manpower_requirement_id: requirement.id,
          name: req.body.name || `Deployment Group for ${requirement.code}`,
          client_id: requirement.client_id,
          contract_id: requirement.contract_id,
          project_id: requirement.project_id,
          site_location: req.body.site_location || requirement.site_location,
          supervisor_id: req.body.supervisor_id,
          coordinator_id: req.body.coordinator_id,
          shift_type: req.body.shift_type || requirement.shift_type,
          standard_hours_per_day: req.body.standard_hours_per_day ? parseFloat(req.body.standard_hours_per_day) : requirement.standard_hours_per_day,
          standard_days_per_week: req.body.standard_days_per_week ? parseInt(req.body.standard_days_per_week) : requirement.standard_days_per_week,
          start_date: req.body.start_date ? new Date(req.body.start_date) : new Date(),
          planned_end_date: req.body.planned_end_date ? new Date(req.body.planned_end_date) : null,
          status: req.body.status || "DRAFT",
          created_by: req.body.created_by || "Admin",
          notes: req.body.notes
        }
      });
      res.status(201).json(maskEntity(newGroup, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to create deployment group via alias" });
    }
  });

  // --- DEPLOYMENT GROUP LIFECYCLE & ASSIGNMENTS ---

  const handleBulkAddGroupWorkers = async (req: any, res: any) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const workerIds = req.body.worker_ids || req.body.workerIds || req.body.workers;
      if (!Array.isArray(workerIds)) return res.status(400).json({ error: "Invalid worker list" });

      const dg = await prisma.deploymentGroup.findUnique({
        where: { id: dgId }
      });
      if (!dg) return res.status(404).json({ error: "Deployment group not found" });

      await assignWorkersToGroup(dgId, workerIds);

      res.json({ success: true, count: workerIds.length });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to bulk add workers" });
    }
  };

  router.post("/deployment-groups/:id/workers/bulk-add", handleBulkAddGroupWorkers);
  router.post("/deployment-groups/:id/workers", handleBulkAddGroupWorkers);


  router.post("/deployment-groups/:id/workers/bulk-remove", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const { worker_ids } = req.body;
      if (!Array.isArray(worker_ids)) return res.status(400).json({ error: "Invalid worker list" });

      await prisma.deploymentGroupWorker.updateMany({
        where: {
          deployment_group_id: dgId,
          worker_id: { in: worker_ids }
        },
        data: {
          status: "INACTIVE"
        }
      });

      await prisma.workerAssignment.updateMany({
        where: {
          deployment_group_id: dgId,
          worker_id: { in: worker_ids }
        },
        data: {
          status: "INACTIVE"
        }
      });

      res.json({ success: true, count: worker_ids.length });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to bulk remove workers" });
    }
  });


  router.post("/deployment-groups/:id/workers/:workerId/replace", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const originalWorkerId = req.params.workerId;
      const { replacement_worker_id, reason } = req.body;
      if (!replacement_worker_id) {
        return res.status(400).json({ error: "Replacement worker ID is required" });
      }

      const originalDgw = await prisma.deploymentGroupWorker.findFirst({
        where: {
          deployment_group_id: dgId,
          worker_id: originalWorkerId,
          status: "ACTIVE"
        }
      });
      if (!originalDgw) {
        return res.status(404).json({ error: "Original active worker not found in deployment group" });
      }

      await prisma.deploymentGroupWorker.update({
        where: { id: originalDgw.id },
        data: {
          status: "REPLACED",
          released_at: new Date(),
          release_reason: reason || "Replaced by other worker",
          replaced_by_worker_id: replacement_worker_id
        }
      });

      const replacementWorker = await prisma.worker.findUnique({ where: { id: replacement_worker_id } });
      const dgwCode = `DGW-${String(await prisma.deploymentGroupWorker.count() + 1).padStart(4, '0')}`;
      
      await prisma.deploymentGroupWorker.create({
        data: {
          code: dgwCode,
          deployment_group_id: dgId,
          worker_id: replacement_worker_id,
          manpower_requirement_id: originalDgw.manpower_requirement_id,
          manpower_requirement_line_id: originalDgw.manpower_requirement_line_id,
          worker_assignment_id: originalDgw.worker_assignment_id,
          trade: replacementWorker?.trade || originalDgw.trade,
          job_title: replacementWorker?.job_title || originalDgw.job_title,
          client_regular_rate: originalDgw.client_regular_rate,
          client_overtime_rate: originalDgw.client_overtime_rate,
          start_date: new Date(),
          status: "ACTIVE",
          replacement_for_worker_id: originalWorkerId,
          added_by: "Admin"
        }
      });

      res.json({ success: true, message: "Worker replaced successfully in deployment group" });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to replace worker" });
    }
  });


  router.post("/deployment-groups/:id/mobilize", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const role = (req as any).user?.role as string;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: { status: "PENDING_MOBILIZATION" }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update status to mobilization" });
    }
  });


  router.post("/deployment-groups/:id/activate", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const role = (req as any).user?.role as string;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: {
          status: "ACTIVE",
          activated_at: new Date(),
          activated_by: "Admin"
        }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to activate deployment group" });
    }
  });


  router.post("/deployment-groups/:id/pause", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const role = (req as any).user?.role as string;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: { status: "PAUSED" }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to pause deployment group" });
    }
  });


  router.post("/deployment-groups/:id/release", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const role = (req as any).user?.role as string;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: { status: "RELEASED" }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to release deployment group" });
    }
  });


  router.post("/deployment-groups/:id/complete", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const role = (req as any).user?.role as string;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: {
          status: "COMPLETED",
          completed_at: new Date(),
          completed_by: role || "Admin"
        }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to complete deployment group" });
    }
  });

  router.post("/deployment-groups/:id/dispatch", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: {
          status: "ACTIVE",
          activated_at: new Date(),
          activated_by: role || "Admin"
        }
      });
      await prisma.workerAssignment.updateMany({
        where: { deployment_group_id: dgId },
        data: { status: "ACTIVE" }
      });
      await prisma.mobilizationRecord.updateMany({
        where: { deployment_group_id: dgId },
        data: { status: "DEPLOYED", actual_mobilization_date: new Date() }
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to dispatch deployment group" });
    }
  });

  router.post("/deployment-groups/:id/demobilize", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "manpower", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const dgId = req.params.id;
      const updated = await prisma.deploymentGroup.update({
        where: { id: dgId },
        data: {
          status: "COMPLETED",
          completed_at: new Date(),
          completed_by: role || "Admin"
        }
      });
      const groupAssignments = await prisma.workerAssignment.findMany({
        where: { deployment_group_id: dgId },
        select: { worker_id: true }
      });
      await prisma.workerAssignment.updateMany({
        where: { deployment_group_id: dgId },
        data: { status: "COMPLETED", end_date: new Date() }
      });
      await prisma.deploymentGroupWorker.updateMany({
        where: { deployment_group_id: dgId },
        data: { status: "RELEASED", released_at: new Date() }
      });
      const workerIds = Array.from(new Set(groupAssignments.map(a => a.worker_id)));
      for (const workerId of workerIds) {
        const otherActive = await prisma.workerAssignment.count({
          where: { worker_id: workerId, status: { in: ["ACTIVE", "MOBILIZED", "DEPLOYED"] } }
        });
        if (otherActive === 0) {
          await prisma.worker.update({
            where: { id: workerId },
            data: { status: "AVAILABLE" }
          }).catch(() => {});
        }
      }
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to demobilize deployment group" });
    }
  });

  // --- OUTPUT READY TABLES ---

  router.get("/outputs/payroll", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "view") && !hasPermission(role, "manpower", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const where: any = search ? {
        OR: [
          { code: { contains: search } },
          { worker: { full_name: { contains: search } } },
          { worker: { first_name: { contains: search } } },
          { worker: { last_name: { contains: search } } },
          { worker: { code: { contains: search } } },
          { deployment_group: { name: { contains: search } } },
          { deployment_group: { code: { contains: search } } }
        ]
      } : {};

      const [records, total] = await Promise.all([
        prisma.payrollReadyRecord.findMany({
          where,
          orderBy: { period_start: 'desc' },
          include: { worker: true, deployment_group: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.payrollReadyRecord.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch payroll ready records" });
    }
  });


  router.post("/outputs/payroll/process", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "payroll", "edit") && !hasPermission(role, "manpower", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { record_ids } = req.body;
      if (!Array.isArray(record_ids)) return res.status(400).json({ error: "Invalid record list" });

      await prisma.payrollReadyRecord.updateMany({
        where: { id: { in: record_ids } },
        data: { status: "PROCESSED", processing_status: "PROCESSED" }
      });
      res.json({ success: true, message: `${record_ids.length} payroll records processed successfully.` });
    } catch (e) {
      res.status(500).json({ error: "Failed to process payroll ready records" });
    }
  });


  router.get("/outputs/invoice", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "view") && !hasPermission(role, "manpower", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const page = parseInt(req.query.page as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 25;
      const search = (req.query.search as string || "").trim();

      const baseWhere = {
        OR: [
          { source_module: "MANPOWER" },
          { sourceModule: "manpower" }
        ]
      };

      const where: any = search ? {
        AND: [
          baseWhere,
          {
            OR: [
              { code: { contains: search } },
              { client: { name: { contains: search } } },
              { deployment_group: { name: { contains: search } } },
              { deployment_group: { code: { contains: search } } },
              { worker: { first_name: { contains: search } } },
              { worker: { last_name: { contains: search } } }
            ]
          }
        ]
      } : baseWhere;

      const [records, total] = await Promise.all([
        prisma.invoiceReadyRecord.findMany({
          where,
          orderBy: { period_start: 'desc' },
          include: { client: true, deployment_group: true, worker: true },
          skip: (page - 1) * pageSize,
          take: pageSize
        }),
        prisma.invoiceReadyRecord.count({ where })
      ]);
      res.json({ items: maskEntity(records, role), total, page, pageSize });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch invoice ready records" });
    }
  });


  router.post("/outputs/invoice/process", async (req, res) => {

    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { record_ids } = req.body;
      if (!Array.isArray(record_ids)) return res.status(400).json({ error: "Invalid record list" });

      await prisma.invoiceReadyRecord.updateMany({
        where: { id: { in: record_ids } },
        data: { status: "PROCESSED" }
      });
      res.json({ success: true, message: `${record_ids.length} invoice records processed successfully.` });
    } catch (e) {
      res.status(500).json({ error: "Failed to process invoice ready records" });
    }
  });

  // (End of Manpower Routes)


  // --- Admin/User Endpoints ---

export default router;
