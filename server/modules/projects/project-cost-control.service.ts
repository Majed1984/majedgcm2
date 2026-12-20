import { roundHalala } from "../../utils";
import { projectMaterialBudget } from "../../services/material-budget";

/**
 * Unified 4-Column Project Cost Control & EVM Service (Wave P4)
 *
 * Computes non-overlapping Budget (BAC), Committed Cost (Open SMRs + Direct POs + Active Fleet Commitments),
 * Actual Cost (ProjectCost + StageCostLineItem actuals), and Forecast/EAC across all 7 KSA contracting
 * cost categories without double-counting.
 */

export const PROJECT_COST_CATEGORIES = [
  "MATERIALS",
  "MANPOWER",
  "EQUIPMENT",
  "SUBCONTRACTOR",
  "TRANSPORTATION",
  "OVERHEAD",
  "OTHER",
] as const;

export type ProjectCostCategory = (typeof PROJECT_COST_CATEGORIES)[number];

export function normalizeProjectCostCategory(raw: string | null | undefined): ProjectCostCategory {
  const up = String(raw || "").trim().toUpperCase();
  if (["MATERIAL", "MATERIALS"].includes(up)) return "MATERIALS";
  if (["MANPOWER", "LABOR", "LABOUR"].includes(up)) return "MANPOWER";
  if (["EQUIPMENT", "FLEET", "FUEL", "PLANT", "MACHINERY"].includes(up)) return "EQUIPMENT";
  if (["SUBCONTRACTOR", "SUBCONTRACT", "SUBCONTRACTING"].includes(up)) return "SUBCONTRACTOR";
  if (["TRANSPORTATION", "TRANSPORT", "LOGISTICS"].includes(up)) return "TRANSPORTATION";
  if (["OVERHEAD", "INDIRECT", "ADMIN"].includes(up)) return "OVERHEAD";
  return "OTHER";
}

const STAGE_EST_FIELDS: Record<ProjectCostCategory, string> = {
  MATERIALS: "estMaterials",
  MANPOWER: "estManpower",
  EQUIPMENT: "estEquipment",
  SUBCONTRACTOR: "estSubcontractor",
  TRANSPORTATION: "estTransportation",
  OVERHEAD: "estOverhead",
  OTHER: "estOtherCosts",
};

export async function computeProjectCostControlLedger(db: any, projectId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      milestones: {
        include: {
          stages: {
            include: {
              costLineItems: true,
            },
          },
        },
      },
      costs: { include: { requisitionDispatch: { select: { assignment: {
        select: { status: true, usages: { select: { id: true } } }
      } } } } },
      invoiceRequests: true,
      amendments: true,
      boqItems: true,
      subcontracts: {
        where: { status: "ACTIVE" },
        include: {
          ipcs: {
            where: { status: { in: ["APPROVED", "PAID"] } },
            select: { currentWorkVal: true },
          },
        },
      },
    },
  });

  if (!project) return null;

  const [latestForecast, smrBudgetSummary, directPos] = await Promise.all([
    db.projectControlRecord.findFirst({
      where: { projectId, kind: "FORECAST", status: "OPEN" },
      orderBy: { createdAt: "desc" },
    }),
    projectMaterialBudget(db, projectId),
    db.purchaseOrder.findMany({
      where: {
        projectId,
        requisitionId: null, // Only direct POs without SMR to prevent double-counting with SMR commitments
        status: { in: ["APPROVED", "ORDERED", "GRN_PENDING", "PARTIALLY_RECEIVED", "FULLY_RECEIVED", "DELIVERED"] },
      },
      include: {
        vendorBills: {
          where: { status: { in: ["APPROVED", "PAID", "PARTIALLY_PAID"] } },
          select: { subtotal: true, totalAmount: true },
        },
      },
    }),
  ]);

  const stages = (project.milestones || []).flatMap((m: any) => m.stages || []);
  const stageLineActuals = stages.flatMap((s: any) =>
    (s.costLineItems || []).filter((l: any) => l.isActual)
  );

  // 1. Category 4-Column Accumulation
  const categoryMap: Record<
    ProjectCostCategory,
    { budget: number; committed: number; actual: number; eac: number; variance: number }
  > = {
    MATERIALS: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
    MANPOWER: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
    EQUIPMENT: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
    SUBCONTRACTOR: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
    TRANSPORTATION: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
    OVERHEAD: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
    OTHER: { budget: 0, committed: 0, actual: 0, eac: 0, variance: 0 },
  };

  // Stage-allocated budgets
  let stageBudgetSum = 0;
  for (const stg of stages) {
    for (const cat of PROJECT_COST_CATEGORIES) {
      const val = Number(stg[STAGE_EST_FIELDS[cat]] || 0);
      if (val > 0) {
        categoryMap[cat].budget += val;
        stageBudgetSum += val;
      }
    }
  }

  // ProjectCost rows (actuals + source tracking + non-SMR/non-FLEET_COMMITMENT manual budgets)
  const bySource: Record<string, { count: number; estimated: number; actual: number }> = {};


  for (const c of project.costs || []) {
    const cat = normalizeProjectCostCategory(c.category);
    const src = String(c.sourceModule || "MANUAL").toUpperCase();
    const est = Number(c.estimatedCost || 0);
    const act = Number(c.actualCost || 0);

    if (!bySource[src]) bySource[src] = { count: 0, estimated: 0, actual: 0 };
    bySource[src].count += 1;
    bySource[src].estimated = roundHalala(bySource[src].estimated + est);
    bySource[src].actual = roundHalala(bySource[src].actual + act);

    categoryMap[cat].actual += act;

    if (src === "MANUAL" && stageBudgetSum === 0 && est > 0) {
      categoryMap[cat].budget += est;
    }
  }

  // StageCostLineItem (isActual = true) — fixes P2 discrepancy where byCategory missed stage actual line items!
  for (const line of stageLineActuals) {
    const cat = normalizeProjectCostCategory(line.category);
    const lineAmt = roundHalala(Number(line.quantity || 0) * Number(line.unitPrice || 0));
    categoryMap[cat].actual += lineAmt;
    if (!bySource.STAGE_LINE_ITEM) bySource.STAGE_LINE_ITEM = { count: 0, estimated: 0, actual: 0 };
    bySource.STAGE_LINE_ITEM.count += 1;
    bySource.STAGE_LINE_ITEM.actual = roundHalala(bySource.STAGE_LINE_ITEM.actual + lineAmt);
  }

  // 2. Non-Overlapping Commitments
  // A. SMR open material commitments (from materialBudget)
  const smrOpenCommitment = roundHalala(Number(smrBudgetSummary.materialCommitment || 0));

  // B. Direct PO open commitments (POs without SMR, net of approved/paid VendorBills)
  let directPoOpenCommitment = 0;
  for (const po of directPos) {
    const billed = (po.vendorBills || []).reduce(
      (s: number, b: any) => s + Number(b.subtotal || b.totalAmount || 0),
      0
    );
    const remaining = Math.max(0, Number(po.totalAmount || 0) - billed);
    directPoOpenCommitment += remaining;
  }
  directPoOpenCommitment = roundHalala(directPoOpenCommitment);

  // C. Active Fleet commitments net of realized fleet actuals
  const fleetOpenCommitment = remainingFleetCommitment(project.costs || []);

  // D. Active Subcontract commitments net of approved Subcontractor IPCs (Wave P5)
  const subcontractOpenCommitment = roundHalala(
    (project.subcontracts || []).reduce((sum: number, sub: any) => {
      const certified = (sub.ipcs || []).reduce((s: number, i: any) => s + Number(i.currentWorkVal || 0), 0);
      return sum + Math.max(0, Number(sub.contractValue || 0) - certified);
    }, 0)
  );

  categoryMap.MATERIALS.committed = roundHalala(smrOpenCommitment + directPoOpenCommitment);
  categoryMap.EQUIPMENT.committed = fleetOpenCommitment;
  categoryMap.SUBCONTRACTOR.committed = subcontractOpenCommitment;

  const totalCommitted = roundHalala(
    Object.values(categoryMap).reduce((s, r) => s + r.committed, 0)
  );
  const totalActualFromLedger = roundHalala(
    Object.values(categoryMap).reduce((s, r) => s + r.actual, 0)
  );

  // 3. EVM & BAC / EAC / VAC Calculation
  const bac = roundHalala(
    Number(project.estimatedCost || 0) > 0
      ? Number(project.estimatedCost)
      : stageBudgetSum > 0
        ? stageBudgetSum
        : Object.values(categoryMap).reduce((s, r) => s + r.budget, 0)
  );

  const ac = roundHalala(totalActualFromLedger > 0 ? totalActualFromLedger : Number(project.actualCost || 0));

  let certifiedProgress = Number(project.progress || 0);
  if ((project.milestones || []).length > 0) {
    const totalWeight = (project.milestones || []).reduce((s: number, m: any) => s + Number(m.weight || 0), 0);
    if (totalWeight > 0) {
      certifiedProgress =
        (project.milestones || []).reduce(
          (s: number, m: any) => s + (Number(m.approvedProgress || 0) * Number(m.weight || 0)) / totalWeight,
          0
        );
    } else {
      certifiedProgress =
        (project.milestones || []).reduce((s: number, m: any) => s + Number(m.approvedProgress || 0), 0) /
        project.milestones.length;
    }
  }
  certifiedProgress = roundHalala(Math.min(100, Math.max(0, certifiedProgress)));

  let plannedProgress = 0;
  if (project.startDate && project.targetEndDate) {
    const startMs = new Date(project.startDate).getTime();
    const endMs = new Date(project.targetEndDate).getTime();
    const nowMs = Date.now();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      plannedProgress = roundHalala(Math.min(100, Math.max(0, ((nowMs - startMs) / (endMs - startMs)) * 100)));
    }
  }

  const pv = roundHalala((bac * plannedProgress) / 100);
  const ev = roundHalala((bac * certifiedProgress) / 100);
  const sv = roundHalala(ev - pv);
  const cv = roundHalala(ev - ac);
  const svPct = pv > 0 ? roundHalala((sv / pv) * 100) : 0;
  const cvPct = ev > 0 ? roundHalala((cv / ev) * 100) : 0;
  const cpi = ac > 0 ? Number((ev / ac).toFixed(3)) : ev > 0 ? 1.0 : 1.0;
  const spi = pv > 0 ? Number((ev / pv).toFixed(3)) : 1.0;

  const eacFloor = roundHalala(ac + totalCommitted);
  const forecastRecordAmount =
    latestForecast && Number(latestForecast.amount || 0) > 0 ? roundHalala(Number(latestForecast.amount)) : null;
  const forecastFlooredToExposure = forecastRecordAmount !== null && forecastRecordAmount < eacFloor;
  const computedEac =
    forecastRecordAmount !== null
      ? Math.max(forecastRecordAmount, eacFloor)
      : roundHalala(
          Math.max(
            ac + totalCommitted,
            cpi > 0 && ev > 0 ? bac / cpi : Math.max(bac, ac + totalCommitted)
          )
        );
  const forecastStatus = latestForecast ? String(latestForecast.status || "OPEN").toUpperCase() : null;
  const etc = roundHalala(Math.max(0, computedEac - ac));
  const vac = roundHalala(bac - computedEac);
  const remainingWork = bac - ev;
  const remainingFunds = bac - ac;
  const tcpi = remainingFunds > 0 && remainingWork > 0 ? Number((remainingWork / remainingFunds).toFixed(3)) : null;

  type HealthStatus = "ON_TRACK" | "WATCH" | "AT_RISK";
  const scheduleHealth: HealthStatus =
    pv <= 0 || spi >= 0.95 ? "ON_TRACK" : spi >= 0.85 ? "WATCH" : "AT_RISK";
  const costHealth: HealthStatus =
    ac <= 0 || cpi >= 0.95 ? "ON_TRACK" : cpi >= 0.85 ? "WATCH" : "AT_RISK";
  const overallHealth: HealthStatus =
    scheduleHealth === "AT_RISK" || costHealth === "AT_RISK"
      ? "AT_RISK"
      : scheduleHealth === "WATCH" || costHealth === "WATCH"
      ? "WATCH"
      : "ON_TRACK";

  // Finalize per-category EAC & Variance
  const byCategory: Record<
    string,
    { estimated: number; committed: number; actual: number; eac: number; variance: number }
  > = {};
  for (const cat of PROJECT_COST_CATEGORIES) {
    const row = categoryMap[cat];
    const estimated = roundHalala(row.budget);
    const committed = roundHalala(row.committed);
    const actual = roundHalala(row.actual);
    const eac = roundHalala(Math.max(estimated, actual + committed));
    const variance = roundHalala(estimated - (actual + committed));
    byCategory[cat] = { estimated, committed, actual, eac, variance };
  }

  // 4. Contract Value, VOs, Retention & Billing Position (fixes P2 retention subtraction & advance separation)
  const approvedVoDelta = roundHalala(
    (project.amendments || [])
      .filter((a: any) => a.status === "APPROVED")
      .reduce((s: number, a: any) => s + Number(a.valueChange || 0), 0)
  );
  const approvedVoBudgetDelta = roundHalala(
    (project.amendments || [])
      .filter((a: any) => a.status === "APPROVED")
      .reduce((s: number, a: any) => s + Number(a.budgetChange || 0), 0)
  );
  const currentContractValue = roundHalala(Number(project.contractValue || 0));
  const originalContractValue = roundHalala(Math.max(0, currentContractValue - approvedVoDelta));

  const activeClaims = (project.invoiceRequests || []).filter((r: any) =>
    ["APPROVED", "INVOICED"].includes(String(r.status || "").toUpperCase())
  );
  const invoicedClaims = activeClaims.filter((r: any) => String(r.status || "").toUpperCase() === "INVOICED");
  const approvedUninvoicedClaims = activeClaims.filter((r: any) => String(r.status || "").toUpperCase() === "APPROVED");

  const totalInvoiced = roundHalala(invoicedClaims.reduce((s: number, r: any) => s + Number(r.amount || 0), 0));
  const totalApprovedUninvoiced = roundHalala(
    approvedUninvoicedClaims.reduce((s: number, r: any) => s + Number(r.amount || 0), 0)
  );

  // Retention held = total deducted on progress claims MINUS total released via RETENTION_RELEASE claims
  const grossRetentionDeducted = activeClaims.reduce((s: number, r: any) => s + Number(r.retentionDeducted || 0), 0);
  const totalRetentionReleased = activeClaims
    .filter((r: any) => String(r.requestType || "").toUpperCase() === "RETENTION_RELEASE")
    .reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
  const totalRetentionHeld = roundHalala(Math.max(0, grossRetentionDeducted - totalRetentionReleased));

  // Advance balance = advances billed MINUS advances recovered
  const totalAdvancesBilled = activeClaims
    .filter((r: any) => String(r.requestType || "").toUpperCase() === "ADVANCE_PAYMENT")
    .reduce((s: number, r: any) => s + Number(r.amount || 0), 0);
  const totalAdvancesRecovered = activeClaims.reduce((s: number, r: any) => s + Number(r.advanceDeducted || 0), 0);
  const netAdvanceBalance = roundHalala(Math.max(0, totalAdvancesBilled - totalAdvancesRecovered));

  // Progress revenue billed (excludes advances & retention releases for clean IFRS 15 unbilled earned value)
  const totalProgressCertified = roundHalala(
    activeClaims
      .filter((r: any) => !["ADVANCE_PAYMENT", "RETENTION_RELEASE"].includes(String(r.requestType || "").toUpperCase()))
      .reduce((s: number, r: any) => s + Number(r.currentWorkVal || r.amount || 0), 0)
  );
  const contractEarnedValue = roundHalala((currentContractValue * certifiedProgress) / 100);
  const unbilledEarnedValue = roundHalala(Math.max(0, contractEarnedValue - totalProgressCertified));

  const projectedGrossMargin = roundHalala(currentContractValue - computedEac);
  const projectedMarginPct =
    currentContractValue > 0 ? roundHalala((projectedGrossMargin / currentContractValue) * 100) : 0;

  // BOQ Summary
  const boqTotalContract = roundHalala(
    (project.boqItems || []).reduce((s: number, b: any) => s + Number(b.contractAmount || 0), 0)
  );
  const boqCertifiedValue = roundHalala(
    (project.boqItems || []).reduce(
      (s: number, b: any) => s + Number(b.certifiedQty || 0) * Number(b.unitRate || 0),
      0
    )
  );

  return {
    projectId: project.id,
    projectCode: project.code,
    billingModel: project.billingModel || "TIME_AND_MATERIAL",
    originalContractValue,
    approvedVoDelta,
    approvedVoBudgetDelta,
    currentContractValue,
    evm: {
      bac,
      pv,
      ev,
      ac,
      sv,
      cv,
      svPct,
      cvPct,
      cpi,
      spi,
      eac: computedEac,
      etc,
      vac,
      tcpi,
      scheduleHealth,
      costHealth,
      overallHealth,
      plannedProgress,
      physicalProgress: Number(project.progress || 0),
      certifiedProgress,
      projectedGrossMargin,
      projectedMarginPct,
      forecastBasis: latestForecast ? `${forecastStatus}_FORECAST_RECORD` : "COMMITTED_AND_CPI",
      forecastRecordStatus: forecastStatus,
      forecastRecordAmount,
      forecastFlooredToExposure,
      forecastNote: forecastFlooredToExposure
        ? `Forecast record amount (SAR ${forecastRecordAmount!.toFixed(2)}) is below actual cost plus committed (SAR ${eacFloor.toFixed(2)}); EAC floored to current exposure.`
        : null,
    },
    costControl: {
      budget: bac,
      committed: totalCommitted,
      actual: ac,
      totalExposure: roundHalala(ac + totalCommitted),
      remainingBudget: roundHalala(bac - (ac + totalCommitted)),
      eac: computedEac,
      vac,
      commitmentsBreakdown: {
        smrOpenCommitment,
        directPoOpenCommitment,
        fleetOpenCommitment,
        subcontractOpenCommitment,
      },
    },
    billingPosition: {
      totalInvoiced,
      totalApprovedUninvoiced,
      totalProgressCertified,
      totalRetentionHeld,
      totalRetentionReleased: roundHalala(totalRetentionReleased),
      totalAdvancesBilled: roundHalala(totalAdvancesBilled),
      totalAdvancesRecovered: roundHalala(totalAdvancesRecovered),
      netAdvanceBalance,
      unbilledEarnedValue,
      boqTotalContract,
      boqCertifiedValue,
    },
    byCategory,
    bySource,
  };
}

// An overrun or fuel expense on one asset cannot consume another dispatch's budget.
export function remainingFleetCommitment(costs: Array<{
  sourceModule: string; estimatedCost: number; actualCost: number; sourceKey?: string | null;
  requisitionDispatch?: { assignment: { status: string; usages: {id:string}[] } } | null;
}>) {
  const posted = new Map(costs.filter(c => c.sourceModule === 'FLEET' && c.sourceKey)
    .map(c => [c.sourceKey, c.actualCost]));
  return roundHalala(costs.reduce((sum,c) => {
    if (c.sourceModule !== 'FLEET_COMMITMENT') return sum;
    const assignment = c.requisitionDispatch?.assignment;
    if (assignment && ['RETURNED','CANCELLED','TRANSFERRED'].includes(assignment.status)) return sum;
    const realized = assignment?.usages.reduce((n,u) => n + (posted.get('FLEET-USAGE-' + u.id) ?? 0),0) ?? 0;
    return sum + Math.max(0,roundHalala(c.estimatedCost - realized));
  },0));
}
