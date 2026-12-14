import fs from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AccountingAutomationService } from "../server/services/accounting-automation.service";

const USERS_SEED_DATA = [
  { email: "director@gcm.com", name: "Tariq Al-Mansoor", role: "MD / Executive Director", password: "Password123!" },
  { email: "admin@gcm.com", name: "System Administrator", role: "Admin", password: "Password123!" },
  { email: "sales.manager@gcm.com", name: "Faisal Al-Otaibi", role: "Sales Manager", password: "Password123!" },
  { email: "salesperson@gcm.com", name: "Omar Farooq", role: "Salesperson", password: "Password123!" },
  { email: "teamlead@gcm.com", name: "Zaid Al-Harbi", role: "Team Lead", password: "Password123!" },
  { email: "pm@gcm.com", name: "Eng. Khalid Al-Ghamdi", role: "Project Manager", password: "Password123!" },
  { email: "supervisor@gcm.com", name: "Hassan Al-Zahrani", role: "Supervisor", password: "Password123!" },
  { email: "manpower@gcm.com", name: "Saad Al-Qarni", role: "Manpower Manager", password: "Password123!" },
  { email: "hr@gcm.com", name: "Noura Al-Shehri", role: "HR / Payroll", password: "Password123!" },
  { email: "fleet@gcm.com", name: "Majed Al-Dossary", role: "Fleet Manager", password: "Password123!" },
  { email: "procurement@gcm.com", name: "Yousef Al-Mutairi", role: "Procurement Manager", password: "Password123!" },
  { email: "finance@gcm.com", name: "Ibrahim Al-Najjar", role: "Finance Manager", password: "Password123!" },
  { email: "collector@gcm.com", name: "Bandar Al-Sulaiman", role: "Collector", password: "Password123!" },
  { email: "doccontroller@gcm.com", name: "Reem Al-Enazi", role: "Document Controller", password: "Password123!" },
  { email: "reports@gcm.com", name: "Mona Al-Khatib", role: "Reports User", password: "Password123!" },
  { email: "sysadmin@gcm.com", name: "Abdullah Al-Rasheed", role: "System Admin", password: "Password123!" },
  { email: "viewer@gcm.com", name: "Auditor / Guest Viewer", role: "Viewer", password: "Password123!" },
];

function resolveSeedDatasourceUrl(): string | undefined {
  const raw = (process.env.DATABASE_URL || "file:./dev.db").trim();
  if (/^(postgres|postgresql):\/\//i.test(raw)) return raw;
  const withoutScheme = raw.replace(/^file:/i, "").replace(/^sqlite:\/\//i, "");
  const cleanPath = withoutScheme.split("?")[0].trim();

  const prismaDevDb = path.resolve(process.cwd(), "prisma", "dev.db");
  const rootDevDb = path.resolve(process.cwd(), "dev.db");

  let absPath: string;
  if (
    !cleanPath ||
    cleanPath === "./dev.db" ||
    cleanPath === "dev.db" ||
    cleanPath === "./prisma/dev.db" ||
    cleanPath === "prisma/dev.db"
  ) {
    absPath = !fs.existsSync(prismaDevDb) && fs.existsSync(rootDevDb) ? rootDevDb : prismaDevDb;
  } else if (path.isAbsolute(cleanPath)) {
    absPath = cleanPath;
  } else {
    const cwdCandidate = path.resolve(process.cwd(), cleanPath);
    const prismaCandidate = path.resolve(process.cwd(), "prisma", cleanPath);
    absPath = !fs.existsSync(cwdCandidate) && fs.existsSync(prismaCandidate) ? prismaCandidate : cwdCandidate;
  }

  return `file:${absPath}?connection_limit=1`;
}

const resolvedSeedUrl = resolveSeedDatasourceUrl();
const prisma = new PrismaClient({
  ...(resolvedSeedUrl ? { datasources: { db: { url: resolvedSeedUrl } } } : {}),
});

async function clearEntireDatabase() {
  console.log("[1/4] Removing all existing seeded data across all ERP modules...");
  await prisma.$transaction([
    prisma.campBedAssignment.deleteMany(),
    prisma.campRoom.deleteMany(),
    prisma.accommodationCamp.deleteMany(),
    prisma.finalSettlement.deleteMany(),
    prisma.gosiRemittance.deleteMany(),
    prisma.manpowerVendorAccrual.deleteMany(),
    prisma.projectDlpRecord.deleteMany(),
    prisma.projectSnagItem.deleteMany(),
    prisma.projectRfi.deleteMany(),
    prisma.dailySiteReport.deleteMany(),
    prisma.projectWipRun.deleteMany(),
    prisma.subcontractBackcharge.deleteMany(),
    prisma.subcontractIpc.deleteMany(),
    prisma.subcontract.deleteMany(),
    prisma.boqMeasurement.deleteMany(),
    prisma.boqItem.deleteMany(),
    prisma.payrollLoanRecovery.deleteMany(),
    prisma.maintenancePartIssue.deleteMany(),
    prisma.equipmentDepreciationRun.deleteMany(),
    prisma.equipmentTimesheet.deleteMany(),
    prisma.equipmentInspection.deleteMany(),
    prisma.equipmentPmPlan.deleteMany(),
    prisma.equipmentFuelLog.deleteMany(),
    prisma.statutoryPayrollClaim.deleteMany(),
    prisma.payrollPolicy.deleteMany(),
    prisma.mfaChallenge.deleteMany(),
    prisma.mfaCredential.deleteMany(),
    prisma.projectMembership.deleteMany(),
    prisma.projectTimeEntry.deleteMany(),
    prisma.projectEquipmentDispatch.deleteMany(),
    prisma.projectRequisition.deleteMany(),
    prisma.contractBillingLedger.deleteMany(),
    prisma.taxCode.deleteMany(),
    prisma.glBudget.deleteMany(),
    prisma.accountingPeriod.deleteMany(),
    prisma.fiscalYear.deleteMany(),
    prisma.fxSettlement.deleteMany(),
    prisma.currencyRate.deleteMany(),
    prisma.financialAdjustment.deleteMany(),
    prisma.codShipment.deleteMany(),
    prisma.postDatedCheque.deleteMany(),
    prisma.bankReconciliationLine.deleteMany(),
    prisma.bankReconciliation.deleteMany(),
    prisma.bankAccount.deleteMany(),
    prisma.employeeContract.deleteMany(),
    prisma.payrollAdjustment.deleteMany(),
    prisma.workerLoan.deleteMany(),
    prisma.leaveRequest.deleteMany(),
    prisma.posPayment.deleteMany(),
    prisma.posSaleItem.deleteMany(),
    prisma.posSale.deleteMany(),
    prisma.posSession.deleteMany(),
    prisma.deliveryNoteItem.deleteMany(),
    prisma.salesOrderItem.deleteMany(),
    prisma.financeInvoiceLine.deleteMany(),
    prisma.payment.deleteMany(),
    prisma.paymentIdempotencyRecord.deleteMany(),
    prisma.fiscalDocument.deleteMany(),
    prisma.fiscalSequence.deleteMany(),
    prisma.financeInvoice.deleteMany(),
    prisma.deliveryNote.deleteMany(),
    prisma.salesOrder.deleteMany(),
    prisma.clientPriceOverride.deleteMany(),
    prisma.priceListItem.deleteMany(),
    prisma.priceList.deleteMany(),
    prisma.cycleCountItem.deleteMany(),
    prisma.cycleCount.deleteMany(),
    prisma.stockAdjustment.deleteMany(),
    prisma.stockTransfer.deleteMany(),
    prisma.warehouseStock.deleteMany(),
    prisma.vendorBillItem.deleteMany(),
    prisma.vendorBill.deleteMany(),
    prisma.siteMaterialRequisitionItem.deleteMany(),
    prisma.siteMaterialRequisition.deleteMany(),
    prisma.journalEntryLine.deleteMany(),
    prisma.journalEntry.deleteMany(),
    prisma.account.deleteMany(),
    prisma.invoiceReadyRecord.deleteMany(),
    prisma.invoiceRequest.deleteMany(),
    prisma.companyPayrollSource.deleteMany(),
    prisma.payrollBatchSource.deleteMany(),
    prisma.payrollReadyRecord.deleteMany(),
    prisma.payslip.deleteMany(),
    prisma.payrollBatch.deleteMany(),
    prisma.groupTimesheetWorker.deleteMany(),
    prisma.groupTimesheet.deleteMany(),
    prisma.attendance.deleteMany(),
    prisma.mobilizationRecord.deleteMany(),
    prisma.deploymentGroupWorker.deleteMany(),
    prisma.workerAssignment.deleteMany(),
    prisma.deploymentGroup.deleteMany(),
    prisma.manpowerRequirementLine.deleteMany(),
    prisma.manpowerRequirement.deleteMany(),
    prisma.workerCertification.deleteMany(),
    prisma.worker.deleteMany(),
    prisma.equipmentMaintenance.deleteMany(),
    prisma.equipmentUsage.deleteMany(),
    prisma.equipmentAssignment.deleteMany(),
    prisma.equipment.deleteMany(),
    prisma.grn.deleteMany(),
    prisma.poItem.deleteMany(),
    prisma.purchaseOrder.deleteMany(),
    prisma.materialMovement.deleteMany(),
    prisma.warehouse.deleteMany(),
    prisma.vendorQuoteBid.deleteMany(),
    prisma.material.deleteMany(),
    prisma.projectScope.deleteMany(),
    prisma.projectCost.deleteMany(),
    prisma.projectAmendment.deleteMany(),
    prisma.projectDocument.deleteMany(),
    prisma.projectAudit.deleteMany(),
    prisma.stageCostLineItem.deleteMany(),
    prisma.stage.deleteMany(),
    prisma.milestone.deleteMany(),
    prisma.contractScopeRoute.deleteMany(),
    prisma.projectControlRecord.deleteMany(),
    prisma.project.deleteMany(),
    prisma.transactionVersion.deleteMany(),
    prisma.transactionClientResponsibility.deleteMany(),
    prisma.transactionTerms.deleteMany(),
    prisma.transactionFinancialSummary.deleteMany(),
    prisma.transactionLineItem.deleteMany(),
    prisma.transactionParty.deleteMany(),
    prisma.transactionHeader.deleteMany(),
    prisma.proposalFollowUp.deleteMany(),
    prisma.proposalApproval.deleteMany(),
    prisma.proposalVersion.deleteMany(),
    prisma.proposal.deleteMany(),
    prisma.rfqMessage.deleteMany(),
    prisma.rfq.deleteMany(),
    prisma.contract.deleteMany(),
    prisma.contact.deleteMany(),
    prisma.client.deleteMany(),
    prisma.document.deleteMany(),
    prisma.notification.deleteMany(),
    prisma.consumedDownloadToken.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.numberingSequence.deleteMany(),
    prisma.systemSetting.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}

async function main() {
  const isPostgresUrl = /^(postgres|postgresql):\/\//i.test(process.env.DATABASE_URL || "");
  const isAiStudioHostedPreview =
    Boolean(process.env.K_SERVICE?.startsWith("ais-pre-")) &&
    process.env.GCM_ALLOW_EPHEMERAL_PREVIEW !== "false" &&
    !isPostgresUrl;
  const isExplicitPreview = process.env.GCM_ALLOW_EPHEMERAL_PREVIEW === "true" && !isPostgresUrl;
  const allowDemoSeed =
    process.env.NODE_ENV !== "production" || isAiStudioHostedPreview || isExplicitPreview;

  if (!allowDemoSeed) {
    throw new Error(
      "FATAL: prisma/seed-projects.ts is a destructive demo seed script and is forbidden in production."
    );
  }

  console.log("================================================================");
  console.log("🚀 CLEARING DATABASE SEED & RESEEDING PROJECT MODULE");
  console.log("================================================================");

  try {
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 15000;");
    await prisma.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
    await prisma.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
  } catch (e) {
    console.warn("Could not set SQLite pragmas:", e);
  }

  await clearEntireDatabase();

  // 2. Essential system records (Users, System Settings, Chart of Accounts)
  console.log("[2/4] Seeding role users, system settings, and chart of accounts...");
  const passwordHash = await bcrypt.hash("Password123!", 10);
  const usersByRole = new Map<string, any>();
  const allUsers: any[] = [];
  for (const u of USERS_SEED_DATA) {
    const user = await prisma.user.create({
      data: {
        email: u.email.normalize("NFC").trim().toLowerCase().normalize("NFC"),
        name: u.name,
        role: u.role,
        passwordHash,
        isActive: true,
      },
    });
    allUsers.push(user);
    usersByRole.set(u.role, user);
  }

  const director = usersByRole.get("MD / Executive Director")!;
  const admin = usersByRole.get("Admin")!;
  const pm = usersByRole.get("Project Manager")!;
  const supervisor = usersByRole.get("Supervisor")!;
  const finance = usersByRole.get("Finance Manager")!;

  await prisma.systemSetting.createMany({
    data: [
      { key: "company_name", value: "Gulf Contracting & Manpower Co. (AMOAGC)" },
      { key: "company_name_ar", value: "شركة الخليج للمقاولات والقوى العاملة (أموآجك)" },
      { key: "company_vat_number", value: "310482910300003" },
      { key: "company_cr_number", value: "4700019284" },
      { key: "company_city", value: "Yanbu Industrial City, KSA" },
      { key: "default_currency", value: "SAR" },
      { key: "default_vat_rate", value: "15" },
    ],
  });

  await AccountingAutomationService.ensureChartOfAccounts();

  // 3. Minimal Clients, Subcontract Vendors & Project Contracts required by Project FKs
  console.log("[3/4] Seeding project clients, subcontract vendors, and linked contracts...");
  const clientAramco = await prisma.client.create({
    data: {
      code: "CL-PRJ-001",
      name: "Saudi Aramco — Yanbu Refinery Division",
      type: "CLIENT",
      city: "Yanbu Industrial City",
      country: "Saudi Arabia",
      vatNumber: "300001122300003",
      crNumber: "2052001010",
      email: "projects@yanburefinery.example.sa",
      phone: "+966-14-396-0100",
      status: "ACTIVE",
    },
  });

  const clientSabic = await prisma.client.create({
    data: {
      code: "CL-PRJ-002",
      name: "SABIC YANSAB Petrochemical Complex",
      type: "CLIENT",
      city: "Yanbu Industrial City",
      country: "Saudi Arabia",
      vatNumber: "300004455600003",
      crNumber: "4700009812",
      email: "capital.projects@yansab.example.sa",
      phone: "+966-14-325-4400",
      status: "ACTIVE",
    },
  });

  const clientRc = await prisma.client.create({
    data: {
      code: "CL-PRJ-003",
      name: "Royal Commission for Jubail & Yanbu (RCJY)",
      type: "CLIENT",
      city: "Yanbu Industrial City",
      country: "Saudi Arabia",
      vatNumber: "300007788900003",
      crNumber: "4700001100",
      email: "infrastructure@rcjy.example.sa",
      phone: "+966-14-321-6000",
      status: "ACTIVE",
    },
  });

  const clientMaaden = await prisma.client.create({
    data: {
      code: "CL-PRJ-004",
      name: "Ma'aden Phosphate & Mining Operations",
      type: "CLIENT",
      city: "Wa'ad Al-Shamal",
      country: "Saudi Arabia",
      vatNumber: "300009911200003",
      crNumber: "1010164391",
      email: "engineering@maaden.example.sa",
      phone: "+966-11-874-8000",
      status: "ACTIVE",
    },
  });

  const vendorSteel = await prisma.client.create({
    data: {
      code: "VND-SUB-001",
      name: "Al-Jazirah Industrial Steel & Piping Co.",
      type: "VENDOR",
      city: "Yanbu Industrial City",
      country: "Saudi Arabia",
      vatNumber: "310293847500003",
      crNumber: "4700024110",
      email: "contracts@aljazirah-steel.example.sa",
      phone: "+966-14-391-2240",
      status: "ACTIVE",
    },
  });

  const vendorMep = await prisma.client.create({
    data: {
      code: "VND-SUB-002",
      name: "Red Sea Electromechanical & Instrumentation Est.",
      type: "VENDOR",
      city: "Jeddah",
      country: "Saudi Arabia",
      vatNumber: "310884726100003",
      crNumber: "4030289144",
      email: "billing@redseamep.example.sa",
      phone: "+966-12-654-8820",
      status: "ACTIVE",
    },
  });

  const contract1 = await prisma.contract.create({
    data: {
      code: "CNT-2026-0001",
      clientId: clientAramco.id,
      title: "Yanbu Refinery Tank Farm Expansion — EPC Civil & Mechanical",
      description: "FIDIC Red Book Lump-Sum EPC framework for Tank Farm Sector B foundation, bund wall, and interconnecting piping.",
      value: 4800000,
      type: "Project",
      status: "ACTIVE",
      startDate: new Date("2026-01-15"),
      endDate: new Date("2026-12-31"),
    },
  });

  const contract2 = await prisma.contract.create({
    data: {
      code: "CNT-2026-0002",
      clientId: clientSabic.id,
      title: "YANSAB Pipe Rack Extension & Structural Tie-Ins",
      description: "Remeasurable Unit-Rate BOQ contract for heavy steel pipe racks, fireproofing, and hydro-tested tie-ins.",
      value: 3250000,
      type: "Project",
      status: "ACTIVE",
      startDate: new Date("2026-02-01"),
      endDate: new Date("2026-11-30"),
    },
  });

  const contract3 = await prisma.contract.create({
    data: {
      code: "CNT-2026-0003",
      clientId: clientRc.id,
      title: "RCJY Substation 14B Civil & MEP Upgrade",
      description: "Cost-Plus industrial electrical substation reinforcement, HVAC cooling, and SCADA cabling package.",
      value: 2150000,
      type: "Project",
      status: "ACTIVE",
      startDate: new Date("2025-09-01"),
      endDate: new Date("2026-08-31"),
    },
  });

  const contract4 = await prisma.contract.create({
    data: {
      code: "CNT-2026-0004",
      clientId: clientMaaden.id,
      title: "Ma'aden Conveyor Line 3 Structural Rehabilitation",
      description: "Time & Material shutdown rehabilitation for ore conveyor trusses, walkways, and dust-suppression housings.",
      value: 1650000,
      type: "Project",
      status: "ACTIVE",
      startDate: new Date("2026-07-01"),
      endDate: new Date("2027-02-28"),
    },
  });

  const contract5 = await prisma.contract.create({
    data: {
      code: "CNT-2025-0009",
      clientId: clientRc.id,
      title: "Yanbu Port Utilities Metering & Cathodic Protection",
      description: "Completed lump-sum turnkey utilities metering stations and impressed-current cathodic protection system.",
      value: 1400000,
      type: "Project",
      status: "ACTIVE",
      startDate: new Date("2025-02-01"),
      endDate: new Date("2025-11-30"),
    },
  });

  // 4. Reseed Project Module (5 comprehensive projects covering all lifecycle stages & billing models)
  console.log("[4/4] Seeding Project module (Projects, WBS, BOQ, Subcontracts, WIP, IPCs, Field Ops, Controls)...");

  const assignTeam = async (projectId: string) => {
    for (const member of [pm, supervisor]) {
      await prisma.projectMembership.create({
        data: {
          projectId,
          userId: member.id,
          assignedBy: admin.name,
        },
      });
    }
  };

  // =========================================================================
  // PROJECT 1: ACTIVE (Mid-Execution, Lump Sum FIDIC IPC, 62% progress)
  // =========================================================================
  const p1 = await prisma.project.create({
    data: {
      code: "PRJ-2026-0001",
      contractId: contract1.id,
      clientId: clientAramco.id,
      poReference: "PO-ARAMCO-450091827",
      projectManager: pm.name,
      projectManagerId: pm.id,
      billingModel: "LUMP_SUM_IPC",
      site: "Yanbu Refinery — Tank Farm Sector B",
      location: "Yanbu Industrial City, Western Province, KSA",
      title: "Yanbu Refinery Tank Farm Expansion",
      description: "Turnkey civil foundations, concrete bund walls, firewater ring main, and mechanical tank tie-ins.",
      priority: "HIGH",
      startDate: "2026-01-15",
      targetEndDate: "2026-12-31",
      status: "ACTIVE",
      progress: 62,
      contractValue: 4800000,
      estimatedCost: 3600000,
      actualCost: 2145000,
      notes: "Flagship FIDIC lump-sum execution project under active monthly IPC certification.",
    },
  });
  await assignTeam(p1.id);

  await prisma.projectScope.createMany({
    data: [
      {
        projectId: p1.id,
        title: "Civil Foundations & Reinforced Concrete Bund Walls",
        description: "Excavation, soil compaction, ring-beam foundations, and chemical-resistant bund lining.",
        quantity: 1,
        unit: "LUMPSUM",
        contractValue: 1800000,
        notes: "Includes Aramco SAES-Q-001 concrete testing compliance.",
      },
      {
        projectId: p1.id,
        title: "Interconnecting Process Piping & Firewater Ring Main",
        description: "CS/SS piping fabrication, NDT radiography, hydro-testing, and tie-in spools.",
        quantity: 1,
        unit: "LUMPSUM",
        contractValue: 2100000,
        notes: "ASME B31.3 inspection hold points enforced.",
      },
      {
        projectId: p1.id,
        title: "Instrumentation, Pre-Commissioning & Handover Package",
        description: "Radar level transmitters, ESD valve loop checks, and final red-line as-built dossiers.",
        quantity: 1,
        unit: "LUMPSUM",
        contractValue: 900000,
      },
    ],
  });

  const p1m1 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0001-1",
      projectId: p1.id,
      name: "M1: Mobilization, Surveying & Foundations",
      description: "Site fencing, dewatering, excavation, and tank ring-wall concrete pours.",
      estimatedValue: 1200000,
      estimatedCost: 900000,
      actualCost: 870000,
      weight: 25,
      billingMethod: "MILESTONE_BASED",
      plannedStartDate: "2026-01-15",
      plannedEndDate: "2026-04-15",
      actualStartDate: "2026-01-15",
      actualEndDate: "2026-04-10",
      progress: 100,
      approvedProgress: 100,
      status: "APPROVED",
      approvalStatus: "APPROVED",
      invoiceStatus: "INVOICED",
    },
  });
  const p1m1s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0001-1-1",
      milestoneId: p1m1.id,
      name: "Site Mobilization & Earthworks",
      estimatedValue: 500000,
      actualCost: 365000,
      progress: 100,
      weight: 45,
      approvedProgress: 100,
      status: "COMPLETED",
      billingEligibility: true,
      invoiceRequestStatus: "APPROVED",
      plannedStartDate: "2026-01-15",
      plannedEndDate: "2026-02-28",
      actualStartDate: "2026-01-15",
      actualEndDate: "2026-02-25",
      estMaterials: 120000,
      estManpower: 150000,
      estEquipment: 110000,
      actMaterials: 115000,
      actManpower: 145000,
      actEquipment: 105000,
    },
  });
  const p1m1s2 = await prisma.stage.create({
    data: {
      code: "STG-2026-0001-1-2",
      milestoneId: p1m1.id,
      name: "Ring-Beam Foundations & Bund Concrete",
      estimatedValue: 700000,
      actualCost: 505000,
      progress: 100,
      weight: 55,
      approvedProgress: 100,
      status: "COMPLETED",
      billingEligibility: true,
      invoiceRequestStatus: "APPROVED",
      plannedStartDate: "2026-03-01",
      plannedEndDate: "2026-04-15",
      actualStartDate: "2026-02-26",
      actualEndDate: "2026-04-10",
      estMaterials: 260000,
      estManpower: 180000,
      estEquipment: 80000,
      actMaterials: 255000,
      actManpower: 172000,
      actEquipment: 78000,
    },
  });

  const p1m2 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0001-2",
      projectId: p1.id,
      name: "M2: Mechanical Piping & Firewater Ring Main",
      description: "Spool fabrication, welding, 100% RT NDT, coating, and hydro-testing.",
      estimatedValue: 2160000,
      estimatedCost: 1620000,
      actualCost: 1185000,
      weight: 45,
      billingMethod: "MILESTONE_BASED",
      plannedStartDate: "2026-04-16",
      plannedEndDate: "2026-09-30",
      actualStartDate: "2026-04-14",
      progress: 75,
      approvedProgress: 68,
      status: "IN_PROGRESS",
      approvalStatus: "PENDING",
      invoiceStatus: "PARTIALLY_INVOICED",
    },
  });
  const p1m2s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0001-2-1",
      milestoneId: p1m2.id,
      name: "Piping Spool Fabrication & Erection",
      estimatedValue: 1300000,
      actualCost: 825000,
      progress: 85,
      weight: 60,
      approvedProgress: 80,
      status: "IN_PROGRESS",
      billingEligibility: true,
      invoiceRequestStatus: "PARTIALLY_INVOICED",
      plannedStartDate: "2026-04-16",
      plannedEndDate: "2026-07-31",
      actualStartDate: "2026-04-14",
      estMaterials: 420000,
      estManpower: 320000,
      estSubcontractor: 240000,
      actMaterials: 390000,
      actManpower: 265000,
      actSubcontractor: 170000,
    },
  });
  const p1m2s2 = await prisma.stage.create({
    data: {
      code: "STG-2026-0001-2-2",
      milestoneId: p1m2.id,
      name: "NDT Inspection, Hydro-Testing & Coating",
      estimatedValue: 860000,
      actualCost: 360000,
      progress: 60,
      weight: 40,
      approvedProgress: 50,
      status: "IN_PROGRESS",
      billingEligibility: false,
      invoiceRequestStatus: "UNINVOICED",
      plannedStartDate: "2026-07-15",
      plannedEndDate: "2026-09-30",
      actualStartDate: "2026-07-20",
      estMaterials: 180000,
      estManpower: 260000,
      estEquipment: 200000,
      actMaterials: 110000,
      actManpower: 155000,
      actEquipment: 95000,
    },
  });

  const p1m3 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0001-3",
      projectId: p1.id,
      name: "M3: Instrumentation, Commissioning & Handover",
      description: "Loop testing, ESD integration, punch-list clearance, and PAC issuance.",
      estimatedValue: 1440000,
      estimatedCost: 1080000,
      actualCost: 90000,
      weight: 30,
      billingMethod: "MILESTONE_BASED",
      plannedStartDate: "2026-10-01",
      plannedEndDate: "2026-12-31",
      progress: 10,
      approvedProgress: 5,
      status: "IN_PROGRESS",
      approvalStatus: "PENDING",
      invoiceStatus: "UNINVOICED",
    },
  });
  const p1m3s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0001-3-1",
      milestoneId: p1m3.id,
      name: "E&I Cable Pulling & Instrument Hook-Up",
      estimatedValue: 900000,
      actualCost: 90000,
      progress: 15,
      weight: 60,
      approvedProgress: 10,
      status: "IN_PROGRESS",
      plannedStartDate: "2026-10-01",
      plannedEndDate: "2026-11-30",
      estMaterials: 310000,
      estManpower: 280000,
      estSubcontractor: 150000,
      actMaterials: 55000,
      actManpower: 35000,
    },
  });
  await prisma.stage.create({
    data: {
      code: "STG-2026-0001-3-2",
      milestoneId: p1m3.id,
      name: "Pre-Commissioning, Punch-List & PAC Dossier",
      estimatedValue: 540000,
      actualCost: 0,
      progress: 0,
      weight: 40,
      approvedProgress: 0,
      status: "NOT_STARTED",
      plannedStartDate: "2026-12-01",
      plannedEndDate: "2026-12-31",
      estManpower: 220000,
      estOverhead: 120000,
    },
  });

  await prisma.stageCostLineItem.createMany({
    data: [
      { stageId: p1m1s2.id, category: "MATERIALS", isActual: false, itemName: "SRC C40 Ready-Mix Concrete", unit: "m3", quantity: 420, unitPrice: 410 },
      { stageId: p1m1s2.id, category: "MATERIALS", isActual: true, itemName: "SRC C40 Ready-Mix Concrete (Delivered)", unit: "m3", quantity: 415, unitPrice: 410 },
      { stageId: p1m2s1.id, category: "MATERIALS", isActual: true, itemName: "API 5L Gr.B Carbon Steel Pipe 12-inch", unit: "m", quantity: 850, unitPrice: 458.82 },
      { stageId: p1m2s1.id, category: "MANPOWER", isActual: true, itemName: "6G Certified TIG/SMAW Welding Crew", unit: "HRS", quantity: 3500, unitPrice: 75.71 },
    ],
  });

  await prisma.projectCost.createMany({
    data: [
      {
        code: "PCOST-2026-0001",
        projectId: p1.id,
        stageId: p1m1s1.id,
        category: "Equipment",
        description: "Excavator, vibratory roller, and site dewatering pumps",
        quantity: 35,
        unit: "DAYS",
        unitCost: 3000,
        estimatedCost: 110000,
        actualCost: 105000,
        supplier: "GCM Fleet Operations",
        sourceModule: "PROJECTS",
      },
      {
        code: "PCOST-2026-0002",
        projectId: p1.id,
        stageId: p1m1s2.id,
        category: "Materials",
        description: "SRC concrete, epoxy-coated rebar, and waterstops",
        quantity: 1,
        unit: "LOT",
        unitCost: 505000,
        estimatedCost: 520000,
        actualCost: 505000,
        supplier: "Yanbu ReadyMix & Steel",
        sourceModule: "PROJECTS",
      },
      {
        code: "PCOST-2026-0003",
        projectId: p1.id,
        stageId: p1m2s1.id,
        category: "Subcontractor",
        description: "Certified piping fabrication & heavy lifting subcontract (IPC-01)",
        quantity: 1,
        unit: "LOT",
        unitCost: 825000,
        estimatedCost: 840000,
        actualCost: 825000,
        supplier: vendorSteel.name,
        sourceModule: "SUBCONTRACT",
      },
      {
        code: "PCOST-2026-0004",
        projectId: p1.id,
        stageId: p1m2s2.id,
        category: "Manpower",
        description: "NDT radiography crew & hydro-test technicians",
        quantity: 1,
        unit: "LOT",
        unitCost: 360000,
        estimatedCost: 380000,
        actualCost: 360000,
        supplier: "GCM Site Operations",
        sourceModule: "PROJECTS",
      },
      {
        code: "PCOST-2026-0005",
        projectId: p1.id,
        stageId: p1m3s1.id,
        category: "Materials",
        description: "Armored instrumentation cable drums & junction boxes",
        quantity: 1,
        unit: "LOT",
        unitCost: 350000,
        estimatedCost: 360000,
        actualCost: 350000,
        supplier: vendorMep.name,
        sourceModule: "PROJECTS",
      },
    ],
  });

  // BOQ Items & Measurements for P1
  const p1boq1 = await prisma.boqItem.create({
    data: {
      code: "BOQ-2026-0001-01",
      projectId: p1.id,
      stageId: p1m1s2.id,
      section: "Civil Works",
      itemNo: "1.1",
      description: "Reinforced Concrete Tank Ring-Beam Foundation (C40 SRC)",
      unit: "m3",
      contractQty: 450,
      unitRate: 2200,
      contractAmount: 990000,
      costCode: "MATERIALS",
      estimatedUnitCost: 1620,
      measuredQty: 450,
      certifiedQty: 450,
    },
  });
  const p1boq2 = await prisma.boqItem.create({
    data: {
      code: "BOQ-2026-0001-02",
      projectId: p1.id,
      stageId: p1m2s1.id,
      section: "Mechanical & Piping",
      itemNo: "2.1",
      description: "Supply, Fabricate & Erect 12-inch CS Process Piping",
      unit: "m",
      contractQty: 1000,
      unitRate: 1650,
      contractAmount: 1650000,
      costCode: "MANPOWER",
      estimatedUnitCost: 1210,
      measuredQty: 840,
      certifiedQty: 780,
    },
  });
  await prisma.boqMeasurement.createMany({
    data: [
      {
        code: "MEAS-2026-0001-01",
        boqItemId: p1boq1.id,
        projectId: p1.id,
        previousQty: 0,
        currentQty: 450,
        cumulativeQty: 450,
        measuredAmount: 990000,
        status: "INVOICED",
        measuredBy: pm.name,
        notes: "Joint survey verified by Aramco QA/QC inspector.",
      },
      {
        code: "MEAS-2026-0001-02",
        boqItemId: p1boq2.id,
        projectId: p1.id,
        previousQty: 500,
        currentQty: 280,
        cumulativeQty: 780,
        measuredAmount: 462000,
        status: "CERTIFIED",
        measuredBy: pm.name,
        notes: "Isometric sheets ISO-101 through ISO-142 hydro-tested.",
      },
    ],
  });

  // Subcontract + IPCs + Backcharge for P1
  const p1sub = await prisma.subcontract.create({
    data: {
      code: "SUB-2026-0001",
      projectId: p1.id,
      stageId: p1m2s1.id,
      vendorId: vendorSteel.id,
      title: "Heavy Piping Spool Fabrication & Erection Subcontract",
      trade: "Mechanical",
      contractValue: 1150000,
      retentionPct: 10,
      advanceAmount: 115000,
      advanceRecoveryPct: 10,
      startDate: "2026-04-10",
      endDate: "2026-10-15",
      status: "ACTIVE",
      notes: "Back-to-back FIDIC payment terms with 10% retention.",
    },
  });
  await prisma.subcontractIpc.createMany({
    data: [
      {
        code: "SIPC-2026-0001-01",
        subcontractId: p1sub.id,
        projectId: p1.id,
        periodLabel: "2026-06",
        cumulativeWorkVal: 480000,
        previousWorkVal: 0,
        currentWorkVal: 480000,
        retentionDeducted: 48000,
        advanceDeducted: 48000,
        backchargesDeducted: 0,
        netPayable: 384000,
        vatAmount: 57600,
        grossPayable: 441600,
        status: "APPROVED",
        submittedById: pm.id,
        approvedBy: finance.name,
        notes: "Certified spools Batch 1 & 2.",
      },
      {
        code: "SIPC-2026-0001-02",
        subcontractId: p1sub.id,
        projectId: p1.id,
        periodLabel: "2026-08",
        cumulativeWorkVal: 790000,
        previousWorkVal: 480000,
        currentWorkVal: 310000,
        retentionDeducted: 31000,
        advanceDeducted: 31000,
        backchargesDeducted: 12500,
        netPayable: 235500,
        vatAmount: 35325,
        grossPayable: 270825,
        status: "PENDING",
        submittedById: pm.id,
        notes: "Awaiting Finance verification with crane standby backcharge applied.",
      },
    ],
  });
  await prisma.subcontractBackcharge.create({
    data: {
      code: "BC-2026-0001",
      subcontractId: p1sub.id,
      projectId: p1.id,
      description: "Rework scaffolding & site crane standby caused by delayed weld NDT clearance",
      amount: 12500,
      status: "OPEN",
      createdBy: pm.name,
    },
  });

  // WIP Run & Billing Claims (IPCs) for P1
  await prisma.projectWipRun.create({
    data: {
      code: "WIP-2026-0001-08",
      projectId: p1.id,
      periodMonth: "2026-08",
      contractValue: 4800000,
      certifiedProgressPct: 57.1,
      earnedRevenueToDate: 2740800,
      billedRevenueToDate: 2400000,
      wipPositionType: "UNBILLED_ASSET",
      wipAmount: 340800,
      postedBy: finance.name,
    },
  });

  await prisma.invoiceRequest.createMany({
    data: [
      {
        code: "IPC-2026-0001-01",
        projectId: p1.id,
        milestoneId: p1m1.id,
        requestType: "PROGRESS_BILLING",
        description: "IPC #01 — Foundations & Mobilization 100% Certified",
        progressPercent: 25,
        cumulativeWorkVal: 1200000,
        previousWorkVal: 0,
        currentWorkVal: 1200000,
        retentionRate: 10,
        retentionDeducted: 120000,
        advanceDeducted: 0,
        netPayable: 1080000,
        amount: 1080000,
        status: "APPROVED",
        requestedById: pm.id,
        approvedById: finance.id,
      },
      {
        code: "IPC-2026-0001-02",
        projectId: p1.id,
        milestoneId: p1m2.id,
        requestType: "PROGRESS_BILLING",
        description: "IPC #02 — Mechanical Piping & Hydro-Test Progress Valuation",
        progressPercent: 55,
        cumulativeWorkVal: 2640000,
        previousWorkVal: 1200000,
        currentWorkVal: 1440000,
        retentionRate: 10,
        retentionDeducted: 144000,
        advanceDeducted: 0,
        netPayable: 1296000,
        amount: 1296000,
        status: "PENDING",
        requestedById: pm.id,
      },
    ],
  });

  // Variation Orders (Amendments) for P1
  await prisma.projectAmendment.createMany({
    data: [
      {
        code: "VO-2026-0001-01",
        projectId: p1.id,
        type: "Scope Change",
        description: "Additional acid-resistant epoxy bund coating per revised HSE directive",
        valueChange: 185000,
        budgetChange: 135000,
        timeExtensionDays: 10,
        targetStageId: p1m1s2.id,
        budgetCategory: "MATERIALS",
        status: "APPROVED",
        approvedBy: director.name,
        effectiveDate: "2026-04-05",
        reason: "Client environmental containment upgrade",
      },
      {
        code: "VO-2026-0001-02",
        projectId: p1.id,
        type: "Value Increase",
        description: "Upgrade firewater isolation valves from manual to pneumatic ESD actuators",
        valueChange: 240000,
        budgetChange: 175000,
        timeExtensionDays: 14,
        targetStageId: p1m3s1.id,
        budgetCategory: "MATERIALS",
        status: "PENDING",
        effectiveDate: "2026-09-01",
        reason: "Aramco Process Safety enhancement request",
      },
    ],
  });

  // Field Ops (DSRs, RFIs, Snags, DLP) for P1
  await prisma.dailySiteReport.createMany({
    data: [
      {
        code: "DSR-2026-0001-01",
        projectId: p1.id,
        reportDate: "2026-08-22",
        weather: "Clear / Sunny",
        tempHighC: 42,
        manpowerCount: 48,
        equipmentCount: 6,
        workSummary: "Completed 18 butt-welds on 12-inch firewater header; 100% RT clearance on Line FW-204.",
        safetyNotes: "Zero LTI. Heat-stress midday break enforced 12:00–15:00.",
        preparedBy: supervisor.name,
      },
      {
        code: "DSR-2026-0001-02",
        projectId: p1.id,
        reportDate: "2026-08-23",
        weather: "Hot / Breezy",
        tempHighC: 43,
        manpowerCount: 52,
        equipmentCount: 7,
        workSummary: "Installed pipe supports PS-41 to PS-58; commenced hydro-test manifold setup for Loop B.",
        safetyNotes: "Toolbox talk on high-pressure hydro-test barricading completed.",
        delaysNotes: "45 min work permit renewal delay at North Gate.",
        preparedBy: supervisor.name,
      },
    ],
  });

  await prisma.projectRfi.createMany({
    data: [
      {
        code: "RFI-2026-0001-01",
        projectId: p1.id,
        stageId: p1m2s1.id,
        subject: "Tie-in elevation clash between Firewater Header and Existing Cable Trench",
        question: "Confirm approval to offset FW-208 elevation by +250mm using 45-degree elbows per attached sketch SK-14.",
        discipline: "Mechanical",
        priority: "HIGH",
        status: "ANSWERED",
        response: "Approved by Client Lead Piping Engineer; update red-line isometric ISO-118 accordingly.",
        dueDate: "2026-08-18",
        raisedBy: pm.name,
        answeredBy: "Aramco PMT Lead",
        answeredAt: new Date("2026-08-16T10:30:00Z"),
      },
      {
        code: "RFI-2026-0001-02",
        projectId: p1.id,
        stageId: p1m3s1.id,
        subject: "ESD Junction Box Hazardous Area Gland Specification",
        question: "Please confirm Ex-d IIC dual-certified brass glands for Zone 1 transmitter marshalling box JB-04.",
        discipline: "Electrical / E&I",
        priority: "NORMAL",
        status: "OPEN",
        dueDate: "2026-09-10",
        raisedBy: pm.name,
      },
    ],
  });

  await prisma.projectSnagItem.createMany({
    data: [
      {
        code: "SNAG-2026-0001-01",
        projectId: p1.id,
        stageId: p1m1s2.id,
        title: "Minor epoxy topcoat pinholes along West Bund expansion joint",
        location: "Tank Farm Sector B — West Bund Wall",
        discipline: "Civil",
        severity: "MINOR",
        status: "VERIFIED_CLOSED",
        assignedTo: supervisor.name,
        dueDate: "2026-05-15",
        rectificationNotes: "Sanded, recoated 250 microns DFT, holiday test passed.",
        verifiedBy: "QA/QC Inspector",
        verifiedAt: new Date("2026-05-14T11:00:00Z"),
        createdBy: pm.name,
      },
      {
        code: "SNAG-2026-0001-02",
        projectId: p1.id,
        stageId: p1m2s2.id,
        title: "Missing stainless steel tag plates on isolation valves HV-211 to HV-214",
        location: "Manifold Pit B2",
        discipline: "Mechanical",
        severity: "MINOR",
        status: "OPEN",
        assignedTo: supervisor.name,
        dueDate: "2026-09-15",
        createdBy: pm.name,
      },
    ],
  });

  await prisma.projectDlpRecord.create({
    data: {
      code: "DLP-2026-0001",
      projectId: p1.id,
      dlpMonths: 12,
      pacRetentionPct: 50,
      facRetentionPct: 50,
      status: "PRE_PAC",
      notes: "12-month Defects Liability Period commences upon Provisional Acceptance Certificate (PAC).",
    },
  });

  // Project Controls (Charter, Stakeholder, Approved Baseline, Risk) for P1
  await prisma.projectControlRecord.createMany({
    data: [
      {
        projectId: p1.id,
        kind: "CHARTER",
        title: "Project Charter & Execution Mandate — Yanbu Tank Farm",
        description: "Authorized project execution charter defining scope boundaries, HSE KPIs, and authority matrix.",
        status: "APPROVED",
        reference: "CHR-2026-0001",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p1.id,
        kind: "STAKEHOLDER",
        title: "Client PMT & Statutory Stakeholder Matrix",
        description: "Aramco PMT, HSE Fire Prevention, QA/QC Inspection, and Yanbu Port Authority contacts.",
        status: "APPROVED",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p1.id,
        kind: "BASELINE",
        title: "Rev 0 Approved Execution Baseline (SAR 3.60M Budget)",
        description: "Dual-control approved baseline locking WBS weights (100%) and stage cost budgets.",
        status: "APPROVED",
        amount: 3600000,
        reference: "BL-2026-0001-R0",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
        payload: JSON.stringify({ contractValue: 4800000, estimatedCost: 3600000 }),
      },
      {
        projectId: p1.id,
        kind: "RISK",
        title: "Long-lead ESD valve actuator import customs clearance",
        description: "Potential 2-week delivery slip on European pneumatic actuators; air-freight contingency priced.",
        status: "OPEN",
        amount: 45000,
        targetDate: "2026-10-15",
        ownerId: pm.id,
        createdById: pm.id,
        payload: JSON.stringify({ probability: "MEDIUM", impact: "HIGH" }),
      },
    ],
  });

  // Independent Project Resource Requisition for P1
  await prisma.projectRequisition.create({
    data: {
      code: "PREQ-2026-0001",
      projectId: p1.id,
      stageId: p1m2s2.id,
      fulfilmentMode: "PROJECT",
      kind: "MATERIAL",
      title: "Hydro-test blind flanges, gaskets & calibrated pressure gauges",
      details: JSON.stringify({
        items: [
          { description: "12-inch Class 300 Spectacle Blind Flanges", quantity: 8, unit: "PCS", estimatedCost: 1450 },
          { description: "Calibrated Digital Pressure Recorders (0–40 bar)", quantity: 3, unit: "EA", estimatedCost: 2800 },
        ],
        fulfilments: [],
      }),
      startDate: new Date("2026-09-01"),
      status: "SUBMITTED",
      requesterId: pm.id,
      requestedBy: pm.name,
      idempotencyKey: "seed-prj-0001-req-01",
      payloadHash: "seed-prj-0001-req-01",
    },
  });

  await prisma.projectDocument.createMany({
    data: [
      {
        code: "PDOC-2026-0001-01",
        projectId: p1.id,
        category: "DRAWING",
        title: "IFC Structural & Piping GA Drawings Rev 2",
        fileUrl: "https://gcm-cloud-storage.internal/projects/PRJ-2026-0001/ifc-ga-rev2.pdf",
        notes: "Approved for Construction stamp verified.",
      },
      {
        code: "PDOC-2026-0001-02",
        projectId: p1.id,
        category: "HSE_PLAN",
        title: "Site HSE & Hot-Work Permit Execution Plan",
        fileUrl: "https://gcm-cloud-storage.internal/projects/PRJ-2026-0001/hse-plan.pdf",
        notes: "Approved by Aramco Loss Prevention.",
      },
    ],
  });

  await prisma.projectAudit.createMany({
    data: [
      {
        code: "PAUD-2026-0001-01",
        projectId: p1.id,
        action: "Project Mobilized",
        description: "Project PRJ-2026-0001 activated under CNT-2026-0001 with approved Rev 0 baseline.",
        performedBy: pm.name,
      },
      {
        code: "PAUD-2026-0001-02",
        projectId: p1.id,
        action: "IPC #01 Certified",
        description: "Milestone M1 100% certified; IPC-2026-0001-01 approved for SAR 1,080,000 net payable.",
        performedBy: finance.name,
      },
    ],
  });

  // =========================================================================
  // PROJECT 2: ACTIVE (Advanced Execution, Unit Rate BOQ, 78% progress)
  // =========================================================================
  const p2 = await prisma.project.create({
    data: {
      code: "PRJ-2026-0002",
      contractId: contract2.id,
      clientId: clientSabic.id,
      poReference: "PO-YANSAB-7740129",
      projectManager: pm.name,
      projectManagerId: pm.id,
      billingModel: "UNIT_RATE_BOQ",
      site: "YANSAB Petrochemical Zone — Corridor 3",
      location: "Yanbu Industrial City, KSA",
      title: "SABIC YANSAB Pipe Rack & Mechanical Tie-Ins",
      description: "Remeasurable BOQ execution for structural steel pipe rack bays, intumescent fireproofing, and tie-in spools.",
      priority: "HIGH",
      startDate: "2026-02-01",
      targetEndDate: "2026-11-30",
      status: "ACTIVE",
      progress: 78,
      contractValue: 3250000,
      estimatedCost: 2480000,
      actualCost: 1920000,
      notes: "Unit-rate BOQ valuation project with bi-weekly quantity survey sign-offs.",
    },
  });
  await assignTeam(p2.id);

  const p2m1 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0002-1",
      projectId: p2.id,
      name: "M1: Pedestal Foundations & Anchor Bolts",
      estimatedValue: 975000,
      estimatedCost: 744000,
      actualCost: 730000,
      weight: 30,
      progress: 100,
      approvedProgress: 100,
      status: "APPROVED",
      approvalStatus: "APPROVED",
      invoiceStatus: "INVOICED",
      plannedStartDate: "2026-02-01",
      plannedEndDate: "2026-04-30",
    },
  });
  const p2m1s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0002-1-1",
      milestoneId: p2m1.id,
      name: "Pedestal Concrete & Anchor Bolt Grouting",
      estimatedValue: 975000,
      actualCost: 730000,
      progress: 100,
      weight: 100,
      approvedProgress: 100,
      status: "COMPLETED",
      billingEligibility: true,
      invoiceRequestStatus: "APPROVED",
      estMaterials: 390000,
      estManpower: 240000,
      estEquipment: 114000,
      actMaterials: 382000,
      actManpower: 238000,
      actEquipment: 110000,
    },
  });

  const p2m2 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0002-2",
      projectId: p2.id,
      name: "M2: Structural Steel Erection & Fireproofing",
      estimatedValue: 1300000,
      estimatedCost: 992000,
      actualCost: 920000,
      weight: 40,
      progress: 90,
      approvedProgress: 85,
      status: "IN_PROGRESS",
      approvalStatus: "PENDING",
      invoiceStatus: "PARTIALLY_INVOICED",
      plannedStartDate: "2026-05-01",
      plannedEndDate: "2026-09-15",
    },
  });
  const p2m2s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0002-2-1",
      milestoneId: p2m2.id,
      name: "Pipe Rack Steel Bays Erection & Torquing",
      estimatedValue: 1300000,
      actualCost: 920000,
      progress: 90,
      weight: 100,
      approvedProgress: 85,
      status: "IN_PROGRESS",
      billingEligibility: true,
      estMaterials: 520000,
      estManpower: 290000,
      estSubcontractor: 182000,
      actMaterials: 495000,
      actManpower: 265000,
      actSubcontractor: 160000,
    },
  });

  const p2m3 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0002-3",
      projectId: p2.id,
      name: "M3: Shutdown Tie-Ins & Mechanical Completion",
      estimatedValue: 975000,
      estimatedCost: 744000,
      actualCost: 270000,
      weight: 30,
      progress: 40,
      approvedProgress: 35,
      status: "IN_PROGRESS",
      approvalStatus: "PENDING",
      invoiceStatus: "UNINVOICED",
      plannedStartDate: "2026-09-16",
      plannedEndDate: "2026-11-30",
    },
  });
  const p2m3s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0002-3-1",
      milestoneId: p2m3.id,
      name: "Tie-In Spools, Flushing & Mechanical Handover",
      estimatedValue: 975000,
      actualCost: 270000,
      progress: 40,
      weight: 100,
      approvedProgress: 35,
      status: "IN_PROGRESS",
      estMaterials: 344000,
      estManpower: 400000,
      actMaterials: 145000,
      actManpower: 125000,
    },
  });

  const p2boq1 = await prisma.boqItem.create({
    data: {
      code: "BOQ-2026-0002-01",
      projectId: p2.id,
      stageId: p2m1s1.id,
      section: "Civil",
      itemNo: "1.1",
      description: "Reinforced Concrete Pipe Rack Pedestals incl. Anchor Bolts",
      unit: "m3",
      contractQty: 325,
      unitRate: 3000,
      contractAmount: 975000,
      costCode: "MATERIALS",
      estimatedUnitCost: 2289,
      measuredQty: 325,
      certifiedQty: 325,
    },
  });
  const p2boq2 = await prisma.boqItem.create({
    data: {
      code: "BOQ-2026-0002-02",
      projectId: p2.id,
      stageId: p2m2s1.id,
      section: "Structural Steel",
      itemNo: "2.1",
      description: "Hot-Dip Galvanized Structural Steel Pipe Rack Supply & Erection",
      unit: "TON",
      contractQty: 130,
      unitRate: 10000,
      contractAmount: 1300000,
      costCode: "SUBCONTRACTOR",
      estimatedUnitCost: 7630,
      measuredQty: 117,
      certifiedQty: 112,
    },
  });
  const p2boq3 = await prisma.boqItem.create({
    data: {
      code: "BOQ-2026-0002-03",
      projectId: p2.id,
      stageId: p2m3s1.id,
      section: "Piping Tie-Ins",
      itemNo: "3.1",
      description: "Alloy Steel Tie-In Weld Joints (6-inch to 10-inch)",
      unit: "DIA-IN",
      contractQty: 1950,
      unitRate: 500,
      contractAmount: 975000,
      costCode: "MANPOWER",
      estimatedUnitCost: 381,
      measuredQty: 780,
      certifiedQty: 680,
    },
  });

  await prisma.boqMeasurement.createMany({
    data: [
      {
        code: "MEAS-2026-0002-01",
        boqItemId: p2boq1.id,
        projectId: p2.id,
        previousQty: 0,
        currentQty: 325,
        cumulativeQty: 325,
        measuredAmount: 975000,
        status: "INVOICED",
        measuredBy: pm.name,
      },
      {
        code: "MEAS-2026-0002-02",
        boqItemId: p2boq2.id,
        projectId: p2.id,
        previousQty: 75,
        currentQty: 37,
        cumulativeQty: 112,
        measuredAmount: 370000,
        status: "CERTIFIED",
        measuredBy: pm.name,
      },
      {
        code: "MEAS-2026-0002-03",
        boqItemId: p2boq3.id,
        projectId: p2.id,
        previousQty: 0,
        currentQty: 680,
        cumulativeQty: 680,
        measuredAmount: 340000,
        status: "CERTIFIED",
        measuredBy: pm.name,
      },
    ],
  });

  await prisma.projectCost.createMany({
    data: [
      {
        code: "PCOST-2026-0006",
        projectId: p2.id,
        stageId: p2m1s1.id,
        category: "Materials",
        description: "Pedestal concrete, formwork, and ASTM F1554 anchor bolts",
        quantity: 1,
        unit: "LOT",
        unitCost: 730000,
        estimatedCost: 744000,
        actualCost: 730000,
        supplier: "Yanbu Industrial Materials",
        sourceModule: "PROJECTS",
      },
      {
        code: "PCOST-2026-0007",
        projectId: p2.id,
        stageId: p2m2s1.id,
        category: "Subcontractor",
        description: "Structural steel fabrication & erection progress billing",
        quantity: 1,
        unit: "LOT",
        unitCost: 920000,
        estimatedCost: 992000,
        actualCost: 920000,
        supplier: vendorSteel.name,
        sourceModule: "SUBCONTRACT",
      },
      {
        code: "PCOST-2026-0008",
        projectId: p2.id,
        stageId: p2m3s1.id,
        category: "Manpower",
        description: "Shutdown tie-in prefabrication & NDT inspection team",
        quantity: 1,
        unit: "LOT",
        unitCost: 270000,
        estimatedCost: 290000,
        actualCost: 270000,
        supplier: "GCM Site Operations",
        sourceModule: "PROJECTS",
      },
    ],
  });

  await prisma.projectControlRecord.createMany({
    data: [
      {
        projectId: p2.id,
        kind: "CHARTER",
        title: "YANSAB Pipe Rack Project Charter",
        description: "Unit-rate execution charter aligned with SABIC safety & turnaround windows.",
        status: "APPROVED",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p2.id,
        kind: "BASELINE",
        title: "Approved Unit-Rate BOQ Baseline (SAR 2.48M)",
        description: "Locked BOQ quantities and target cost rates.",
        status: "APPROVED",
        amount: 2480000,
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
    ],
  });

  await prisma.dailySiteReport.create({
    data: {
      code: "DSR-2026-0002-01",
      projectId: p2.id,
      reportDate: "2026-08-23",
      weather: "Clear / Sunny",
      tempHighC: 41,
      manpowerCount: 36,
      equipmentCount: 4,
      workSummary: "Completed Bay 7 & 8 steel bolt torquing and commenced fireproofing primer coat.",
      safetyNotes: "100% harness tie-off compliance during elevated work.",
      preparedBy: supervisor.name,
    },
  });

  await prisma.projectDlpRecord.create({
    data: {
      code: "DLP-2026-0002",
      projectId: p2.id,
      dlpMonths: 12,
      status: "PRE_PAC",
    },
  });

  await prisma.projectAudit.create({
    data: {
      code: "PAUD-2026-0002-01",
      projectId: p2.id,
      action: "BOQ Valuation Certified",
      description: "Certified 112 TON structural steel and 680 dia-inch tie-in welds.",
      performedBy: pm.name,
    },
  });

  // =========================================================================
  // PROJECT 3: CLOSING (Handover & DLP Gate, Cost Plus, 100% physical / 95% certified)
  // =========================================================================
  const p3 = await prisma.project.create({
    data: {
      code: "PRJ-2026-0003",
      contractId: contract3.id,
      clientId: clientRc.id,
      poReference: "PO-RCJY-2025-8831",
      projectManager: pm.name,
      projectManagerId: pm.id,
      billingModel: "COST_PLUS",
      site: "Yanbu Industrial Zone — Substation 14B",
      location: "Yanbu Industrial City, KSA",
      title: "RCJY Substation 14B Civil & MEP Upgrade",
      description: "Substantially completed substation civil reinforcement, precision HVAC, and switchgear bay upgrade in DLP.",
      priority: "NORMAL",
      startDate: "2025-09-01",
      targetEndDate: "2026-08-31",
      status: "CLOSING",
      progress: 100,
      contractValue: 2150000,
      estimatedCost: 1720000,
      actualCost: 1685000,
      notes: "PAC issued; 1 minor punch-list snag open before final closeout.",
    },
  });
  await assignTeam(p3.id);

  const p3m1 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0003-1",
      projectId: p3.id,
      name: "M1: Civil Reinforcement & Cable Trenches",
      estimatedValue: 860000,
      estimatedCost: 688000,
      actualCost: 675000,
      weight: 40,
      progress: 100,
      approvedProgress: 100,
      status: "APPROVED",
      approvalStatus: "APPROVED",
      invoiceStatus: "INVOICED",
      plannedStartDate: "2025-09-01",
      plannedEndDate: "2026-01-31",
    },
  });
  const p3m1s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0003-1-1",
      milestoneId: p3m1.id,
      name: "Switchgear Trenching & Waterproofing",
      estimatedValue: 860000,
      actualCost: 675000,
      progress: 100,
      weight: 100,
      approvedProgress: 100,
      status: "COMPLETED",
      billingEligibility: true,
      invoiceRequestStatus: "APPROVED",
      estMaterials: 340000,
      estManpower: 348000,
      actMaterials: 335000,
      actManpower: 340000,
    },
  });

  const p3m2 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0003-2",
      projectId: p3.id,
      name: "M2: MEP Systems, HVAC & Commissioning",
      estimatedValue: 1290000,
      estimatedCost: 1032000,
      actualCost: 1010000,
      weight: 60,
      progress: 100,
      approvedProgress: 95,
      status: "COMPLETED",
      approvalStatus: "APPROVED",
      invoiceStatus: "PARTIALLY_INVOICED",
      plannedStartDate: "2026-02-01",
      plannedEndDate: "2026-08-15",
    },
  });
  const p3m2s1 = await prisma.stage.create({
    data: {
      code: "STG-2026-0003-2-1",
      milestoneId: p3m2.id,
      name: "Precision HVAC, Fire Suppression & SCADA Testing",
      estimatedValue: 1290000,
      actualCost: 1010000,
      progress: 100,
      weight: 100,
      approvedProgress: 95,
      status: "COMPLETED",
      billingEligibility: true,
      invoiceRequestStatus: "APPROVED",
      estMaterials: 480000,
      estSubcontractor: 552000,
      actMaterials: 470000,
      actSubcontractor: 540000,
    },
  });

  await prisma.projectScope.create({
    data: {
      projectId: p3.id,
      title: "Substation 14B Civil & Electromechanical Upgrade Package",
      quantity: 1,
      unit: "LUMPSUM",
      contractValue: 2150000,
    },
  });

  await prisma.projectCost.createMany({
    data: [
      {
        code: "PCOST-2026-0009",
        projectId: p3.id,
        stageId: p3m1s1.id,
        category: "Materials",
        description: "Substation trench civil materials and epoxy flooring",
        quantity: 1,
        unit: "LOT",
        unitCost: 675000,
        estimatedCost: 688000,
        actualCost: 675000,
        sourceModule: "PROJECTS",
      },
      {
        code: "PCOST-2026-0010",
        projectId: p3.id,
        stageId: p3m2s1.id,
        category: "Subcontractor",
        description: "Red Sea MEP HVAC & FM-200 fire suppression package",
        quantity: 1,
        unit: "LOT",
        unitCost: 1010000,
        estimatedCost: 1032000,
        actualCost: 1010000,
        supplier: vendorMep.name,
        sourceModule: "SUBCONTRACT",
      },
    ],
  });

  await prisma.subcontract.create({
    data: {
      code: "SUB-2026-0002",
      projectId: p3.id,
      stageId: p3m2s1.id,
      vendorId: vendorMep.id,
      title: "Substation Precision HVAC & FM-200 Subcontract",
      trade: "MEP",
      contractValue: 540000,
      retentionPct: 10,
      startDate: "2026-02-10",
      endDate: "2026-08-10",
      status: "COMPLETED",
    },
  });

  await prisma.projectDlpRecord.create({
    data: {
      code: "DLP-2026-0003",
      projectId: p3.id,
      pacDate: "2026-08-20",
      dlpMonths: 12,
      dlpEndDate: "2027-08-20",
      pacRetentionPct: 50,
      facRetentionPct: 50,
      status: "IN_DLP",
      pacSignedBy: "RCJY Chief Engineer",
      notes: "PAC signed on 2026-08-20; 50% retention released, 50% held until FAC.",
    },
  });

  await prisma.projectSnagItem.createMany({
    data: [
      {
        code: "SNAG-2026-0003-01",
        projectId: p3.id,
        stageId: p3m2s1.id,
        title: "Battery room exhaust damper balancing certificate update",
        location: "Substation 14B — Battery Room",
        discipline: "MEP",
        severity: "MINOR",
        status: "OPEN",
        assignedTo: supervisor.name,
        dueDate: "2026-09-05",
        createdBy: pm.name,
      },
      {
        code: "SNAG-2026-0003-02",
        projectId: p3.id,
        stageId: p3m1s1.id,
        title: "Cable trench steel cover anti-slip repainting",
        location: "Switchgear Hall East",
        discipline: "Civil",
        severity: "MINOR",
        status: "VERIFIED_CLOSED",
        verifiedBy: "RCJY QA Engineer",
        verifiedAt: new Date("2026-08-18T09:00:00Z"),
        createdBy: pm.name,
      },
    ],
  });

  await prisma.projectControlRecord.createMany({
    data: [
      {
        projectId: p3.id,
        kind: "CHARTER",
        title: "Substation 14B Execution Charter",
        status: "APPROVED",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p3.id,
        kind: "BASELINE",
        title: "Approved Cost-Plus Control Budget (SAR 1.72M)",
        status: "APPROVED",
        amount: 1720000,
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p3.id,
        kind: "HANDOVER",
        title: "Provisional Acceptance & Operations Handover (PAC)",
        description: "Physical works, O&M manuals, and test packs accepted by RCJY Operations.",
        status: "APPROVED",
        reference: "PAC-RCJY-14B-2026",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
    ],
  });

  await prisma.projectAudit.create({
    data: {
      code: "PAUD-2026-0003-01",
      projectId: p3.id,
      action: "PAC Issued — Entered DLP",
      description: "Provisional Acceptance Certificate signed; project moved to CLOSING / DLP phase.",
      performedBy: pm.name,
    },
  });

  // =========================================================================
  // PROJECT 4: PLANNED (Planning & Baseline Gate, Time & Material, 0% progress)
  // =========================================================================
  const p4 = await prisma.project.create({
    data: {
      code: "PRJ-2026-0004",
      contractId: contract4.id,
      clientId: clientMaaden.id,
      poReference: "PO-MAADEN-901244",
      projectManager: pm.name,
      projectManagerId: pm.id,
      billingModel: "TIME_AND_MATERIAL",
      site: "Wa'ad Al-Shamal — Phosphate Beneficiation Plant",
      location: "Northern Borders Province, KSA",
      title: "Ma'aden Conveyor Line 3 Structural Rehab",
      description: "Planned T&M shutdown rehabilitation of conveyor gallery trusses, walkway gratings, and dust hoods.",
      priority: "NORMAL",
      startDate: "2026-09-15",
      targetEndDate: "2027-02-28",
      status: "PLANNED",
      progress: 0,
      contractValue: 1650000,
      estimatedCost: 1240000,
      actualCost: 0,
      notes: "WBS balanced to 100%; Rev 0 Baseline submitted and ready for dual-control Executive approval.",
    },
  });
  await assignTeam(p4.id);

  await prisma.projectScope.create({
    data: {
      projectId: p4.id,
      title: "Conveyor Line 3 Truss Strengthening & Walkway Replacement",
      description: "Ultrasonic thickness inspection, gusset plate reinforcement, and galvanized grating replacement.",
      quantity: 1,
      unit: "LUMPSUM",
      contractValue: 1650000,
    },
  });

  const p4m1 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0004-1",
      projectId: p4.id,
      name: "M1: Engineering Survey & Shutdown Mobilization",
      estimatedValue: 495000,
      estimatedCost: 372000,
      weight: 30,
      progress: 0,
      status: "NOT_STARTED",
      plannedStartDate: "2026-09-15",
      plannedEndDate: "2026-10-31",
    },
  });
  await prisma.stage.create({
    data: {
      code: "STG-2026-0004-1-1",
      milestoneId: p4m1.id,
      name: "Laser Scan Survey, Scaffolding & Material Staging",
      estimatedValue: 495000,
      weight: 100,
      status: "NOT_STARTED",
      estMaterials: 140000,
      estManpower: 142000,
      estEquipment: 90000,
    },
  });

  const p4m2 = await prisma.milestone.create({
    data: {
      code: "MS-2026-0004-2",
      projectId: p4.id,
      name: "M2: Truss Rehab, Grating & Commissioning",
      estimatedValue: 1155000,
      estimatedCost: 868000,
      weight: 70,
      progress: 0,
      status: "NOT_STARTED",
      plannedStartDate: "2026-11-01",
      plannedEndDate: "2027-02-28",
    },
  });
  await prisma.stage.create({
    data: {
      code: "STG-2026-0004-2-1",
      milestoneId: p4m2.id,
      name: "Structural Steel Replacement, Coating & Load Test",
      estimatedValue: 1155000,
      weight: 100,
      status: "NOT_STARTED",
      estMaterials: 390000,
      estManpower: 358000,
      estEquipment: 120000,
    },
  });

  await prisma.projectControlRecord.createMany({
    data: [
      {
        projectId: p4.id,
        kind: "CHARTER",
        title: "Ma'aden Conveyor Rehab Project Charter",
        description: "Initiation charter signed by client turnaround coordinator.",
        status: "APPROVED",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p4.id,
        kind: "BASELINE",
        title: "Proposed Rev 0 Execution Baseline (SAR 1.24M)",
        description: "Submitted by PM for independent MD / Admin approval prior to mobilization.",
        status: "SUBMITTED",
        amount: 1240000,
        reference: "BL-2026-0004-R0",
        ownerId: pm.id,
        createdById: pm.id,
        payload: JSON.stringify({ contractValue: 1650000, estimatedCost: 1240000 }),
      },
    ],
  });

  await prisma.projectAudit.create({
    data: {
      code: "PAUD-2026-0004-01",
      projectId: p4.id,
      action: "Baseline Submitted",
      description: "WBS balanced to 100% and baseline submitted for dual-control approval.",
      performedBy: pm.name,
    },
  });

  // =========================================================================
  // PROJECT 5: COMPLETED (All 7 ISO 21502 / PMBOK / FIDIC Gates Completed)
  // =========================================================================
  const p5 = await prisma.project.create({
    data: {
      code: "PRJ-2025-0009",
      contractId: contract5.id,
      clientId: clientRc.id,
      poReference: "PO-RCJY-2025-1102",
      projectManager: pm.name,
      projectManagerId: pm.id,
      billingModel: "LUMP_SUM_IPC",
      site: "King Fahd Industrial Port — Utilities Corridor",
      location: "Yanbu Industrial City, KSA",
      title: "Yanbu Port Utilities Metering & Cathodic Protection",
      description: "Completed and financially closed turnkey metering stations and impressed-current cathodic protection.",
      priority: "NORMAL",
      startDate: "2025-02-01",
      targetEndDate: "2025-11-30",
      actualEndDate: "2025-11-24",
      status: "COMPLETED",
      progress: 100,
      contractValue: 1400000,
      estimatedCost: 1050000,
      actualCost: 998000,
      notes: "Delivered 6 days ahead of schedule and 5.0% under budget. FAC & Financial Close completed.",
    },
  });
  await assignTeam(p5.id);

  await prisma.projectScope.create({
    data: {
      projectId: p5.id,
      title: "Utilities Flow Metering Skids & Cathodic Protection Rectifiers",
      quantity: 1,
      unit: "LUMPSUM",
      contractValue: 1400000,
    },
  });

  const p5m1 = await prisma.milestone.create({
    data: {
      code: "MS-2025-0009-1",
      projectId: p5.id,
      name: "M1: Civil Works, Metering Skids & Cathodic Protection",
      estimatedValue: 1400000,
      estimatedCost: 1050000,
      actualCost: 998000,
      weight: 100,
      progress: 100,
      approvedProgress: 100,
      status: "APPROVED",
      approvalStatus: "APPROVED",
      invoiceStatus: "INVOICED",
      plannedStartDate: "2025-02-01",
      plannedEndDate: "2025-11-30",
      actualStartDate: "2025-02-01",
      actualEndDate: "2025-11-24",
    },
  });
  const p5m1s1 = await prisma.stage.create({
    data: {
      code: "STG-2025-0009-1-1",
      milestoneId: p5m1.id,
      name: "Installation, Calibration, Commissioning & FAC",
      estimatedValue: 1400000,
      actualCost: 998000,
      progress: 100,
      weight: 100,
      approvedProgress: 100,
      status: "COMPLETED",
      billingEligibility: true,
      invoiceRequestStatus: "APPROVED",
      estMaterials: 520000,
      estManpower: 380000,
      estEquipment: 150000,
      actMaterials: 495000,
      actManpower: 363000,
      actEquipment: 140000,
    },
  });

  await prisma.projectCost.create({
    data: {
      code: "PCOST-2025-0009",
      projectId: p5.id,
      stageId: p5m1s1.id,
      category: "Materials & Manpower",
      description: "Final reconciled execution cost ledger (Materials, Calibration & Commissioning)",
      quantity: 1,
      unit: "LOT",
      unitCost: 998000,
      estimatedCost: 1050000,
      actualCost: 998000,
      sourceModule: "PROJECTS",
    },
  });

  await prisma.projectWipRun.create({
    data: {
      code: "WIP-2025-0009-11",
      projectId: p5.id,
      periodMonth: "2025-11",
      contractValue: 1400000,
      certifiedProgressPct: 100,
      earnedRevenueToDate: 1400000,
      billedRevenueToDate: 1400000,
      wipPositionType: "BALANCED",
      wipAmount: 0,
      postedBy: finance.name,
    },
  });

  await prisma.projectDlpRecord.create({
    data: {
      code: "DLP-2025-0009",
      projectId: p5.id,
      pacDate: "2025-11-24",
      dlpMonths: 12,
      dlpEndDate: "2026-11-24",
      facDate: "2026-11-25",
      pacRetentionPct: 50,
      facRetentionPct: 50,
      status: "FAC_ISSUED",
      pacSignedBy: "RCJY Port Engineer",
      facSignedBy: "RCJY Director of Projects",
      notes: "FAC issued with zero outstanding defects; full retention released.",
    },
  });

  await prisma.projectControlRecord.createMany({
    data: [
      {
        projectId: p5.id,
        kind: "CHARTER",
        title: "Yanbu Port Metering Project Charter",
        status: "APPROVED",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p5.id,
        kind: "BASELINE",
        title: "Approved Baseline (SAR 1.05M)",
        status: "APPROVED",
        amount: 1050000,
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p5.id,
        kind: "HANDOVER",
        title: "Final Acceptance & Handover Package (FAC)",
        status: "APPROVED",
        reference: "FAC-RCJY-2026-09",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
      {
        projectId: p5.id,
        kind: "FINANCIAL_CLOSE",
        title: "Final Financial Reconciliation & Closeout",
        description: "All supplier bills, client IPCs, and retention releases fully reconciled.",
        status: "APPROVED",
        reference: "FIN-CLOSE-2025-0009",
        ownerId: finance.id,
        createdById: finance.id,
        reviewedById: director.id,
        payload: JSON.stringify({
          closeoutPolicy: "KEEP_OPEN",
          financialSummary: { actualCost: 998000, estimatedCost: 1050000, contractValue: 1400000 },
        }),
      },
      {
        projectId: p5.id,
        kind: "LESSONS_LEARNED",
        title: "Pre-fabrication of Metering Skids Off-Site Cut Field Schedule by 18 Days",
        description: "Factory acceptance testing (FAT) before port delivery eliminated berth access delays.",
        status: "APPROVED",
        ownerId: pm.id,
        createdById: pm.id,
        reviewedById: director.id,
      },
    ],
  });

  await prisma.projectAudit.create({
    data: {
      code: "PAUD-2025-0009-01",
      projectId: p5.id,
      action: "Project Closed",
      description: "FAC issued, Financial Close approved, and Lessons Learned recorded.",
      performedBy: director.name,
    },
  });

  // Verify foreign-key integrity
  const fkViolations = await prisma.$queryRawUnsafe<any[]>("PRAGMA foreign_key_check");
  if (fkViolations.length > 0) {
    throw new Error(`Foreign key violations detected after Project seed: ${JSON.stringify(fkViolations)}`);
  }

  const summary = {
    users: await prisma.user.count(),
    clientsAndVendors: await prisma.client.count(),
    contracts: await prisma.contract.count(),
    projects: await prisma.project.count(),
    milestones: await prisma.milestone.count(),
    stages: await prisma.stage.count(),
    scopes: await prisma.projectScope.count(),
    costs: await prisma.projectCost.count(),
    boqItems: await prisma.boqItem.count(),
    boqMeasurements: await prisma.boqMeasurement.count(),
    subcontracts: await prisma.subcontract.count(),
    subcontractIpcs: await prisma.subcontractIpc.count(),
    wipRuns: await prisma.projectWipRun.count(),
    invoiceRequests: await prisma.invoiceRequest.count(),
    amendments: await prisma.projectAmendment.count(),
    dailySiteReports: await prisma.dailySiteReport.count(),
    rfis: await prisma.projectRfi.count(),
    snagItems: await prisma.projectSnagItem.count(),
    dlpRecords: await prisma.projectDlpRecord.count(),
    controls: await prisma.projectControlRecord.count(),
    requisitions: await prisma.projectRequisition.count(),
    nonProjectChecks: {
      rfqs: await prisma.rfq.count(),
      proposals: await prisma.proposal.count(),
      workers: await prisma.worker.count(),
      equipment: await prisma.equipment.count(),
      purchaseOrders: await prisma.purchaseOrder.count(),
      payrollBatches: await prisma.payrollBatch.count(),
      financeInvoices: await prisma.financeInvoice.count(),
    },
  };

  console.log("\n✅ DATABASE SEED CLEARED & PROJECT MODULE RESEEDED SUCCESSFULLY:");
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((err) => {
    console.error("❌ Project reseed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
