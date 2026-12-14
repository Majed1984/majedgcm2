export type LifecycleStageId =
  | "INITIATION"
  | "PLANNING_BASELINE"
  | "MOBILIZATION"
  | "EXECUTION"
  | "MONITORING_CONTROL"
  | "HANDOVER_DLP"
  | "CLOSEOUT";

export type LifecycleGateStatus = "COMPLETED" | "CURRENT" | "UPCOMING" | "BLOCKED";

export interface LifecycleCheckItem {
  key: string;
  labelEn: string;
  labelAr: string;
  passed: boolean;
  detail?: string;
}

export interface LifecycleStageSummary {
  id: LifecycleStageId;
  order: number;
  standardRef: string;
  titleEn: string;
  titleAr: string;
  status: LifecycleGateStatus;
  progressPct: number;
  blockerCount: number;
  targetTab: string;
  checks: LifecycleCheckItem[];
}

export interface ProjectLifecycleSummary {
  currentStage: LifecycleStageId;
  completedGates: number;
  totalGates: number;
  overallReadinessPct: number;
  stages: LifecycleStageSummary[];
}

/**
 * Computes the unified 7-gate ISO 21502 / PMI PMBOK / FIDIC lifecycle state
 * directly from audited operational, planning, field-ops, and financial database facts.
 */
export async function computeProjectLifecycleSummary(
  db: any,
  project: any,
  counts: {
    requests: number;
    time: number;
    claims: number;
    changes: number;
    equipment: number;
    assignments: number;
    issues: number;
    handovers: number;
    baselines: number;
    financialRequests: number;
    unbilled: number;
    invoices: number;
  },
  financialItems: Array<{ key: string; label: string; count: number }>,
  opts: {
    hasBaseline: boolean;
    physicalProgress: number;
    certifiedProgress: number;
    canComplete: boolean;
  }
): Promise<ProjectLifecycleSummary> {
  const [
    milestones,
    scopeCount,
    boqCount,
    reqCount,
    subcontractCount,
    dsrCount,
    openSnags,
    dlpRecord,
    charterCount,
    stakeholderCount,
    lessonsCount,
    financialCloseCount,
  ] = await Promise.all([
    db.milestone.findMany({ where: { projectId: project.id }, include: { stages: true } }),
    db.projectScope.count({ where: { projectId: project.id } }),
    db.boqItem.count({ where: { projectId: project.id } }),
    db.projectRequisition.count({ where: { projectId: project.id } }),
    db.subcontract.count({ where: { projectId: project.id } }),
    db.dailySiteReport.count({ where: { projectId: project.id } }),
    db.projectSnagItem.count({ where: { projectId: project.id, status: { not: "VERIFIED_CLOSED" } } }),
    db.projectDlpRecord.findUnique({ where: { projectId: project.id } }),
    db.projectControlRecord.count({ where: { projectId: project.id, kind: "CHARTER" } }),
    db.projectControlRecord.count({ where: { projectId: project.id, kind: "STAKEHOLDER" } }),
    db.projectControlRecord.count({ where: { projectId: project.id, kind: "LESSONS_LEARNED" } }),
    db.projectControlRecord.count({ where: { projectId: project.id, kind: "FINANCIAL_CLOSE", status: "APPROVED" } }),
  ]);

  const totalWeight = milestones.reduce((s: number, m: any) => s + Number(m.weight || 0), 0);
  const wbsBalanced = milestones.length > 0 && Math.abs(totalWeight - 100) <= 0.001;
  const stageCount = milestones.reduce((s: number, m: any) => s + (m.stages?.length || 0), 0);
  const hasLead = Boolean(project.projectManager || project.projectManagerId);
  const hasCommercialBasis = Boolean(project.contractId || Number(project.contractValue || 0) > 0);
  const isActivated = !["DRAFT", "PLANNED", "NOT_STARTED"].includes(project.status);
  const isClosingOrClosed = ["CLOSING", "COMPLETED", "ARCHIVED"].includes(project.status);
  const isCompletedOrArchived = ["COMPLETED", "ARCHIVED"].includes(project.status);
  const isArchived = project.status === "ARCHIVED";

  const gate1Checks: LifecycleCheckItem[] = [
    { key: "lead", labelEn: "Project Manager assigned", labelAr: "تعيين مدير المشروع", passed: hasLead },
    { key: "commercial", labelEn: "Contract / commercial model defined", labelAr: "تحديد العقد والنموذج التجاري", passed: hasCommercialBasis },
    { key: "charter", labelEn: "Charter / stakeholder governance logged", labelAr: "توثيق ميثاق المشروع وأصحاب المصلحة", passed: charterCount + stakeholderCount > 0 || isActivated },
  ];

  const gate2Checks: LifecycleCheckItem[] = [
    { key: "scope", labelEn: "Scope or BOQ defined", labelAr: "تحديد النطاق أو جدول الكميات", passed: scopeCount + boqCount > 0 },
    { key: "wbs", labelEn: "WBS weights balanced to 100%", labelAr: "توازن أوزان هيكل العمل 100%", passed: wbsBalanced && stageCount > 0 },
    { key: "baseline", labelEn: "Dual-control BASELINE approved", labelAr: "اعتماد خط الأساس المرجعي", passed: opts.hasBaseline },
  ];

  const hasMobilizationActivity = reqCount > 0 || subcontractCount > 0 || opts.physicalProgress > 0 || isActivated;
  const gate3Checks: LifecycleCheckItem[] = [
    { key: "activated", labelEn: "Execution plan activated", labelAr: "تفعيل خطة التنفيذ", passed: isActivated },
    { key: "mobilized", labelEn: "Resources / subcontracts mobilized", labelAr: "تعبئة الموارد أو مقاولي الباطن", passed: hasMobilizationActivity },
  ];

  const gate4Checks: LifecycleCheckItem[] = [
    { key: "field_ops", labelEn: "Field execution / DSRs active", labelAr: "تقارير الموقع والتنفيذ الميداني", passed: dsrCount > 0 || opts.physicalProgress > 0 },
    { key: "work_done", labelEn: "100% physical WBS progress", labelAr: "إنجاز فعلي 100% لهيكل العمل", passed: opts.physicalProgress >= 100 },
    { key: "resources_returned", labelEn: "Open requisitions & equipment cleared", labelAr: "إغلاق الطلبات وإرجاع المعدات", passed: counts.requests === 0 && counts.equipment === 0 && counts.assignments === 0 },
  ];

  const gate5Checks: LifecycleCheckItem[] = [
    { key: "certified", labelEn: "100% certified progress", labelAr: "اعتماد 100% من التقدم", passed: opts.certifiedProgress >= 100 },
    { key: "claims_clear", labelEn: "Pending IPC claims & VOs resolved", labelAr: "حسم المستخلصات وأوامر التغيير", passed: counts.claims === 0 && counts.changes === 0 },
    { key: "risks_clear", labelEn: "Open risks, issues & unreviewed time cleared", labelAr: "معالجة المخاطر ومراجعة الساعات", passed: counts.issues === 0 && counts.time === 0 },
  ];

  const pacIssued = Boolean(dlpRecord?.pacDate || dlpRecord?.status === "IN_DLP" || dlpRecord?.status === "FAC_ISSUED");
  const facIssued = Boolean(dlpRecord?.facDate || dlpRecord?.status === "FAC_ISSUED");
  const gate6Checks: LifecycleCheckItem[] = [
    { key: "snags", labelEn: "All quality punch-list snags closed", labelAr: "إغلاق جميع ملاحظات الفحص", passed: openSnags === 0 },
    { key: "handover", labelEn: "Formal HANDOVER approved", labelAr: "اعتماد التسليم الرسمي", passed: counts.handovers > 0 || isCompletedOrArchived },
    { key: "pac_fac", labelEn: "PAC / DLP / completion finalized", labelAr: "إتمام التسليم الابتدائي / النهائي", passed: isCompletedOrArchived || (pacIssued && facIssued) },
  ];

  const remainingFinancialBlockers = financialItems.reduce((sum, item) => sum + (item.count > 0 ? 1 : 0), 0);
  const gate7Checks: LifecycleCheckItem[] = [
    { key: "fin_blockers", labelEn: "Payables, payroll & invoices reconciled", labelAr: "تسوية المستحقات والرواتب والفواتير", passed: remainingFinancialBlockers === 0 },
    { key: "fin_close", labelEn: "FINANCIAL_CLOSE approved", labelAr: "اعتماد الإقفال المالي", passed: financialCloseCount > 0 || isArchived },
    { key: "lessons", labelEn: "Lessons learned captured", labelAr: "توثيق الدروس المستفادة", passed: lessonsCount > 0 || isArchived },
  ];

  const rawStages: Array<{
    id: LifecycleStageId;
    order: number;
    standardRef: string;
    titleEn: string;
    titleAr: string;
    targetTab: string;
    checks: LifecycleCheckItem[];
    done: boolean;
    blocked: boolean;
  }> = [
    {
      id: "INITIATION",
      order: 1,
      standardRef: "ISO 21502 §6.2 · PMI Initiating",
      titleEn: "Initiation & Charter",
      titleAr: "التأسيس والميثاق",
      targetTab: "overview",
      checks: gate1Checks,
      done: hasLead && hasCommercialBasis && (charterCount + stakeholderCount > 0 || isActivated),
      blocked: !hasLead || !hasCommercialBasis,
    },
    {
      id: "PLANNING_BASELINE",
      order: 2,
      standardRef: "ISO 21502 §7.2 · PMI Planning",
      titleEn: "Planning & Baseline",
      titleAr: "التخطيط وخط الأساس",
      targetTab: "wbs",
      checks: gate2Checks,
      done: opts.hasBaseline && isActivated,
      blocked: isActivated && !opts.hasBaseline,
    },
    {
      id: "MOBILIZATION",
      order: 3,
      standardRef: "FIDIC Cl. 4/6 · Resource Mobilization",
      titleEn: "Mobilization",
      titleAr: "التعبئة والموارد",
      targetTab: "requisitions",
      checks: gate3Checks,
      done: isActivated && (reqCount > 0 || subcontractCount > 0 || opts.physicalProgress > 0 || isClosingOrClosed),
      blocked: false,
    },
    {
      id: "EXECUTION",
      order: 4,
      standardRef: "PMI Executing · Field Delivery",
      titleEn: "Execution & Site Ops",
      titleAr: "التنفيذ الميداني",
      targetTab: "field",
      checks: gate4Checks,
      done: isCompletedOrArchived || (opts.physicalProgress >= 100 && counts.requests === 0 && counts.equipment === 0 && counts.assignments === 0),
      blocked: project.status === "ON_HOLD" || (opts.physicalProgress >= 100 && (counts.requests > 0 || counts.equipment > 0 || counts.assignments > 0)),
    },
    {
      id: "MONITORING_CONTROL",
      order: 5,
      standardRef: "PMI EVM & FIDIC IPC Control",
      titleEn: "Monitoring, EVM & IPC",
      titleAr: "الرقابة والقيمة المكتسبة",
      targetTab: "costs",
      checks: gate5Checks,
      done: isCompletedOrArchived || (opts.certifiedProgress >= 100 && counts.claims === 0 && counts.changes === 0 && counts.issues === 0 && counts.time === 0),
      blocked: counts.issues > 0 || counts.claims > 0 || counts.changes > 0,
    },
    {
      id: "HANDOVER_DLP",
      order: 6,
      standardRef: "FIDIC Cl. 10/11 · PAC & DLP",
      titleEn: "Handover & DLP",
      titleAr: "التسليم والضمان",
      targetTab: "controls",
      checks: gate6Checks,
      done: isArchived || (isCompletedOrArchived && counts.handovers > 0),
      blocked: isClosingOrClosed && !isCompletedOrArchived && (openSnags > 0 || !opts.canComplete),
    },
    {
      id: "CLOSEOUT",
      order: 7,
      standardRef: "ISO 21502 §6.5 · Financial Close",
      titleEn: "Closeout & Lessons",
      titleAr: "الإقفال والدروس المستفادة",
      targetTab: "controls",
      checks: gate7Checks,
      done: isArchived || (isCompletedOrArchived && financialCloseCount > 0 && remainingFinancialBlockers === 0),
      blocked: isCompletedOrArchived && remainingFinancialBlockers > 0,
    },
  ];

  // Determine sequential current gate
  let assignedCurrent = false;
  let currentStage: LifecycleStageId = "INITIATION";
  const stages: LifecycleStageSummary[] = rawStages.map((stage) => {
    const passedCount = stage.checks.filter((c) => c.passed).length;
    const progressPct = Math.round((passedCount / Math.max(1, stage.checks.length)) * 100);
    const blockerCount = stage.checks.filter((c) => !c.passed).length;

    let status: LifecycleGateStatus;
    if (stage.done && !assignedCurrent) {
      status = "COMPLETED";
    } else if (!assignedCurrent) {
      assignedCurrent = true;
      currentStage = stage.id;
      status = stage.blocked ? "BLOCKED" : "CURRENT";
    } else {
      status = "UPCOMING";
    }

    return {
      id: stage.id,
      order: stage.order,
      standardRef: stage.standardRef,
      titleEn: stage.titleEn,
      titleAr: stage.titleAr,
      status,
      progressPct,
      blockerCount,
      targetTab: stage.targetTab,
      checks: stage.checks,
    };
  });

  if (!assignedCurrent) {
    currentStage = "CLOSEOUT";
  }

  const completedGates = stages.filter((s) => s.status === "COMPLETED").length;
  const overallReadinessPct = Math.round(
    stages.reduce((sum, s) => sum + s.progressPct, 0) / stages.length
  );

  return {
    currentStage,
    completedGates,
    totalGates: stages.length,
    overallReadinessPct,
    stages,
  };
}
