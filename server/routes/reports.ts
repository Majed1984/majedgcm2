import { createReportReader } from "../services/report-budget";
import express from "express";
import { prisma, hasPermission, shouldMask, maskEntity, logAudit, canAccessExecutiveDashboard } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generateReportHtml, ReportPdfTemplateData } from "../lib/templates/reportPdfTemplate";
import { sanitizeAuditLogsForRole } from "./audit";

const router = express.Router();
const reportRows = createReportReader();

// Helper to format currency values or mask them
function formatCurrency(val: number | null | undefined, masked: boolean): string {
  if (masked) return "Restricted";
  if (val === null || val === undefined) return "SAR 0.00";
  return `SAR ${Number(val).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// 1. Export History (Must be defined before parameterized routes to avoid shadowing)
router.get("/export-history", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const logs = await reportRows("auditLog", {
      where: { action: "export_report" },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json(sanitizeAuditLogsForRole(logs, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(500).json({ error: "Failed to fetch export history" });
  }
});

// Helper to fetch and aggregate project reporting data
async function getProjectsReportData(role: string, filters: any = {}) {
  const maskFinance = shouldMask(role, "finance_totals");
  const maskProcurement = shouldMask(role, "procurement_costs");
  const maskProjects = shouldMask(role, "projects");

  const shouldMaskFinancials = maskFinance || maskProjects;
  const shouldMaskCosts = maskProcurement || maskProjects;

  const whereClause: any = {};
  if (filters.status && filters.status !== "ALL") {
    whereClause.status = filters.status;
  }
  if (filters.clientId) {
    whereClause.clientId = filters.clientId;
  }
  if (filters.projectId) {
    whereClause.id = filters.projectId;
  }

  const projectCount = await prisma.project.count({where:whereClause});
  if(projectCount>1000)throw Object.assign(new Error('Narrow the project report by client, status or project. The interactive reporting limit is 1,000 projects; no partial totals were returned.'),{httpStatus:413});
  const [invoiceCount,readyCount]=await Promise.all([prisma.financeInvoice.count({where:{request:{project:whereClause}}}),prisma.invoiceReadyRecord.count({where:{Project:whereClause}})]);
  if(invoiceCount+readyCount>10000)throw Object.assign(new Error('Narrow the project report. The interactive billing limit is 10,000 records; no partial totals were returned.'),{httpStatus:413});
  const detail=filters.includeDetails===true && Boolean(filters.projectId);
  if(detail){
    const [costs,audits,milestones]=await Promise.all([prisma.projectCost.count({where:{projectId:filters.projectId}}),prisma.projectAudit.count({where:{projectId:filters.projectId}}),prisma.milestone.count({where:{projectId:filters.projectId}})]);
    if(Math.max(costs,audits,milestones)>5000)throw Object.assign(new Error('This project exceeds the 5,000-row interactive detail export limit. Use an approved paged archive export.'),{httpStatus:413});
  }
  const projects = await reportRows("project", {
    where: whereClause,
    include: {
      client: true,
      milestones: detail ? true : {select:{status:true}},
      costs: detail,
      audits: detail,
      invoiceRequests: {
        include: {
          invoices: {select:{amount:true,status:true,code:true,createdAt:true}},
        },
      },
      InvoiceReadyRecord: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const rawContractSum = projects.reduce((acc, p) => acc + (p.contractValue || 0), 0);
  const rawEstCostSum = projects.reduce((acc, p) => acc + (p.estimatedCost || 0), 0);
  const rawActCostSum = projects.reduce((acc, p) => acc + (p.actualCost || 0), 0);

  let rawBilledSum = 0;
  projects.forEach((p) => {
    p.invoiceRequests.forEach((req) => {
      req.invoices.forEach((inv) => {
        if (inv.status !== "CANCELLED") {
          rawBilledSum += inv.amount;
        }
      });
    });
    // Include only pending/ready un-invoiced IRRs to prevent double-counting already invoiced amounts
    p.InvoiceReadyRecord.forEach((irr) => {
      if (irr.status === "PENDING" || irr.status === "READY") {
        rawBilledSum += (irr.amount || 0);
      }
    });
  });

  const projectItems = projects.map((p) => {
    // Calculate milestone completion rate
    const totalMilestones = p.milestones.length;
    const completedMilestones = p.milestones.filter(
      (m) => m.status === "COMPLETED" || m.status === "APPROVED"
    ).length;
    const milestoneRate = totalMilestones > 0
      ? Number(((completedMilestones / totalMilestones) * 100).toFixed(1))
      : (p.progress || 0);

    // Calculate billing totals from issued invoices + un-invoiced ready records (no double-counting)
    let billedAmount = 0;
    p.invoiceRequests.forEach((req) => {
      req.invoices.forEach((inv) => {
        if (inv.status !== "CANCELLED") {
          billedAmount += inv.amount;
        }
      });
    });
    p.InvoiceReadyRecord.forEach((irr) => {
      if (irr.status === "PENDING" || irr.status === "READY") {
        billedAmount += (irr.amount || 0);
      }
    });

    const costVariance = p.actualCost - p.estimatedCost;

    return {
      id: p.id,
      code: p.code,
      title: p.title,
      clientId: p.clientId,
      clientName: p.client?.name || "Unassigned",
      status: p.status,
      priority: p.priority,
      startDate: p.startDate || "N/A",
      targetEndDate: p.targetEndDate || "N/A",
      progress: p.progress,
      contractValue: shouldMaskFinancials ? "Restricted" : p.contractValue,
      contractValueFormatted: formatCurrency(p.contractValue, shouldMaskFinancials),
      estimatedCost: shouldMaskCosts ? "Restricted" : p.estimatedCost,
      estimatedCostFormatted: formatCurrency(p.estimatedCost, shouldMaskCosts),
      actualCost: shouldMaskCosts ? "Restricted" : p.actualCost,
      actualCostFormatted: formatCurrency(p.actualCost, shouldMaskCosts),
      costVariance: shouldMaskCosts ? "Restricted" : costVariance,
      costVarianceFormatted: formatCurrency(costVariance, shouldMaskCosts),
      milestonesCount: totalMilestones,
      completedMilestonesCount: completedMilestones,
      milestoneCompletionRate: milestoneRate,
      totalBilled: shouldMaskFinancials ? "Restricted" : billedAmount,
      totalBilledFormatted: formatCurrency(billedAmount, shouldMaskFinancials),
      projectManager: p.projectManager || "Unassigned",
      site: p.site || "N/A",
      createdAt: p.createdAt,
      rawProject: (shouldMaskFinancials || shouldMaskCosts) ? maskEntity(p, role) : p,
    };
  });

  // Calculate aggregated summaries
  const totalProjects = projectItems.length;
  const activeProjects = projectItems.filter(
    (p) => p.status === "ACTIVE" || p.status === "IN_PROGRESS"
  ).length;

  const avgMilestoneCompletion = totalProjects > 0
    ? Number((projectItems.reduce((acc, p) => acc + p.milestoneCompletionRate, 0) / totalProjects).toFixed(1))
    : 0;

  const statusBreakdown: Record<string, number> = {};
  projectItems.forEach((p) => {
    statusBreakdown[p.status] = (statusBreakdown[p.status] || 0) + 1;
  });

  return {
    summary: {
      totalProjects,
      activeProjects,
      totalContractValue: shouldMaskFinancials ? "Restricted" : rawContractSum,
      totalContractValueFormatted: formatCurrency(rawContractSum, shouldMaskFinancials),
      totalEstimatedCost: shouldMaskCosts ? "Restricted" : rawEstCostSum,
      totalEstimatedCostFormatted: formatCurrency(rawEstCostSum, shouldMaskCosts),
      totalActualCost: shouldMaskCosts ? "Restricted" : rawActCostSum,
      totalActualCostFormatted: formatCurrency(rawActCostSum, shouldMaskCosts),
      totalBilled: shouldMaskFinancials ? "Restricted" : rawBilledSum,
      totalBilledFormatted: formatCurrency(rawBilledSum, shouldMaskFinancials),
      averageMilestoneCompletion: avgMilestoneCompletion,
      statusBreakdown,
    },
    projects: projectItems,
  };
}

// 2. Dedicated GET /api/reports/projects
router.get("/projects", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "reports", "view") && !hasPermission(role, "projects", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { status, clientId, projectId } = req.query;
    const report = await getProjectsReportData(role, { status, clientId, projectId });

    res.json({
      reportType: "projects",
      generatedAt: new Date(),
      summary: report.summary,
      data: report.projects.map((p) => {
        const { rawProject, ...cleanItem } = p;
        return cleanItem;
      }),
    });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "Failed to generate projects report" });
  }
});

// 3. Generalized GET /:reportType
router.get("/:reportType", async (req, res) => {
  try {
    const reportRows = createReportReader(req.query);
    const role = (req as any).user?.role as string;
    const reportType = req.params.reportType;

    if (
      !hasPermission(role, "reports", "view") &&
      !hasPermission(role, reportType, "view") &&
      !hasPermission(role, "manpower", "view") &&
      !hasPermission(role, "projects", "view")
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const maskFinance = shouldMask(role, "finance_totals");
    const maskPayroll = shouldMask(role, "payroll_salaries");
    const maskProcurement = shouldMask(role, "procurement_costs");
    const maskFleet = shouldMask(role, "fleet_rates");

    // Workstream 3: Enforce module & financial/salary/procurement clearance on JSON report endpoints
    if (reportType === "payroll") {
      if (!hasPermission(role, "payroll", "view") || maskPayroll) {
        return res.status(403).json({ error: "Access denied: Insufficient salary/payroll clearance to view payroll report." });
      }
    }
    if (reportType === "finance" || reportType === "financial") {
      if (!hasPermission(role, "finance", "view") || maskFinance) {
        return res.status(403).json({ error: "Access denied: Insufficient financial clearance to view financial report." });
      }
    }
    if (reportType === "procurement") {
      if (!hasPermission(role, "procurement", "view") || maskProcurement) {
        return res.status(403).json({ error: "Access denied: Insufficient procurement clearance to view procurement report." });
      }
    }
    if ((reportType === "commercial" || reportType === "contracts") && !hasPermission(role, "contracts", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied: Contracts permission required." });
    }
    if (reportType === "crm" && !hasPermission(role, "crm", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied: CRM permission required." });
    }
    if (reportType === "fleet" && !hasPermission(role, "fleet", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied: Fleet permission required." });
    }
    if (reportType === "materials" && !hasPermission(role, "materials", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied: Materials permission required." });
    }
    if (reportType === "manpower" && !hasPermission(role, "manpower", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied: Manpower permission required." });
    }
    if (reportType === "projects" && !hasPermission(role, "projects", "view") && !hasPermission(role, "reports", "view")) {
      return res.status(403).json({ error: "Access denied: Projects permission required." });
    }

    if (reportType === "projects") {
      const report = await getProjectsReportData(role, req.query);
      return res.json({
        reportType: "projects",
        generatedAt: new Date(),
        summary: report.summary,
        data: report.projects.map((p) => {
          const { rawProject, ...cleanItem } = p;
          return cleanItem;
        }),
      });
    }

    let reportData: any = [];

    if (reportType === "commercial" || reportType === "contracts" || reportType === "crm") {
      const [proposals, contracts] = await Promise.all([
        reportRows("proposal", { include: { client: true, rfq: true } }),
        reportRows("contract", { include: { client: true } })
      ]);
      reportData = {
        proposals: proposals.map(p => ({
          id: p.id,
          code: p.code,
          title: p.title,
          client: p.client?.name || "N/A",
          value: maskFinance ? "Restricted" : p.value,
          status: p.status,
          date: p.createdAt
        })),
        contracts: contracts.map(c => ({
          id: c.id,
          code: c.code,
          title: c.title,
          client: c.client?.name || "N/A",
          value: maskFinance ? "Restricted" : c.value,
          type: c.type,
          status: c.status,
          date: c.createdAt
        }))
      };
    } else if (reportType === "finance" || reportType === "financial") {
      const invoices = await reportRows("financeInvoice", { include: { client: true } });
      reportData = invoices.map((inv) => ({
        id: inv.id,
        code: inv.code,
        client: inv.client?.name || "N/A",
        amount: maskFinance ? "Restricted" : inv.amount,
        status: inv.status,
        date: inv.createdAt,
      }));
    } else if (reportType === "payroll") {
      const slips = await reportRows("payslip", { include: { worker: true } });
      reportData = slips.map((s) => ({
        id: s.id,
        code: s.code,
        employee: s.worker?.full_name || "N/A",
        role: s.worker?.job_title || "N/A",
        netSalary: maskPayroll ? "Restricted" : s.netSalary,
        status: s.status,
        date: s.createdAt,
      }));
    } else if (reportType === "procurement") {
      const pos = await reportRows("purchaseOrder", );
      reportData = pos.map((p) => ({
        id: p.id,
        code: p.code,
        supplier: p.supplierName,
        total: maskProcurement ? "Restricted" : p.totalAmount,
        status: p.status,
        date: p.createdAt,
      }));
    } else if (reportType === "materials") {
      const items = await reportRows("material", );
      reportData = items.map((m) => ({
        id: m.id,
        code: m.code,
        name: m.name,
        quantity: m.quantity,
        minStock: m.minStock,
        unitCost: maskProcurement ? "Restricted" : m.unitCost,
        status: m.status,
      }));
    } else if (reportType === "fleet") {
      const eq = await reportRows("equipment", );
      reportData = eq.map((e) => ({
        id: e.id,
        code: e.code,
        name: e.name,
        type: e.type,
        dailyRate: maskFleet ? "Restricted" : e.dailyRate,
        status: e.status,
      }));
    } else if (reportType === "manpower") {
      const workers = await reportRows("worker", { where: { personnelDomain: "MANPOWER_WORKER" } });
      const requirements = await reportRows("manpowerRequirement", {
        include: { client: true, project: true, lines: true },
      });
      const assignments = await reportRows("workerAssignment", {
        where: { worker: { personnelDomain: "MANPOWER_WORKER" } },
        include: { worker: true },
      });
      const timesheets = await reportRows("groupTimesheet", );

      reportData = {
        workers: workers.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.full_name,
          trade: w.trade || "Unspecified",
          skillLevel: w.skill_level || "General",
          hourlyRate: maskPayroll ? "Restricted" : (w.hourly_rate ? Number(w.hourly_rate) : 0),
          baseSalary: maskPayroll ? "Restricted" : (w.base_salary ? Number(w.base_salary) : 0),
          status: w.status,
          createdAt: w.createdAt,
        })),
        requirements: requirements.map((r) => {
          const qty = r.lines.reduce((acc, line) => acc + (line.required_quantity || 0), 0);
          const tradeList = Array.from(new Set(r.lines.map((l) => l.trade).filter(Boolean))).join(", ");
          return {
            id: r.id,
            code: r.code,
            clientName: r.client?.name || "Unknown",
            projectName: r.project?.title || "Unknown",
            trade: tradeList || "Unspecified",
            quantity: qty,
            status: r.status,
            date: r.created_at,
          };
        }),
        assignments: assignments.map((a) => ({
          id: a.id,
          workerName: a.worker?.full_name || "Unknown",
          trade: a.worker?.trade || "Unspecified",
          status: a.status,
          date: a.createdAt,
        })),
        timesheets: timesheets.map((t) => ({
          id: t.id,
          code: t.code,
          workersCount: t.worker_count || 0,
          status: t.status,
          date: t.created_at,
        })),
      };
    } else if (reportType === "audit") {
      const rawAuditLogs = await reportRows("auditLog", { take: 50, orderBy: { createdAt: "desc" } });
      reportData = sanitizeAuditLogsForRole(rawAuditLogs, role);
    } else {
      return res.status(400).json({ error: `Unknown report type: ${reportType}` });
    }

    res.json({ reportType, generatedAt: new Date(), scope: { recordDateFrom: req.query.startDate || null, recordDateTo: req.query.endDate || null, maxRowsPerDataset: 2000, completeness: "COMPLETE_WITHIN_FILTER" }, data: reportData });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "Failed to generate report" });
  }
});

// 4. Real PDF Export Engine
router.post(["/generate", "/:reportType/export"], async (req, res) => {
  try {
    const reportRows = createReportReader(req.body.filters || {});
    const role = (req as any).user?.role as string;
    const userEmail = (req as any).user?.email || role || "System User";
    const reportType = req.params.reportType || req.body.type || req.body.reportType || "financial";

    if (
      !hasPermission(role, "reports", "view") &&
      !hasPermission(role, reportType, "view") &&
      !hasPermission(role, "projects", "view")
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const maskFinance = shouldMask(role, "finance_totals");
    const maskPayroll = shouldMask(role, "payroll_salaries");
    const maskProcurement = shouldMask(role, "procurement_costs");

    // R03 & R06 & Workstream 3: Enforce specific module clearance checks before generating export
    if (reportType === "payroll") {
      if (maskPayroll || !hasPermission(role, "payroll", "view")) {
        return res.status(403).json({ error: "Access denied: Insufficient salary/payroll clearance to export payroll report." });
      }
    }

    if (reportType === "finance" || reportType === "financial") {
      if (maskFinance || !hasPermission(role, "finance", "view")) {
        return res.status(403).json({ error: "Access denied: Insufficient financial clearance to export financial report." });
      }
    }

    if (reportType === "procurement") {
      if (maskProcurement || !hasPermission(role, "procurement", "view")) {
        return res.status(403).json({ error: "Access denied: Insufficient procurement clearance to export procurement report." });
      }
    }

    if (reportType === "commercial" || reportType === "contracts") {
      if (maskFinance) {
        return res.status(403).json({ error: "Access denied: Insufficient financial clearance to export commercial contract report." });
      }
    }

    const { format = "pdf", filters = {}, title: customTitle } = req.body;
    let templateData: ReportPdfTemplateData;

    // Handle Project Specific or General Projects Export
    if (reportType === "projects" || reportType.startsWith("project")) {
      const subType = filters.subType || "summary";
      if (subType === "cost" && maskProcurement) {
        return res.status(403).json({ error: "Access denied: Insufficient cost clearance to export project cost report." });
      }
      if (subType === "billing" && maskFinance) {
        return res.status(403).json({ error: "Access denied: Insufficient financial clearance to export project billing report." });
      }
      const projectDataResult = await getProjectsReportData(role, {...filters,includeDetails:true});

      // Single project specific report
      if (filters.projectId && projectDataResult.projects.length > 0) {
        const p = projectDataResult.projects[0];
        const raw = p.rawProject;

        if (subType === "progress") {
          templateData = {
            title: customTitle || `Project Progress Report — ${p.title} (${p.code})`,
            reportType: "Project Progress",
            generatedBy: userEmail,
            summaryMetrics: [
              { label: "Overall Progress", value: `${p.progress}%` },
              { label: "Milestones", value: `${p.completedMilestonesCount} / ${p.milestonesCount}` },
              { label: "Milestone Rate", value: `${p.milestoneCompletionRate}%` },
              { label: "Status", value: p.status },
            ],
            columns: [
              { header: "Milestone Code", key: "code" },
              { header: "Milestone Name", key: "name" },
              { header: "Planned Start", key: "plannedStartDate" },
              { header: "Planned End", key: "plannedEndDate" },
              { header: "Weight", key: "weight" },
              { header: "Status", key: "status" },
            ],
            rows: raw.milestones.map((m: any) => ({
              code: m.code,
              name: m.name,
              plannedStartDate: m.plannedStartDate || "-",
              plannedEndDate: m.plannedEndDate || "-",
              weight: `${m.weight}%`,
              status: m.status || "PENDING",
            })),
            notes: `Site: ${p.site} | Manager: ${p.projectManager} | Priority: ${p.priority}`,
          };
        } else if (subType === "cost") {
          templateData = {
            title: customTitle || `Project Cost & Expenditure Report — ${p.title} (${p.code})`,
            reportType: "Project Cost",
            generatedBy: userEmail,
            summaryMetrics: [
              { label: "Contract Value", value: p.contractValueFormatted },
              { label: "Estimated Cost", value: p.estimatedCostFormatted },
              { label: "Actual Cost", value: p.actualCostFormatted },
              { label: "Variance", value: p.costVarianceFormatted },
            ],
            columns: [
              { header: "Cost Code", key: "code" },
              { header: "Category", key: "category" },
              { header: "Description", key: "description" },
              { header: "Qty", key: "quantity", align: "center" },
              { header: "Est. Cost", key: "estimatedCost", align: "right" },
              { header: "Actual Cost", key: "actualCost", align: "right" },
            ],
            rows: raw.costs.map((c: any) => ({
              code: c.code,
              category: c.category || "General",
              description: c.description,
              quantity: c.quantity,
              estimatedCost: maskProcurement ? "Restricted" : `SAR ${Number(c.estimatedCost).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
              actualCost: maskProcurement ? "Restricted" : `SAR ${Number(c.actualCost).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
            })),
            notes: "Expenditures reflect tracked procurement and manual cost entries.",
          };
        } else if (subType === "billing") {
          const billingRows: any[] = [];
          raw.invoiceRequests.forEach((reqItem: any) => {
            reqItem.invoices.forEach((inv: any) => {
              billingRows.push({
                reference: inv.code,
                type: "Customer Invoice",
                date: new Date(inv.createdAt).toLocaleDateString(),
                amount: maskFinance ? "Restricted" : `SAR ${Number(inv.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
                status: inv.status,
              });
            });
          });
          raw.InvoiceReadyRecord.forEach((irr: any) => {
            const rawDate = irr.createdAt || irr.created_at;
            billingRows.push({
              reference: irr.code,
              type: "Invoice Ready",
              date: rawDate ? new Date(rawDate).toLocaleDateString() : "N/A",
              amount: maskFinance ? "Restricted" : `SAR ${Number(irr.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
              status: irr.status || "READY",
            });
          });

          templateData = {
            title: customTitle || `Project Billing & Invoicing Report — ${p.title} (${p.code})`,
            reportType: "Project Billing",
            generatedBy: userEmail,
            summaryMetrics: [
              { label: "Contract Value", value: p.contractValueFormatted },
              { label: "Total Billed", value: p.totalBilledFormatted },
              { label: "Progress", value: `${p.progress}%` },
              { label: "Invoices Issued", value: billingRows.length },
            ],
            columns: [
              { header: "Reference", key: "reference" },
              { header: "Type", key: "type" },
              { header: "Date", key: "date" },
              { header: "Amount", key: "amount", align: "right" },
              { header: "Status", key: "status", align: "center" },
            ],
            rows: billingRows,
          };
        } else if (subType === "audit") {
          templateData = {
            title: customTitle || `Project Governance & Audit Trail — ${p.title} (${p.code})`,
            reportType: "Project Audit",
            generatedBy: userEmail,
            columns: [
              { header: "Audit Code", key: "code" },
              { header: "Action", key: "action" },
              { header: "Description", key: "description" },
              { header: "Performed By", key: "performedBy" },
              { header: "Timestamp", key: "createdAt" },
            ],
            rows: raw.audits.map((a: any) => ({
              code: a.code,
              action: a.action,
              description: a.description,
              performedBy: a.performedBy,
              createdAt: new Date(a.createdAt).toLocaleString(),
            })),
          };
        } else {
          // Default: Project Summary
          templateData = {
            title: customTitle || `Executive Project Summary — ${p.title} (${p.code})`,
            reportType: "Project Summary",
            generatedBy: userEmail,
            summaryMetrics: [
              { label: "Contract Value", value: p.contractValueFormatted },
              { label: "Total Billed", value: p.totalBilledFormatted },
              { label: "Est. Cost", value: p.estimatedCostFormatted },
              { label: "Progress", value: `${p.progress}%` },
            ],
            columns: [
              { header: "Attribute", key: "attr" },
              { header: "Details", key: "val" },
            ],
            rows: [
              { attr: "Project Title", val: p.title },
              { attr: "Project Code", val: p.code },
              { attr: "Client Name", val: p.clientName },
              { attr: "Status", val: p.status },
              { attr: "Priority", val: p.priority },
              { attr: "Project Manager", val: p.projectManager },
              { attr: "Site / Location", val: `${p.site} (${raw.location || "N/A"})` },
              { attr: "Start Date", val: p.startDate },
              { attr: "Target End Date", val: p.targetEndDate },
              { attr: "Milestones Count", val: `${p.completedMilestonesCount} of ${p.milestonesCount} completed` },
              { attr: "Cost Variance", val: p.costVarianceFormatted },
            ],
          };
        }
      } else {
        // Projects Portfolio Overview
        const s = projectDataResult.summary;
        templateData = {
          title: customTitle || "Projects Portfolio & Performance Report",
          reportType: "Projects",
          generatedBy: userEmail,
          summaryMetrics: [
            { label: "Total Projects", value: s.totalProjects },
            { label: "Active Projects", value: s.activeProjects },
            { label: "Total Contract Value", value: s.totalContractValueFormatted },
            { label: "Total Billed", value: s.totalBilledFormatted },
          ],
          columns: [
            { header: "Code", key: "code" },
            { header: "Project Title", key: "title" },
            { header: "Client", key: "clientName" },
            { header: "Status", key: "status" },
            { header: "Progress", key: "progress", align: "center" },
            { header: "Contract Value", key: "contractValueFormatted", align: "right" },
            { header: "Total Billed", key: "totalBilledFormatted", align: "right" },
          ],
          rows: projectDataResult.projects,
        };
      }
    } else if (reportType === "finance" || reportType === "financial") {
      const invoices = await reportRows("financeInvoice", {
        where: { status: { notIn: ["DRAFT", "CANCELLED"] } },
        include: { client: true }
      });
      const totalSum = invoices.reduce((s, i) => {
        const sign = String(i.invoiceTypeCode || "388") === "381" ? -1 : 1;
        return s + sign * Number(i.grossAmount ?? i.amount ?? 0);
      }, 0);
      templateData = {
        title: customTitle || "Financial Accounts Receivable Report",
        reportType: "Finance",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Issued Invoices", value: invoices.length },
          { label: "Gross AR Total", value: `SAR ${totalSum.toLocaleString("en-US", { minimumFractionDigits: 2 })}` },
          { label: "Paid", value: invoices.filter((i) => i.status === "PAID").length },
          { label: "Unpaid / Pending", value: invoices.filter((i) => ["UNPAID", "PARTIAL", "OVERDUE"].includes(i.status)).length },
        ],
        columns: [
          { header: "Invoice #", key: "code" },
          { header: "Client", key: "client" },
          { header: "Status", key: "status" },
          { header: "Date", key: "date" },
          { header: "Gross Amount", key: "amount", align: "right" },
        ],
        rows: invoices.map((i) => {
          const sign = String(i.invoiceTypeCode || "388") === "381" ? -1 : 1;
          const signedGross = sign * Number(i.grossAmount ?? i.amount ?? 0);
          return {
            code: i.code,
            client: i.client?.name || "N/A",
            status: i.status,
            date: new Date(i.createdAt).toLocaleDateString(),
            amount: `SAR ${signedGross.toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
          };
        }),
      };
    } else if (reportType === "payroll") {
      const slips = await reportRows("payslip", { include: { worker: true } });
      const totalNet = slips.reduce((s, p) => s + (p.netSalary || 0), 0);
      templateData = {
        title: customTitle || "Workforce Payroll Disbursement Report",
        reportType: "Payroll",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Payslips Count", value: slips.length },
          { label: "Total Net Payroll", value: `SAR ${totalNet.toLocaleString("en-US", { minimumFractionDigits: 2 })}` },
        ],
        columns: [
          { header: "Payslip Code", key: "code" },
          { header: "Worker Name", key: "employee" },
          { header: "Role", key: "role" },
          { header: "Status", key: "status" },
          { header: "Net Salary", key: "netSalary", align: "right" },
        ],
        rows: slips.map((s) => ({
          code: s.code,
          employee: s.worker?.full_name || "N/A",
          role: s.worker?.job_title || "N/A",
          status: s.status,
          netSalary: `SAR ${Number(s.netSalary || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
        })),
      };
    } else if (reportType === "procurement") {
      const pos = await reportRows("purchaseOrder", );
      const poTotal = pos.reduce((s, p) => s + (p.totalAmount || 0), 0);
      templateData = {
        title: customTitle || "Procurement & Purchase Order Report",
        reportType: "Procurement",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Total Orders", value: pos.length },
          { label: "Total PO Value", value: `SAR ${poTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}` },
        ],
        columns: [
          { header: "PO Code", key: "code" },
          { header: "Supplier", key: "supplier" },
          { header: "Status", key: "status" },
          { header: "Created", key: "date" },
          { header: "Total Value", key: "total", align: "right" },
        ],
        rows: pos.map((p) => ({
          code: p.code,
          supplier: p.supplierName,
          status: p.status,
          date: new Date(p.createdAt).toLocaleDateString(),
          total: `SAR ${Number(p.totalAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
        })),
      };
    } else if (reportType === "fleet") {
      if (!hasPermission(role, "fleet", "view") && !hasPermission(role, "reports", "view")) {
        return res.status(403).json({ error: "Access denied: Fleet permission required." });
      }
      const maskFleetRates = shouldMask(role, "fleet_rates");
      const eq = await reportRows("equipment", );
      templateData = {
        title: customTitle || "Fleet & Heavy Machinery Asset Inventory",
        reportType: "Fleet",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Total Fleet Units", value: eq.length },
          { label: "Available Units", value: eq.filter((e) => e.status === "AVAILABLE").length },
          { label: "In Maintenance", value: eq.filter((e) => e.status === "MAINTENANCE").length },
        ],
        columns: [
          { header: "Asset Code", key: "code" },
          { header: "Equipment Name", key: "name" },
          { header: "Type", key: "type" },
          { header: "Daily Rate", key: "dailyRate", align: "right" },
          { header: "Status", key: "status", align: "center" },
        ],
        rows: eq.map((e) => ({
          code: e.code,
          name: e.name,
          type: e.type,
          dailyRate: maskFleetRates ? "Restricted" : `SAR ${Number(e.dailyRate).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
          status: e.status,
        })),
      };
    } else if (reportType === "commercial" || reportType === "contracts") {
      const contracts = await reportRows("contract", { include: { client: true } });
      const totalVal = contracts.reduce((s, c) => s + (c.value || 0), 0);
      templateData = {
        title: customTitle || "Commercial Contracts & Portfolio Value Report",
        reportType: "Commercial",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Total Contracts", value: contracts.length },
          { label: "Active Contracts", value: contracts.filter((c) => c.status === "ACTIVE").length },
          { label: "Portfolio Value", value: `SAR ${totalVal.toLocaleString("en-US", { minimumFractionDigits: 2 })}` },
        ],
        columns: [
          { header: "Contract #", key: "code" },
          { header: "Client Organization", key: "client" },
          { header: "Title", key: "title" },
          { header: "Type", key: "type" },
          { header: "Status", key: "status" },
          { header: "Contract Value", key: "value", align: "right" },
        ],
        rows: contracts.map((c) => ({
          code: c.code,
          client: c.client?.name || "N/A",
          title: c.title,
          type: c.type,
          status: c.status,
          value: `SAR ${Number(c.value || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
        })),
      };
    } else if (reportType === "materials" || reportType === "inventory") {
      if (!hasPermission(role, "materials", "view") && !hasPermission(role, "reports", "view")) {
        return res.status(403).json({ error: "Access denied: Materials permission required." });
      }
      const maskProcurement = shouldMask(role, "procurement_costs");
      const mats = await reportRows("material", { orderBy: { code: "asc" } });
      const totalVal = mats.reduce((s, m) => s + Number(m.quantity || 0) * Number(m.unitCost || 0), 0);
      const lowStock = mats.filter((m) => Number(m.quantity || 0) <= Number(m.minStock || 0)).length;
      templateData = {
        title: customTitle || "Inventory & Materials Stock Valuation Report",
        reportType: "Materials",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Total SKUs", value: mats.length },
          { label: "Low Stock Alerts", value: lowStock },
          { label: "Total Valuation", value: maskProcurement ? "Restricted" : `SAR ${totalVal.toLocaleString("en-US", { minimumFractionDigits: 2 })}` },
        ],
        columns: [
          { header: "Material SKU", key: "code" },
          { header: "Item Description", key: "name" },
          { header: "Status", key: "status" },
          { header: "Stock Qty", key: "quantity", align: "right" },
          { header: "Unit Cost", key: "unitCost", align: "right" },
          { header: "Valuation", key: "valuation", align: "right" },
          { header: "Min Stock", key: "minStock", align: "right" },
        ],
        rows: mats.map((m) => ({
          code: m.code,
          name: m.name,
          status: m.status || "ACTIVE",
          quantity: `${Number(m.quantity || 0).toLocaleString("en-US")} ${m.unit || "EA"}`,
          unitCost: maskProcurement ? "Restricted" : `SAR ${Number(m.unitCost || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
          valuation: maskProcurement ? "Restricted" : `SAR ${(Number(m.quantity || 0) * Number(m.unitCost || 0)).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
          minStock: `${Number(m.minStock || 0).toLocaleString("en-US")} ${m.unit || "EA"}`,
        })),
      };
    } else if (reportType === "executive") {
      if (!canAccessExecutiveDashboard(role)) {
        return res.status(403).json({ error: "Access denied: Executive summary report requires executive clearance." });
      }
      const maskFinance = shouldMask(role, "finance_totals");
      const maskProcurement = shouldMask(role, "procurement_costs");
      const [projectsCount, activeWorkers, fleetCount, invoices, pos] = await Promise.all([
        prisma.project.count(),
        prisma.worker.count({ where: { status: "ACTIVE" } }),
        prisma.equipment.count(),
        reportRows("financeInvoice", { where: { isIssued: true, status: { not: "CANCELLED" } } }),
        reportRows("purchaseOrder", { where: { status: { notIn: ["CANCELLED", "REJECTED"] } } }),
      ]);
      const invoicedTotal = invoices.reduce((s, i) => {
        const sign = String(i.invoiceTypeCode || "388") === "381" ? -1 : 1;
        return s + sign * Number(i.amount || 0);
      }, 0);
      const poTotal = pos.reduce((s, p) => s + Number(p.totalAmount || 0), 0);
      templateData = {
        title: customTitle || "GCM SMART ERP — Executive Consolidated Summary Report",
        reportType: "Executive",
        generatedBy: userEmail,
        summaryMetrics: [
          { label: "Total Projects", value: projectsCount },
          { label: "Active Manpower", value: activeWorkers },
          { label: "Fleet Units", value: fleetCount },
          { label: "Invoiced Revenue", value: maskFinance ? "Restricted" : `SAR ${invoicedTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}` },
        ],
        columns: [
          { header: "Domain", key: "domain" },
          { header: "Metric", key: "metric" },
          { header: "Current Value", key: "value", align: "right" },
          { header: "Status", key: "status", align: "center" },
        ],
        rows: [
          { domain: "Projects Control", metric: "Total Managed Projects", value: String(projectsCount), status: "LIVE" },
          { domain: "Manpower Logistics", metric: "Active Workforce Roster", value: String(activeWorkers), status: "LIVE" },
          { domain: "Heavy Fleet", metric: "Registered Fleet Units", value: String(fleetCount), status: "LIVE" },
          { domain: "Finance & Billing", metric: "Issued Customer Invoices", value: `${invoices.length} (${maskFinance ? "Restricted" : `SAR ${invoicedTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`})`, status: "LIVE" },
          { domain: "Procurement", metric: "Active Purchase Orders", value: `${pos.length} (${maskProcurement ? "Restricted" : `SAR ${poTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`})`, status: "LIVE" },
        ],
      };
    } else {
      // Generic fallback
      templateData = {
        title: customTitle || `${reportType.toUpperCase()} Standard Operational Report`,
        reportType,
        generatedBy: userEmail,
        columns: [
          { header: "Timestamp", key: "date" },
          { header: "Status", key: "status" },
        ],
        rows: [
          { date: new Date().toLocaleString(), status: "PROCESSED" },
        ],
      };
    }

    const requestedFormat = String(req.body?.format || req.query.format || "pdf").toLowerCase();
    if (requestedFormat === "csv" || requestedFormat === "xlsx") {
      const csvEscape = (v: any) => {
        const s = String(v ?? "");
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const headers = (templateData.columns || []).map((c: any) => csvEscape(c.header)).join(",");
      const dataLines = (templateData.rows || []).map((row: any) =>
        (templateData.columns || []).map((c: any) => csvEscape(row[c.key])).join(",")
      );
      const csvContent = "\uFEFF" + [headers, ...dataLines].join("\r\n");
      const filename = `${reportType}_report_${Date.now()}.csv`;

      await logAudit(
        "export_report",
        "Report",
        reportType,
        `Exported ${reportType} (${templateData.title}) in CSV format (${(templateData.rows || []).length} rows).`,
        role
      );

      if (req.query.download === "true") {
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        return res.send(csvContent);
      }

      const csvBase64 = Buffer.from(csvContent, "utf-8").toString("base64");
      return res.json({
        success: true,
        message: "CSV export generated successfully.",
        downloadUrl: `data:text/csv;charset=utf-8;base64,${csvBase64}`,
        filename,
        format: "csv",
      });
    }

    // Generate real PDF Buffer using Puppeteer
    const reportHtml = generateReportHtml(templateData);
    const pdfBuffer = await generatePdfFromHtml(reportHtml);

    // Audit the export action
    await logAudit(
      "export_report",
      "Report",
      reportType,
      `Exported ${reportType} (${templateData.title}) in PDF format. Generated ${pdfBuffer.length} bytes.`,
      role
    );

    // If binary download is requested via header or query flag
    if (req.headers.accept?.includes("application/pdf") || req.query.download === "true") {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${reportType}_report_${Date.now()}.pdf"`
      );
      return res.send(pdfBuffer);
    }

    // Return JSON with base64 Data URL so the frontend can trigger browser download immediately
    const pdfBase64 = pdfBuffer.toString("base64");
    const downloadDataUrl = `data:application/pdf;base64,${pdfBase64}`;

    res.json({
      success: true,
      message: "PDF export generated successfully.",
      downloadUrl: downloadDataUrl,
      pdfBase64: pdfBase64,
      filename: `${reportType}_report_${Date.now()}.pdf`,
    });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "Failed to export report" });
  }
});

export default router;
