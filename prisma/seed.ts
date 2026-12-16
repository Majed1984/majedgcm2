import {seedEnterpriseWaves} from './seed-enterprise-waves';
import {gosiFixture,seedPayrollPolicyFixtures} from "../server/lib/test-payroll-policy";
import { seedRoleWorkflows } from "./seed-role-workflows";
import fs from 'fs';
import path from 'path';
import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { faker } from '@faker-js/faker';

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

function randInt(min: number, max: number) { 
  return Math.floor(Math.random() * (max - min + 1)) + min; 
}

function randEl<T>(arr: T[]): T { 
  return arr[Math.floor(Math.random() * arr.length)]; 
}

export const USERS_SEED_DATA = [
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
      "FATAL: prisma/seed.ts is a destructive demo seed script and is strictly forbidden in production (NODE_ENV=production). Use scripts/init-production-admin.ts for one-time administrator provisioning."
    );
  }

  console.log("================================================================");
  console.log("🚀 STARTING COMPLETE DATABASE RESEED (NON-PRODUCTION DEMO DATA)");
  console.log("================================================================");

  // Configure SQLite WAL mode & busy timeout for safety
  try {
    await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 15000;');
    await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
  } catch (e) {
    console.warn("Could not set SQLite pragmas in seed:", e);
  }

  // 1. CLEANING DEMO TABLES IN SAFE REFERENTIAL ORDER (Preserving AuditLog)
  console.log("\n[1/13] Cleaning database tables in safe referential order...");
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
    prisma.numberingSequence.deleteMany(),
    prisma.user.deleteMany()
  ]);

  // 2. SEED USERS (EXACTLY 17 ROLE-BASED LOGINS)
  console.log("\n[2/12] Seeding Role-Based Users & System Logins...");
  const users = [];
  for (const u of USERS_SEED_DATA) {
    const passwordHash = await bcrypt.hash(u.password, 10);
    const user = await prisma.user.create({
      data: {
        email: u.email.normalize("NFC").trim().toLowerCase().normalize("NFC"),
        name: u.name,
        role: u.role,
        passwordHash,
        isActive: true,
      }
    });
    users.push(user);
  }

  // 3. SEED NUMBERING SEQUENCES
  console.log("\n[3/12] Seeding Numbering Sequences...");
  const prefixMap: Record<string, string> = {
    Client: "CL", Vendor: "V", Rfq: "RFQ", Proposal: "PROP", Contract: "CON",
    Project: "PRJ", Milestone: "MS", Stage: "STG", InvoiceReadyRecord: "IR",
    FinanceInvoice: "INV", Payment: "PAYM", Document: "DOC", AuditLog: "AUD",
    Worker: "WRK", Equipment: "EQ", Material: "MAT", PurchaseOrder: "PO",
    SiteMaterialRequisition: "SMR", VendorBill: "BILL"
  };
  for (const [recordType, prefix] of Object.entries(prefixMap)) {
    await prisma.numberingSequence.create({
      data: {
        recordType,
        prefix,
        year: 2026,
        sequence: 250
      }
    });
  }

  // 4. SEED CLIENTS, VENDORS, SUBCONTRACTORS & CONTACTS (55+ RECORDS, 70/20/10 DISTRIBUTION)
  console.log("\n[4/12] Seeding Clients, Vendors, Subcontractors & Contacts (55+)...");
  const clientsList = [];
  const clientNames = [
    { name: "Saudi Aramco Energy Operations", cr: "2050000001", vat: "300000000100003" },
    { name: "SABIC Petrochemical Industries", cr: "1010000002", vat: "300000000200003" },
    { name: "NEOM Infrastructure Development Co.", cr: "1010000003", vat: "300000000300003" },
    { name: "Red Sea Global Tourism Dev", cr: "1010000004", vat: "300000000400003" },
    { name: "Qiddiya Investment Company", cr: "1010000005", vat: "300000000500003" },
    { name: "ROSHN Real Estate Group", cr: "1010000006", vat: "300000000600003" },
    { name: "Diriyah Gate Development Authority", cr: "1010000007", vat: "300000000700003" },
    { name: "Saudi Electricity Company (SEC)", cr: "1010000008", vat: "300000000800003" },
    { name: "Maaden Saudi Arabian Mining Co.", cr: "1010000009", vat: "300000000900003" },
    { name: "Royal Commission for Jubail & Yanbu", cr: "2050000010", vat: "300000001000003" },
    { name: "Al-Bawani Construction Group", cr: "1010000011", vat: "300000001100003" },
    { name: "Nesma & Partners Contracting", cr: "2050000012", vat: "300000001200003" },
    { name: "El Seif Engineering Contracting", cr: "1010000013", vat: "300000001300003" },
    { name: "Al-Mabani General Contractors", cr: "4030000014", vat: "300000001400003" },
    { name: "Zahid Tractor & Heavy Equipment", cr: "4030000015", vat: "300000001500003" },
    { name: "Kanoo Machinery & Logistics", cr: "2050000016", vat: "300000001600003" },
    { name: "Ebrahim M. Almana Steel & Industrial", cr: "2050000017", vat: "300000001700003" },
    { name: "Saudi Industrial Services Subcontractors", cr: "1010000018", vat: "300000001800003" },
    { name: "Gulf Specialized Scaffolding Works", cr: "2050000019", vat: "300000001900003" },
    { name: "Eastern Heavy Rigging & Transport Co.", cr: "2050000020", vat: "300000002000003" },
    { name: "Saline Water Conversion Corporation (SWCC)", cr: "1010000021", vat: "300000002100003" },
    { name: "National Water Company (NWC)", cr: "1010000022", vat: "300000002200003" },
    { name: "Al-Arrab Contracting Company", cr: "1010000023", vat: "300000002300003" },
    { name: "Shibh Al-Jazira Contracting Co. (SAJCO)", cr: "1010000024", vat: "300000002400003" },
    { name: "Al-Fanar Electrical Systems", cr: "1010000025", vat: "300000002500003" },
    { name: "Bahri National Shipping Company", cr: "1010000026", vat: "300000002600003" },
    { name: "Saudi Basic Industries Petrochem Supply", cr: "2050000027", vat: "300000002700003" },
    { name: "Bapco Energies Cross-Border Logistics", cr: "2050000028", vat: "300000002800003" },
    { name: "Modern Building Leaders (MBL)", cr: "4030000029", vat: "300000002900003" },
    { name: "Arabian Petrochemical Co. (KEMYA)", cr: "2050000030", vat: "300000003000003" }
  ];

  const CLIENT_TOTAL = 55;
  for (let i = 0; i < CLIENT_TOTAL; i++) {
    const raw = clientNames[i % clientNames.length];
    const r = i / CLIENT_TOTAL;
    const type = r < 0.70 ? "CLIENT" : (r < 0.90 ? "VENDOR" : "SUBCONTRACTOR");
    const name = i < clientNames.length ? raw.name : `${faker.company.name()} Industrial Arabia`;
    const client = await prisma.client.create({
      data: {
        code: `CL-2026-${String(1000 + i).padStart(6, '0')}`,
        name,
        type,
        email: `contact@${name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}arabia.com`,
        phone: `+966 5${randInt(10000000, 99999999)}`,
        vatNumber: `3${randInt(100000000, 999999999)}00003`,
        crNumber: `${randInt(1010000000, 4030999999)}`,
        status: "ACTIVE"
      }
    });
    clientsList.push(client);

    // 2 Contacts per client
    for (let c = 0; c < 2; c++) {
      await prisma.contact.create({
        data: {
          clientId: client.id,
          name: faker.person.fullName(),
          role: c === 0 ? "Commercial Director" : "Procurement Officer",
          email: faker.internet.email(),
          phone: `+966 5${randInt(10000000, 99999999)}`
        }
      });
    }
  }

  const directClients = clientsList.filter(c => c.type === "CLIENT");

  // 5. SEED RFQS (120), PROPOSALS (120), VERSIONS, APPROVALS, FOLLOW-UPS & RFQ MESSAGES
  console.log("\n[5/12] Seeding Commercial Pipeline (120 RFQs, Messages, Proposals, Versions, Approvals, Follow-Ups)...");
  const rfqs = [];
  const proposals = [];
  const RFQ_TOTAL = 120;
  const CONTRACTS_TARGET = 65; // First 65 Proposals will be "WON" to map 1:1 to Contracts

  for (let i = 0; i < RFQ_TOTAL; i++) {
    const client = directClients[i % directClients.length];
    const enquiryCategory = ["MANPOWER", "EQUIPMENT", "MATERIAL", "PROJECT"][i % 4];
    const discipline = ["ELECTRICAL", "CIVIL", "MECHANICAL"][Math.floor(i / 4) % 3];
    const enquiryTitle = enquiryCategory === "PROJECT" ? `${discipline} project works` : enquiryCategory === "MANPOWER" ? "Certified manpower supply" : enquiryCategory === "EQUIPMENT" ? "Heavy equipment support" : "Site material supply";
    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-2026-${String(1000 + i).padStart(6, '0')}`,
        clientId: client.id,
        type: i % 4 === 0 ? "OUTBOUND" : "INBOUND",
        enquiryCategory,
        projectDiscipline: enquiryCategory === "PROJECT" ? discipline : null,
        title: `${enquiryTitle} - ${client.name.split(" ")[0]} #${i + 1}`,
        description: `Comprehensive project execution requirements including certified engineering personnel, inspected heavy equipment fleet, and rigorous QA/QC deliverables.`,
        requestedScope: "Provision of multi-disciplinary teams, tooling, safety supervision, and operational logistical coordination.",
        priority: randEl(["High", "Medium", "Critical"]),
        submissionDeadline: faker.date.future(),
        status: randEl(["Pending Review", "Accepted", "On Sourcing", "Proposal Preparation", "Submitted", "Closed Won"]),
        revisionCount: randInt(0, 2),
        adminApproved: true,
        teamLeadApproved: true,
      }
    });
    rfqs.push(rfq);

    // Messages (2 per RFQ)
    for (let m = 0; m < 2; m++) {
      await prisma.rfqMessage.create({
        data: {
          rfqId: rfq.id,
          senderId: randEl(users).id,
          senderRole: randEl(["Salesperson", "Admin", "Procurement Manager"]),
          message: `Technical clarification regarding scope line item #${m + 1} and client mobilization timeline.`
        }
      });
    }

    // Proposal Status Distribution across 120 records (strictly real statuses from VALID_TRANSITIONS.Proposal):
    // 1..65: WON (feeds 65 Contracts)
    // 66..75 (10): LOST
    // 76..83 (8): APPROVED
    // 84..93 (10): PENDING_APPROVAL
    // 94..101 (8): REVISION_STAGE
    // 102..110 (9): SUBMITTED
    // 111..120 (10): DRAFT
    let propStatus = "DRAFT";
    if (i < CONTRACTS_TARGET) {
      propStatus = "WON";
    } else if (i < CONTRACTS_TARGET + 10) {
      propStatus = "LOST";
    } else if (i < CONTRACTS_TARGET + 18) {
      propStatus = "APPROVED";
    } else if (i < CONTRACTS_TARGET + 28) {
      propStatus = "PENDING_APPROVAL";
    } else if (i < CONTRACTS_TARGET + 36) {
      propStatus = "REVISION_STAGE";
    } else if (i < CONTRACTS_TARGET + 45) {
      propStatus = "SUBMITTED";
    } else {
      propStatus = "DRAFT";
    }

    const propValue = randInt(180000, 4200000);
    const proposal = await prisma.proposal.create({
      data: {
        code: `PROP-2026-${String(1000 + i).padStart(6, '0')}`,
        rfqId: rfq.id,
        clientId: client.id,
        title: `Commercial & Technical Proposal for ${rfq.title}`,
        value: propValue,
        status: propStatus
      }
    });
    proposals.push(proposal);

    // Proposal Version
    await prisma.proposalVersion.create({
      data: {
        proposalId: proposal.id,
        versionNumber: "v1.0",
        revisionNumber: 1,
        fileDocumentId: `DOC-PROP-${1000 + i}`,
        uploadedBy: randEl(users).id,
        isLocked: propStatus === "WON" || propStatus === "APPROVED",
        status: "ACTIVE"
      }
    });

    if (propStatus === "REVISION_STAGE") {
      await prisma.proposalVersion.create({
        data: {
          proposalId: proposal.id,
          versionNumber: "v2.0",
          revisionNumber: 2,
          fileDocumentId: `DOC-PROP-${1000 + i}-REV2`,
          uploadedBy: randEl(users).id,
          isLocked: false,
          status: "ACTIVE"
        }
      });
    }

    // Proposal Approvals (Canonical Dual Sign-Off: Admin + Team Lead)
    const isSeedApproved = ["APPROVED", "WON", "SUBMITTED"].includes(propStatus);
    const adminApprover = users.find(u => u.role === "MD / Executive Director" || u.role === "Admin") || users[0];
    const leadApprover = users.find(u => (u.role === "Sales Manager" || u.role === "Team Lead") && u.id !== adminApprover.id) || users.find(u => u.id !== adminApprover.id) || adminApprover;
    await prisma.proposalApproval.createMany({
      data: [
        {
          proposalId: proposal.id,
          approvalRole: "Admin",
          approvedBy: isSeedApproved ? `${adminApprover.name} (${adminApprover.role} <${adminApprover.email}> [id:${adminApprover.id}])` : null,
          approvalStatus: isSeedApproved ? "Approved" : "Pending",
          comments: isSeedApproved ? "Executive commercial pricing and risk sign-off [Rev:1]" : null,
          approvedAt: isSeedApproved ? new Date() : null
        },
        {
          proposalId: proposal.id,
          approvalRole: "Team Lead",
          approvedBy: isSeedApproved ? `${leadApprover.name} (${leadApprover.role} <${leadApprover.email}> [id:${leadApprover.id}])` : null,
          approvalStatus: isSeedApproved ? "Approved" : "Pending",
          comments: isSeedApproved ? "Technical & commercial lead sign-off [Rev:1]" : null,
          approvedAt: isSeedApproved ? new Date() : null
        }
      ]
    });

    // Proposal FollowUp
    await prisma.proposalFollowUp.create({
      data: {
        code: `PFU-2026-${String(1000 + i).padStart(6, '0')}`,
        proposalId: proposal.id,
        assignedUserId: randEl(users).id,
        followUpDueDate: faker.date.future(),
        followUpStatus: "Pending",
        followUpNotes: "Follow up with client commercial tender committee regarding final evaluation award."
      }
    });
  }

  // 6. SEED CONTRACTS (65+), CONTRACT SCOPE ROUTES & PROJECTS
  console.log("\n[6/12] Seeding Contracts (65+), Scope Routes, Projects, Milestones & Stages...");
  const contracts = [];
  const projects = [];
  const stages = [];

  for (let i = 0; i < CONTRACTS_TARGET; i++) {
    const prop = proposals[i]; // Unique 1-to-1 mapping
    const client = clientsList.find(c => c.id === prop.clientId) || randEl(directClients);
    const contractValue = prop.value || randInt(500000, 4000000);
    const contractType = randEl(["Project", "Manpower", "Fleet", "Supply Material"]);

    const contract = await prisma.contract.create({
      data: {
        code: `CON-2026-${String(1000 + i).padStart(6, '0')}`,
        proposalId: prop.id,
        clientId: client.id,
        title: `Master Framework Contract - ${prop.title.replace("Commercial & Technical Proposal for ", "")}`,
        value: contractValue,
        type: contractType,
        status: "ACTIVE"
      }
    });
    contracts.push(contract);

    // Contract Scope Routes (3 per contract = 195 routes)
    const deptSplits = [
      { dept: "Manpower Operations", cat: "Manpower Supply", ratio: 0.45 },
      { dept: "Fleet & Equipment", cat: "Heavy Machinery", ratio: 0.35 },
      { dept: "Procurement & Materials", cat: "Supply Materials", ratio: 0.20 },
    ];
    for (const split of deptSplits) {
      await prisma.contractScopeRoute.create({
        data: {
          contractId: contract.id,
          category: split.cat,
          allocatedValue: Number((contractValue * split.ratio).toFixed(2)),
          department: split.dept,
          notes: `Automated scope routing to ${split.dept} operational division.`,
          createdBy: randEl(users).id
        }
      });
    }

    // Vary the delivery scenarios without changing the linked commercial fixtures.
    const dateAt = (days:number) => new Date(Date.now()+10800000+days*86400000).toISOString().slice(0,10);
    const progressByPhase = [100, 60 + (i % 9)*5, (i % 6)*7];
    const phase = i > 4 && i % 13 === 0 ? "ON_HOLD" : i > 4 && i % 11 === 0 ? "CLOSING" : "ACTIVE";
    if (phase === "CLOSING") progressByPhase.splice(0,3,100,100,100);
    const project = await prisma.project.create({
      data: {
        code: `PRJ-2026-${String(1000 + i).padStart(6, '0')}`,
        contractId: contract.id,
        clientId: contract.clientId,
        title: `${contract.title.replace("Master Framework Contract - ", "")} Execution Phase`,
        projectManager: "Eng. Khalid Al-Ghamdi",
        site: ["Yanbu Industrial City", "Jubail Complex Sector 4", "Ras Tanura Terminal", "Riyadh Logistics Hub"][i % 4],
        location: ["Western Province, KSA", "Eastern Province, KSA", "Eastern Province, KSA", "Central Region, KSA"][i % 4],
        priority: i % 3 === 0 ? "HIGH" : "NORMAL",
        startDate: dateAt(-180-(i%9)*12),
        targetEndDate: dateAt(i%10 === 5 ? -7 : i%5 === 1 ? 8 : 18+(i%12)*9),
        contractValue: contractValue,
        estimatedCost: Number((contractValue * 0.75).toFixed(2)),
        actualCost: Number((contractValue * 0.42).toFixed(2)),
        progress: Math.round(progressByPhase.reduce((a,b)=>a+b,0)/3),
        status: phase
      }
    });
    projects.push(project);

    await prisma.projectScope.create({
      data: {
        projectId: project.id,
        title: `Core Engineering & Site Delivery Package - ${project.code}`,
        description: "Civil, mechanical, manpower supply, and QA/QC commissioning deliverables.",
        quantity: 1,
        unit: "LUMPSUM",
        contractValue: contractValue,
        notes: "Baseline scope derived from executed master framework contract."
      }
    });

    if (i < 25) {
      await prisma.projectAmendment.create({
        data: {
          code: `PAMD-2026-${String(1000 + i).padStart(6, '0')}`,
          projectId: project.id,
          type: i % 2 === 0 ? "Scope Change" : "Value Increase",
          description: "Additional industrial scaffolding and certified inspection hours requested by site QA.",
          valueChange: randInt(25000, 120000),
          status: i % 3 === 0 ? "APPROVED" : "PENDING",
          approvedBy: i % 3 === 0 ? "Tariq Al-Mansoor" : null,
          effectiveDate: "2026-06-01",
          reason: "Client site expansion variation order"
        }
      });
    }

    await prisma.projectDocument.create({
      data: {
        code: `PDOC-2026-${String(1000 + i).padStart(6, '0')}`,
        projectId: project.id,
        category: i % 2 === 0 ? "DRAWING" : "HSE_PLAN",
        title: i % 2 === 0 ? `IFC Structural Drawings - ${project.code}` : `Approved Site HSE Execution Plan - ${project.code}`,
        fileUrl: `https://gcm-cloud-storage.internal/projects/${project.code}/doc-${i + 1}.pdf`,
        notes: "Reviewed by Document Controller"
      }
    });

    await prisma.projectAudit.create({
      data: {
        code: `PAUD-2026-${String(1000 + i).padStart(6, '0')}`,
        projectId: project.id,
        action: "Project Initialized",
        description: `Project ${project.code} mobilized under Contract ${contract.code} with baseline value SR ${contractValue.toLocaleString()}.`,
        performedBy: "Eng. Khalid Al-Ghamdi"
      }
    });

    // Milestones & Stages (3 milestones per project = 195 milestones; 2 stages per milestone = 390 stages)
    for (let m = 0; m < 3; m++) {
      const milestone = await prisma.milestone.create({
        data: {
          code: `MS-2026-${String(1000 + i)}-${m + 1}`,
          projectId: project.id,
          name: `Milestone ${m + 1}: ${["Mobilization & Site Prep", "Primary Civil & Mechanical Works", "Testing, Commissioning & Handover"][m]}`,
          estimatedValue: contractValue / 3,
          estimatedCost: (contractValue / 3) * 0.75,
          weight: 33.33,
          billingMethod: "MILESTONE_BASED",
          progress: progressByPhase[m],
          approvedProgress: m === 0 ? 100 : (m === 1 ? 60 : 0),
          invoiceStatus: m === 0 ? "INVOICED" : (m === 1 ? "PARTIALLY_INVOICED" : "UNINVOICED")
        }
      });

      for (let s = 0; s < 2; s++) {
        const stage = await prisma.stage.create({
          data: {
            code: `STG-2026-${String(1000 + i)}-${m + 1}-${s + 1}`,
            milestoneId: milestone.id,
            name: `Stage ${s + 1}: Sub-task Execution & Inspection Package`,
            estimatedValue: milestone.estimatedValue / 2,
            actualCost: (milestone.estimatedCost / 2) * 0.9,
            progress: milestone.progress,
            weight: 50,
            approvedProgress: milestone.approvedProgress,
            invoiceRequestStatus: milestone.invoiceStatus === "INVOICED" ? "APPROVED" : "UNINVOICED",
            estMaterials: 50000,
            estManpower: 80000,
            estEquipment: 30000,
            actMaterials: 48000,
            actManpower: 76000,
            actEquipment: 29000
          }
        });
        stages.push(stage);

        if (m === 0 && s === 0) {
          await prisma.stageCostLineItem.createMany({
            data: [
              { stageId: stage.id, category: "MATERIALS", isActual: false, itemName: "Structural Rebar & Fasteners", unit: "TON", quantity: 18, unitPrice: 2800 },
              { stageId: stage.id, category: "MANPOWER", isActual: true, itemName: "Certified Site Welding & Rigging Crew", unit: "HRS", quantity: 1200, unitPrice: 63.33 },
              { stageId: stage.id, category: "EQUIPMENT", isActual: true, itemName: "Mobile Crane & Generator Deployment", unit: "DAYS", quantity: 10, unitPrice: 2900 }
            ]
          });

          await prisma.projectCost.create({
            data: {
              code: `PCOST-2026-${String(1000 + i).padStart(6, '0')}`,
              projectId: project.id,
              stageId: stage.id,
              category: "Manpower & Materials",
              description: `Stage 1 baseline execution cost ledger for ${project.code}`,
              quantity: 1,
              unit: "LOT",
              unitCost: 153000,
              estimatedCost: 160000,
              actualCost: 153000,
              supplier: "GCM Internal Operations",
              sourceModule: "PROJECTS"
            }
          });
        }
      }
    }
  }

  // 7. SEED ENTERPRISE TRANSACTIONS (55+ HEADERS, PARTIES, LINE ITEMS, FINANCIAL SUMMARIES, TERMS, RESPONSIBILITIES, VERSIONS)
  console.log("\n[7/12] Seeding Enterprise Transactions (55+ Headers & Complete Quotation Breakdown)...");
  const TXN_TOTAL = 55;
  for (let i = 0; i < TXN_TOTAL; i++) {
    const client = randEl(directClients);
    const cost = randInt(200000, 1500000);
    const markup = 25;
    const rev = Number((cost * (1 + markup / 100)).toFixed(2));
    const vat = Number((rev * 0.15).toFixed(2));
    const grandTotal = rev + vat;

    const txHeader = await prisma.transactionHeader.create({
      data: {
        code: `TXN-2026-${String(1000 + i).padStart(6, '0')}`,
        clientId: client.id,
        transactionType: "Quotation / Commercial Offer",
        revisionCount: 1,
        subject: `Supply and Comprehensive Service Package for ${client.name} #${i + 1}`,
        status: randEl(["Draft", "Pending Approval", "Approved", "Converted"]),
        currency: "SAR",
        createdBy: randEl(users).id
      }
    });

    // Transaction Parties (2 per transaction)
    await prisma.transactionParty.create({
      data: {
        transactionId: txHeader.id,
        partyType: "CLIENT",
        name: client.name,
        contactName: faker.person.fullName(),
        email: client.email,
        phone: client.phone,
        crNumber: client.crNumber,
        vatNumber: client.vatNumber,
        address: "Riyadh Industrial City, Saudi Arabia"
      }
    });
    await prisma.transactionParty.create({
      data: {
        transactionId: txHeader.id,
        partyType: "SUPPLIER_GCM",
        name: "Gulf Combined Multidisciplinary Co.",
        contactName: "Tariq Al-Mansoor",
        email: "director@gcm.com",
        phone: "+966 11 456 7890",
        crNumber: "1010998877",
        vatNumber: "310199887700003",
        address: "King Fahd Road, Al-Olaya, Riyadh, KSA"
      }
    });

    // Line Items (3 per transaction)
    for (let li = 0; li < 3; li++) {
      const qty = randInt(5, 50);
      const unitCost = randInt(500, 3000);
      const unitSelling = unitCost * 1.25;
      const totCost = qty * unitCost;
      const totSelling = qty * unitSelling;
      const liVat = totSelling * 0.15;
      await prisma.transactionLineItem.create({
        data: {
          transactionId: txHeader.id,
          itemNumber: li + 1,
          description: `Certified Technical Service & Material Component #${li + 1}`,
          quantity: qty,
          unit: randEl(["MONTH", "DAY", "HRS", "LOT"]),
          costPricePerUnitExVat: unitCost,
          sellingPricePerUnitExVat: unitSelling,
          totalCostExVat: totCost,
          totalSellingExVat: totSelling,
          netProfitExVat: totSelling - totCost,
          markupPercentage: 25,
          grossMarginPercentage: 20,
          vatRatePercentage: 15,
          vatAmount: liVat,
          totalIncVat: totSelling + liVat
        }
      });
    }

    // Financial Summary
    await prisma.transactionFinancialSummary.create({
      data: {
        transactionId: txHeader.id,
        currency: "SAR",
        vatRatePercentage: 15,
        totalCostExVat: cost,
        totalRevenueExVat: rev,
        netProfitExVat: rev - cost,
        markupPercentage: markup,
        grossMarginPercentage: 20,
        clientVatAmount: vat,
        clientGrandTotalIncVat: grandTotal
      }
    });

    // Terms
    await prisma.transactionTerms.create({
      data: {
        transactionId: txHeader.id,
        quoteValidityDays: 30,
        paymentTerms: "30 Days Net from Invoice Submission",
        deliveryWindowMinDays: 7,
        deliveryWindowMaxDays: 21,
        subVendorDeliveryType: "Direct Site Mobilization",
        clientFacingDeliveryMinDays: 7,
        clientFacingDeliveryMaxDays: 21,
        cancellationPolicy: "Standard GCM Commercial Terms apply.",
        notes: "Mobilization commenced upon LPO receipt and site access pass clearance."
      }
    });

    // Responsibilities
    await prisma.transactionClientResponsibility.create({
      data: {
        transactionId: txHeader.id,
        responsibilityText: "Provide prompt gate passes, safety orientation clearances, and staging laydown area access.",
        isRequired: true
      }
    });

    // Versions
    await prisma.transactionVersion.create({
      data: {
        transactionId: txHeader.id,
        versionCode: "v1.0",
        revisionNumber: 1,
        status: "ACTIVE",
        isLocked: false,
        createdBy: randEl(users).id
      }
    });
  }

  // 8. SEED WORKERS (120) & FULL MANPOWER OPERATIONAL CHAIN (55+ MPRs, DGs, DGWs, WAs, MOBs, ATTs, GTs, GTWs, PAYROLL & INVOICE READY RECORDS)
  console.log("\n[8/12] Seeding Workers & Full Manpower Operations Pipeline (55+ Deployments)...");
  const workers = [];
  const trades = [
    "Electrical Technician", "Mechanical Fitter", "Safety Officer", "Pipe Welder (6G)",
    "Rigging Supervisor", "Heavy Equipment Operator", "Scaffolder", "Civil Foreman",
    "Instrument Tech", "Quality Inspector", "HVAC Specialist", "Industrial Painter"
  ];

  for (let i = 0; i < 120; i++) {
    const fn = faker.person.firstName();
    const ln = faker.person.lastName();
    const trade = trades[i % trades.length];

    // Seed realistic document expiry dates
    let iqamaExp: Date;
    let passportExp: Date;
    if (i < 4) {
      // Already expired (3 to 12 days ago)
      iqamaExp = new Date(Date.now() - (i * 3 + 3) * 86400000);
      passportExp = new Date(Date.now() + randInt(60, 365) * 86400000);
    } else if (i < 10) {
      // Expiring soon (4 to 26 days)
      iqamaExp = new Date(Date.now() + (i * 3 + 1) * 86400000);
      passportExp = new Date(Date.now() + randInt(60, 365) * 86400000);
    } else if (i < 14) {
      // Passport expiring soon
      iqamaExp = new Date(Date.now() + randInt(90, 400) * 86400000);
      passportExp = new Date(Date.now() + ((i - 10) * 5 + 4) * 86400000);
    } else {
      // Healthy future validity
      iqamaExp = new Date(Date.now() + randInt(60, 500) * 86400000);
      passportExp = new Date(Date.now() + randInt(180, 800) * 86400000);
    }

    const worker = await prisma.worker.create({
      data: {
        code: `WRK-${1000 + i}`,
        personnelDomain: "MANPOWER_WORKER",
        employmentType: "FREELANCER",
        first_name: fn,
        last_name: ln,
        full_name: `${fn} ${ln}`,
        nationality: randEl(["Saudi Arabia", "India", "Pakistan", "Philippines", "Egypt", "Jordan", "Nepal"]),
        iqama_number: `${randInt(1000000000, 2999999999)}`,
        iqama_expiry: iqamaExp,
        passport_number: `P${randInt(10000000, 99999999)}`,
        passport_expiry: passportExp,
        trade,
        job_title: trade,
        skill_level: "Senior Qualified",
        status: "ACTIVE",
        deploymentStatus: i < 40 ? "MOBILIZED" : "BENCH",
        base_salary: randInt(3500, 9000),
        hourly_rate: randInt(25, 65),
        overtime_rate: randInt(35, 95),
        housing_allowance: 1000,
        transportation_allowance: 500,
        bank_name: "Al Rajhi Bank",
        iban: `SA${randInt(10, 99)}80000${randInt(1000000000, 9999999999)}`
      }
    });
    workers.push(worker);

    // Seed KSA statutory & industrial compliance certifications for the first 25 workers
    if (i < 25) {
      const ajeerExp = i % 7 === 0
        ? new Date(Date.now() + 12 * 86400000) // Expiring soon
        : i % 11 === 0
          ? new Date(Date.now() - 5 * 86400000) // Expired
          : new Date(Date.now() + 180 * 86400000);
      const gatePassExp = i % 9 === 0
        ? new Date(Date.now() + 18 * 86400000)
        : new Date(Date.now() + 240 * 86400000);
      await prisma.workerCertification.createMany({
        data: [
          {
            workerId: worker.id,
            certType: "IQAMA",
            certNumber: worker.iqama_number,
            issuingAuthority: "Jawazat (MOI KSA)",
            issueDate: new Date(Date.now() - 180 * 86400000),
            expiryDate: iqamaExp,
            status: iqamaExp < new Date() ? "EXPIRED" : "VALID",
          },
          {
            workerId: worker.id,
            certType: "AJEER",
            certNumber: `AJR-2026-${10000 + i}`,
            issuingAuthority: "Qiwa / Ajeer Portal",
            issueDate: new Date(Date.now() - 90 * 86400000),
            expiryDate: ajeerExp,
            status: ajeerExp < new Date() ? "EXPIRED" : "VALID",
          },
          {
            workerId: worker.id,
            certType: "GATE_PASS",
            certNumber: `GP-ARM-${5000 + i}`,
            issuingAuthority: i % 2 === 0 ? "Saudi Aramco Security" : "SABIC / Royal Commission",
            issueDate: new Date(Date.now() - 60 * 86400000),
            expiryDate: gatePassExp,
            status: "VALID",
          },
          {
            workerId: worker.id,
            certType: "MEDICAL",
            certNumber: `MED-${2000 + i}`,
            issuingAuthority: "Al-Mana Occupational Clinic",
            issueDate: new Date(Date.now() - 120 * 86400000),
            expiryDate: new Date(Date.now() + 245 * 86400000),
            status: "VALID",
          },
        ],
      });
    }
  }

  const MPR_TOTAL = 55;
  for (let i = 0; i < MPR_TOTAL; i++) {
    const client = directClients[i % directClients.length];
    const contract = contracts[i % contracts.length];
    const project = projects[i % projects.length];

    const mpr = await prisma.manpowerRequirement.create({
      data: {
        code: `MPR-2026-${String(1000 + i).padStart(6, '0')}`,
        client_id: client.id,
        contract_id: contract.id,
        project_id: project.id,
        site_location: randEl(["Ras Tanura Refinery", "NEOM Bay Phase 2", "Jubail Industrial Plant", "Yanbu Petrochemical Complex", "Riyadh Metro Line 3", "Jafurah Gas Field", "Diriyah Gate Sector 4"]),
        request_title: `${randEl(trades)} Squad Deployment #${i + 1}`,
        request_date: faker.date.recent({ days: 30 }),
        required_start_date: faker.date.recent({ days: 15 }),
        expected_end_date: faker.date.future(),
        requested_by: randEl(users).id,
        status: "APPROVED"
      }
    });

    const isUnfulfilled = i < 10;
    const reqQty = isUnfulfilled ? 8 : 6;
    const assignQty = isUnfulfilled ? 4 : 6;
    const remainQty = reqQty - assignQty;
    const fulPct = Math.round((assignQty / reqQty) * 100);

    const mprLine = await prisma.manpowerRequirementLine.create({
      data: {
        code: `MPRL-2026-${String(1000 + i).padStart(6, '0')}`,
        manpower_requirement_id: mpr.id,
        trade: randEl(trades),
        required_quantity: reqQty,
        reserved_quantity: assignQty,
        assigned_quantity: assignQty,
        mobilized_quantity: assignQty,
        active_quantity: assignQty,
        remaining_quantity: remainQty,
        fulfilment_percentage: fulPct,
        client_regular_rate: 65,
        client_overtime_rate: 95,
        default_worker_cost_rate: 35,
        start_date: new Date()
      }
    });

    // Deployment Group
    const dg = await prisma.deploymentGroup.create({
      data: {
        code: `DG-2026-${String(1000 + i).padStart(6, '0')}`,
        manpower_requirement_id: mpr.id,
        name: `Deployment Squad ${i + 1} - ${mpr.site_location}`,
        client_id: mpr.client_id,
        contract_id: mpr.contract_id,
        project_id: mpr.project_id,
        site_location: mpr.site_location,
        start_date: new Date(),
        created_by: randEl(users).id,
        status: "ACTIVE"
      }
    });

    const dgWorkers = [];
    for (let w = 0; w < 4; w++) {
      const worker = workers[(i * 4 + w) % workers.length];
      const wAssgn = await prisma.workerAssignment.create({
        data: {
          code: `WA-2026-${String(1000 + i)}-${w + 1}`,
          worker_id: worker.id,
          manpower_requirement_id: mpr.id,
          manpower_requirement_line_id: mprLine.id,
          deployment_group_id: dg.id,
          client_id: mpr.client_id,
          clientId: mpr.client_id,
          contract_id: mpr.contract_id,
          contractId: mpr.contract_id,
          project_id: mpr.project_id,
          projectId: mpr.project_id,
          start_date: new Date(),
          status: "ACTIVE"
        }
      });

      const dgw = await prisma.deploymentGroupWorker.create({
        data: {
          code: `DGW-2026-${String(1000 + i)}-${w + 1}`,
          manpower_requirement_id: mpr.id,
          manpower_requirement_line_id: mprLine.id,
          deployment_group_id: dg.id,
          worker_id: worker.id,
          worker_assignment_id: wAssgn.id,
          trade: mprLine.trade,
          client_regular_rate: 65,
          client_overtime_rate: 95,
          worker_regular_cost_rate: 35,
          worker_overtime_cost_rate: 50,
          start_date: new Date(),
          added_by: randEl(users).id,
          status: "ACTIVE"
        }
      });
      dgWorkers.push(dgw);

      // Mobilization Record
      await prisma.mobilizationRecord.create({
        data: {
          code: `MOB-2026-${String(1000 + i)}-${w + 1}`,
          manpower_requirement_id: mpr.id,
          deployment_group_id: dg.id,
          worker_assignment_id: wAssgn.id,
          worker_id: worker.id,
          transport_status: "COMPLETED",
          site_access_status: "APPROVED",
          safety_induction_status: "COMPLETED",
          medical_clearance_status: "FIT",
          planned_mobilization_date: new Date(),
          actual_mobilization_date: new Date(),
          status: "COMPLETED"
        }
      });

      // Attendance
      await prisma.attendance.create({
        data: {
          code: `ATT-2026-${String(1000 + i)}-${w + 1}`,
          manpower_requirement_id: mpr.id,
          deployment_group_id: dg.id,
          worker_assignment_id: wAssgn.id,
          worker_id: worker.id,
          work_date: new Date(),
          attendance_status: "PRESENT",
          regular_hours: 8,
          overtime_hours: 2,
          site_location: dg.site_location,
          created_by: randEl(users).id
        }
      });
    }

    // Group Timesheet
    const totalReg = dgWorkers.length * 176;
    const totalOt = dgWorkers.length * 24;
    const tsStatus = i < 4 ? "PENDING_VERIFICATION" : (i < 8 ? "DRAFT" : "APPROVED");
    const tsPeriodStart = i < 8 ? new Date(Date.now() - 14 * 86400000) : new Date(2026, 6, 1);
    const tsPeriodEnd = i < 8 ? new Date() : new Date(2026, 6, 31);

    const gt = await prisma.groupTimesheet.create({
      data: {
        code: `GT-2026-${String(1000 + i).padStart(6, '0')}`,
        manpower_requirement_id: mpr.id,
        deployment_group_id: dg.id,
        client_id: mpr.client_id,
        contract_id: mpr.contract_id,
        project_id: mpr.project_id,
        period_type: "MONTHLY",
        period_start: tsPeriodStart,
        period_end: tsPeriodEnd,
        worker_count: dgWorkers.length,
        total_regular_hours: totalReg,
        total_overtime_hours: totalOt,
        total_approved_regular_hours: tsStatus === "APPROVED" ? totalReg : 0,
        total_approved_overtime_hours: tsStatus === "APPROVED" ? totalOt : 0,
        status: tsStatus
      }
    });

    for (const dgw of dgWorkers) {
      await prisma.groupTimesheetWorker.create({
        data: {
          group_timesheet_id: gt.id,
          deployment_group_worker_id: dgw.id,
          worker_id: dgw.worker_id,
          regular_hours: 176,
          overtime_hours: 24,
          approved_regular_hours: 176,
          approved_overtime_hours: 24
        }
      });

      const prCost = 176 * 35 + 24 * 50;
      // Payroll Ready Record
      await prisma.payrollReadyRecord.create({
        data: {
          code: `PRR-2026-${String(1000 + i)}-${dgw.code}`,
          manpower_requirement_id: mpr.id,
          manpower_requirement_line_id: dgw.manpower_requirement_line_id,
          deployment_group_id: dg.id,
          group_timesheet_id: gt.id,
          assignment_id: dgw.worker_assignment_id,
          workerAssignmentId: dgw.worker_assignment_id,
          worker_id: dgw.worker_id,
          payroll_period: "2026-07",
          payroll_amount: prCost,
          gross_pay_amount: prCost,
          normal_hours: 176,
          approved_regular_hours: 176,
          overtime_hours: 24,
          approved_overtime_hours: 24,
          hourly_cost_rate: 35,
          hourly_rate: 35,
          overtime_cost_rate: 50,
          total_cost: prCost,
          source_module: "MANPOWER",
          source_type: "TIMESHEET",
          status: "READY"
        }
      });
    }

    // Invoice Ready Record (Billing aggregation)
    const billAmount = totalReg * 65 + totalOt * 95;
    const vatAmt = Math.round(((billAmount * 0.15) + Number.EPSILON) * 100) / 100;
    const totalAmt = Math.round(((billAmount + vatAmt) + Number.EPSILON) * 100) / 100;
    await prisma.invoiceReadyRecord.create({
      data: {
        code: `IRR-2026-${String(1000 + i).padStart(6, '0')}`,
        manpower_requirement_id: mpr.id,
        deployment_group_id: dg.id,
        group_timesheet_id: gt.id,
        client_id: mpr.client_id,
        clientId: mpr.client_id,
        contract_id: mpr.contract_id,
        contractId: mpr.contract_id,
        project_id: mpr.project_id,
        projectId: mpr.project_id,
        amount: billAmount,
        billing_amount: billAmount,
        total_billable_hours: totalReg + totalOt,
        total_billable_amount: billAmount,
        total_billing: billAmount,
        vatAmount: vatAmt,
        totalAmount: totalAmt,
        source_module: "MANPOWER",
        sourceModule: "manpower",
        source_type: "TIMESHEET",
        sourceType: "timesheet",
        status: "READY"
      }
    });
  }

  // 9. SEED EQUIPMENT (35+ FLEET ASSETS), USAGE & ASSIGNMENTS
  console.log("\n[9/12] Seeding Heavy Equipment Fleet (35+ Assets), Assignments & Daily Usages...");
  const equipmentNames = [
    { name: "Liebherr LTM 1250-5.1 (250T All-Terrain Mobile Crane)", type: "Mobile Crane", rate: 4500 },
    { name: "Tadano GR-800EX (80T Rough Terrain Crane)", type: "Rough Terrain Crane", rate: 2200 },
    { name: "Kato CR-350Ri (35T City Crane)", type: "City Crane", rate: 1800 },
    { name: "Liebherr LR 1300 SX (300T Crawler Crane)", type: "Crawler Crane", rate: 6500 },
    { name: "Caterpillar 349D Hydraulic Excavator", type: "Earthmoving Excavator", rate: 1600 },
    { name: "Komatsu PC400LC-8 Heavy Excavator", type: "Earthmoving Excavator", rate: 1550 },
    { name: "CAT 966H Wheel Loader", type: "Wheel Loader", rate: 1400 },
    { name: "Volvo L220H Large Wheel Loader", type: "Wheel Loader", rate: 1650 },
    { name: "Komatsu D155A Bulldozer Heavy Track", type: "Bulldozer", rate: 2000 },
    { name: "CAT D8T Heavy Track Bulldozer", type: "Bulldozer", rate: 2200 },
    { name: "Mercedes-Benz Actros 4144 8x4 Heavy Tipper", type: "Dump Truck", rate: 850 },
    { name: "Volvo FMX 460 6x4 Tipper Dump Truck", type: "Dump Truck", rate: 820 },
    { name: "Genie S-85 Telescopic Boom Lift (28m Access)", type: "Manlift Boom", rate: 750 },
    { name: "JLG 1350SJP Ultra Boom Lift (41m Reach)", type: "High-Reach Manlift", rate: 1500 },
    { name: "Genie GS-4047 Electric Scissor Lift (14m)", type: "Scissor Lift", rate: 380 },
    { name: "Atlas Copco QAS 500kVA Soundproof Generator", type: "Power Generator", rate: 950 },
    { name: "Cummins C550D5e 500kVA Heavy Generator", type: "Power Generator", rate: 920 },
    { name: "Perkins 250kVA Mobile Standby Generator", type: "Power Generator", rate: 580 },
    { name: "Ingersoll Rand 750 CFM High-Pressure Air Compressor", type: "Air Compressor", rate: 650 },
    { name: "Doosan 375 CFM Portable Air Compressor", type: "Air Compressor", rate: 450 },
    { name: "Miller Big Blue 500X Diesel Welding Rig", type: "Welding Generator", rate: 450 },
    { name: "Lincoln Vantage 500 Diesel Welder Machine", type: "Welding Generator", rate: 440 },
    { name: "HAMM 3411 Heavy Vibratory Soil Compactor", type: "Compactor / Roller", rate: 1100 },
    { name: "BOMAG BW 211 D-40 Single Drum Roller", type: "Soil Compactor", rate: 1050 },
    { name: "DYNAPAC CC424HF Asphalt Tandem Roller", type: "Asphalt Roller", rate: 1250 },
    { name: "MAN TGS 40.480 6x6 Heavy Lowbed Prime Mover", type: "Lowbed Trailer", rate: 1800 },
    { name: "Mercedes-Benz Actros 3340 Flatbed Crane Truck (12T Hiab)", type: "Boom Truck", rate: 1350 },
    { name: "Toyota 5FD70 7-Ton Heavy Diesel Forklift", type: "Forklift", rate: 550 },
    { name: "CAT DP30N 3-Ton Industrial Forklift", type: "Forklift", rate: 350 },
    { name: "JCB 540-170 Telehandler (17m Reach)", type: "Telehandler", rate: 850 },
    { name: "Bobcat S650 Skid Steer Loader", type: "Skid Steer", rate: 480 },
    { name: "CAT 140K Motor Grader (14ft Blade)", type: "Motor Grader", rate: 1750 },
    { name: "Mercedes-Benz 20,000L Industrial Water Tanker", type: "Water Tanker", rate: 650 },
    { name: "MAN 16,000L Vacuum Sewage / Sludge Tanker", type: "Vacuum Tanker", rate: 950 },
    { name: "Generac Mobile 4x1000W LED Lighting Tower", type: "Lighting Tower", rate: 250 },
  ];

  for (let i = 0; i < equipmentNames.length; i++) {
    const raw = equipmentNames[i];
    const isAssigned = i % 3 !== 0;
    const eq = await prisma.equipment.create({
      data: {
        code: `EQ-2026-${String(1000 + i).padStart(6, '0')}`,
        name: raw.name,
        type: raw.type,
        dailyRate: raw.rate,
        status: isAssigned ? "ASSIGNED" : "AVAILABLE"
      }
    });

    // Equipment Assignment
    if (isAssigned) {
      const prj = projects[i % projects.length];
      const cl = directClients[i % directClients.length];
      await prisma.equipmentAssignment.create({
        data: {
          code: `EA-2026-${String(1000 + i).padStart(6, '0')}`,
          equipmentId: eq.id,
          assignmentType: i % 2 === 0 ? "PROJECT" : "RENTAL",
          projectId: prj.id,
          clientId: cl.id,
          startDate: faker.date.recent({ days: 30 }),
          dailyRate: eq.dailyRate,
          status: "ACTIVE"
        }
      });
    }

    // Equipment Usage
    await prisma.equipmentUsage.create({
      data: {
        code: `EQU-2026-${String(1000 + i).padStart(6, '0')}`,
        equipmentId: eq.id,
        projectId: projects[i % projects.length].id,
        date: new Date(),
        hoursUsed: 8,
        cost: eq.dailyRate,
        status: "INVOICE_READY",
        operatorName: faker.person.fullName()
      }
    });

    if (i < 18) {
      const mStatuses = ["SCHEDULED", "IN_PROGRESS", "WAITING_PARTS", "COMPLETED"];
      const mTypes = ["PREVENTATIVE", "OIL_SERVICE", "HYDRAULIC", "INSPECTION_SAFETY", "BREAKDOWN"];
      const mStatus = mStatuses[i % mStatuses.length];
      const partsCost = randInt(800, 6500);
      const laborCost = randInt(400, 2500);
      await prisma.equipmentMaintenance.create({
        data: {
          code: `MNT-2026-${String(1000 + i).padStart(6, '0')}`,
          equipmentId: eq.id,
          serviceType: mTypes[i % mTypes.length],
          priority: i % 4 === 0 ? "HIGH" : "MEDIUM",
          status: mStatus,
          title: `${mTypes[i % mTypes.length].replace("_", " ")} Service — ${eq.name}`,
          description: "Scheduled 500-hour inspection, filter replacement, and hydraulic pressure verification.",
          scheduledDate: faker.date.recent({ days: 15 }),
          completedDate: mStatus === "COMPLETED" ? new Date() : null,
          meterHours: randInt(1200, 6800),
          technicianName: "Eng. Salman Al-Otaibi",
          workshopVendor: "GCM Heavy Equipment Workshop - Yanbu",
          partsCost,
          laborCost,
          totalCost: partsCost + laborCost,
          sparePartsUsed: "Hydraulic Filter Kit, 15W-40 Engine Oil, Seals"
        }
      });
    }
  }

  // 10. SEED MATERIALS (100+ CATALOG), INVENTORY MOVEMENTS, PURCHASE ORDERS (35+), PO ITEMS & GRNS
  console.log("\n[10/12] Seeding Materials (100+), Movements, Purchase Orders (35+), PO Items & GRNs...");
  const baseMaterials = [
    { name: "High-Tensile Rebar Grade 60 (16mm)", unit: "TON", cost: 2850, qty: 150, min: 20 },
    { name: "High-Tensile Rebar Grade 60 (20mm)", unit: "TON", cost: 2880, qty: 120, min: 20 },
    { name: "High-Tensile Rebar Grade 60 (25mm)", unit: "TON", cost: 2920, qty: 95, min: 15 },
    { name: "High-Tensile Rebar Grade 60 (32mm)", unit: "TON", cost: 2980, qty: 80, min: 15 },
    { name: "Structural Steel H-Beams (HEA 300)", unit: "TON", cost: 3600, qty: 85, min: 20 },
    { name: "Structural Steel I-Beams (IPE 240)", unit: "TON", cost: 3550, qty: 110, min: 25 },
    { name: "Structural Steel Wide Flange (W12x45)", unit: "TON", cost: 3700, qty: 65, min: 15 },
    { name: "Mild Steel Hollow Square Sections (100x100x6mm)", unit: "MTR", cost: 85, qty: 600, min: 100 },
    { name: "Mild Steel Rectangular Tubes (150x100x5mm)", unit: "MTR", cost: 95, qty: 450, min: 80 },
    { name: "Hot-Rolled Carbon Steel Chequered Plates (6mm)", unit: "SHT", cost: 420, qty: 75, min: 15 },
    { name: "Portland Cement Type I (50kg Bags)", unit: "BAG", cost: 18.5, qty: 4500, min: 50 },
    { name: "Sulfate Resistant Cement Type V (50kg Bags)", unit: "BAG", cost: 21.0, qty: 3200, min: 100 },
    { name: "Silica Sand Blasting Abrasive Medium (25kg)", unit: "BAG", cost: 32.0, qty: 1200, min: 150 },
    { name: "Concrete Curing Compound Chemical Drum (200L)", unit: "DRUM", cost: 680, qty: 40, min: 10 },
    { name: "Epoxy Grout High-Flow Precision System (3-Part)", unit: "SET", cost: 295, qty: 85, min: 20 },
    { name: "Industrial Scaffolding Steel Pipes (6m)", unit: "PCS", cost: 95, qty: 2200, min: 100 },
    { name: "Forged Steel Drop-Forged Double Couplers (2\")", unit: "PCS", cost: 14.5, qty: 6500, min: 500 },
    { name: "Swivel Couplers for Scaffolding (2\")", unit: "PCS", cost: 15.0, qty: 4800, min: 400 },
    { name: "Galvanized Steel Scaffolding Walkway Boards (3m)", unit: "PCS", cost: 115, qty: 950, min: 100 },
    { name: "Heavy Duty Adjustable Base Jacks (600mm)", unit: "PCS", cost: 48, qty: 1400, min: 150 },
    { name: "High-Pressure Hydraulic Oil ISO VG 46 (208L Drum)", unit: "DRUM", cost: 1650, qty: 6, min: 20 }, // LOW STOCK ALERT
    { name: "Heavy Duty Safety PPE Inspection Kit", unit: "SET", cost: 350, qty: 12, min: 25 }, // LOW STOCK ALERT
    { name: "Industrial Gear Oil SAE 85W-140 (208L Drum)", unit: "DRUM", cost: 1850, qty: 35, min: 10 },
    { name: "Heavy Engine Diesel Oil 15W-40 CI-4 (208L Drum)", unit: "DRUM", cost: 1550, qty: 48, min: 12 },
    { name: "Lithium EP-2 Extreme Pressure Grease (18kg Pail)", unit: "PAIL", cost: 240, qty: 80, min: 15 },
    { name: "Industrial Antifreeze Coolant 50/50 Premix (208L)", unit: "DRUM", cost: 1100, qty: 28, min: 8 },
    { name: "Carbon Steel Seamless Pipe ASTM A106 Gr.B (4\" SCH 40)", unit: "MTR", cost: 145, qty: 850, min: 100 },
    { name: "Carbon Steel Seamless Pipe ASTM A106 Gr.B (6\" SCH 40)", unit: "MTR", cost: 225, qty: 600, min: 80 },
    { name: "Carbon Steel Seamless Pipe ASTM A106 Gr.B (8\" SCH 40)", unit: "MTR", cost: 360, qty: 400, min: 50 },
    { name: "Stainless Steel Pipe 316L (2\" SCH 10S)", unit: "MTR", cost: 210, qty: 300, min: 40 },
    { name: "Stainless Steel Pipe 316L (4\" SCH 40S)", unit: "MTR", cost: 480, qty: 180, min: 30 },
    { name: "Carbon Steel Weld-Neck Flange Class 150 (4\")", unit: "PCS", cost: 110, qty: 220, min: 30 },
    { name: "Carbon Steel Weld-Neck Flange Class 300 (6\")", unit: "PCS", cost: 240, qty: 140, min: 20 },
    { name: "Spiral Wound Gasket SS316 with Graphite Filler (4\" 150#)", unit: "PCS", cost: 28, qty: 550, min: 80 },
    { name: "Stud Bolts with 2 Heavy Hex Nuts ASTM A193 B7 (5/8\"x4\")", unit: "SET", cost: 12.5, qty: 2400, min: 300 },
    { name: "Industrial Cast Steel Gate Valve Class 150 (4\")", unit: "PCS", cost: 850, qty: 45, min: 10 },
    { name: "Industrial Ball Valve SS316 Full Port Class 300 (2\")", unit: "PCS", cost: 420, qty: 60, min: 12 },
    { name: "E7018 Low Hydrogen Welding Electrodes (3.2mm 5kg Pack)", unit: "PACK", cost: 65, qty: 450, min: 60 },
    { name: "ER70S-6 TIG Welding Filler Wire (2.4mm 5kg Pack)", unit: "PACK", cost: 95, qty: 280, min: 40 },
    { name: "E316L-16 Stainless Steel Welding Rods (2.5mm)", unit: "PACK", cost: 180, qty: 140, min: 25 },
    { name: "Industrial Argon Gas Shielding Cylinder (50L)", unit: "CYL", cost: 140, qty: 90, min: 20 },
    { name: "Industrial Oxygen Compressed Gas Cylinder (50L)", unit: "CYL", cost: 65, qty: 160, min: 30 },
    { name: "Industrial Acetylene Gas Cylinder (40L)", unit: "CYL", cost: 185, qty: 75, min: 15 },
    { name: "XLPE Armored Low Voltage Copper Power Cable 4x16mm²", unit: "MTR", cost: 58, qty: 1500, min: 200 },
    { name: "XLPE Armored Low Voltage Copper Power Cable 4x70mm²", unit: "MTR", cost: 220, qty: 800, min: 100 },
    { name: "XLPE Armored High Voltage Cable 3x240mm² 15kV", unit: "MTR", cost: 680, qty: 350, min: 50 },
    { name: "Flexible Earth Grounding Braid Copper 70mm²", unit: "MTR", cost: 42, qty: 900, min: 150 },
    { name: "Perforated Heavy-Duty Cable Tray Galvanized (300mm x 50mm)", unit: "MTR", cost: 75, qty: 650, min: 100 },
    { name: "Industrial Explosion-Proof LED High-Bay Light Fixture (150W)", unit: "PCS", cost: 620, qty: 120, min: 20 },
    { name: "Industrial Electrical Distribution Board (12-Way 250A MCCB)", unit: "SET", cost: 2800, qty: 25, min: 5 },
    { name: "Heavy Duty Safety Full Body Harness with Twin Lanyard", unit: "SET", cost: 280, qty: 320, min: 50 },
    { name: "MSA V-Gard Industrial Safety Hard Hat Helmet", unit: "PCS", cost: 45, qty: 850, min: 100 },
    { name: "Impact-Resistant Anti-Fog Safety Goggles UV400", unit: "PCS", cost: 18, qty: 1200, min: 200 },
    { name: "Leather Rigger Heavy Duty Work Gloves (Pack of 12)", unit: "PACK", cost: 75, qty: 450, min: 80 },
    { name: "Steel Toe Industrial Safety Boots S3 Certified", unit: "PAIR", cost: 165, qty: 400, min: 60 },
    { name: "High-Visibility Reflective Safety Vest Class 2", unit: "PCS", cost: 15, qty: 1800, min: 250 },
    { name: "Chemical Splash Protective Coveralls Type 4/5/6", unit: "PCS", cost: 48, qty: 500, min: 80 },
    { name: "Half-Face Reusable Gas & Vapor Respirator Mask", unit: "SET", cost: 110, qty: 220, min: 40 },
    { name: "Portable Multi-Gas Detector 4-Gas (LEL/O2/CO/H2S)", unit: "UNIT", cost: 2400, qty: 30, min: 6 },
    { name: "Industrial Two-Part Zinc-Rich Epoxy Primer (20L)", unit: "KIT", cost: 580, qty: 65, min: 12 },
    { name: "Aliphatic Polyurethane Topcoat Marine Grade (20L)", unit: "KIT", cost: 720, qty: 55, min: 10 },
    { name: "Solvent Thinner for Epoxy Paints (20L Pail)", unit: "PAIL", cost: 140, qty: 110, min: 20 },
    { name: "Geotextile Non-Woven Filtration Membrane (4m x 100m Roll)", unit: "ROLL", cost: 850, qty: 40, min: 8 },
    { name: "High-Density Polyethylene HDPE Liner Sheet (1.5mm 7m x 100m)", unit: "ROLL", cost: 2600, qty: 22, min: 5 },
    { name: "PVC Electrical Conduit Heavy Gauge (25mm x 3m)", unit: "PCS", cost: 12, qty: 3500, min: 400 },
    { name: "GI Flexible Conduit Steel Interlocked (1\" x 30m Roll)", unit: "ROLL", cost: 195, qty: 85, min: 15 },
    { name: "Industrial Pipe Insulation Mineral Wool Section (4\" x 50mm)", unit: "MTR", cost: 48, qty: 750, min: 100 },
    { name: "Aluminum Cladding Jacketing Coil (0.6mm x 1m x 50m)", unit: "ROLL", cost: 980, qty: 30, min: 6 },
    { name: "Stainless Steel Banding Straps & Wing Seals (1/2\")", unit: "BOX", cost: 135, qty: 90, min: 15 },
    { name: "Industrial Rigging Wire Rope Slings 4-Leg (24mm x 6m 15T)", unit: "SET", cost: 1850, qty: 28, min: 5 },
    { name: "Webbing Lifting Slings Polyester Flat (5-Ton 6m)", unit: "PCS", cost: 165, qty: 140, min: 25 },
    { name: "Heavy Duty Bow Shackles Alloy Steel Grade 80 (8.5 Ton)", unit: "PCS", cost: 85, qty: 260, min: 40 },
    { name: "Heavy Duty Bow Shackles Alloy Steel Grade 80 (17 Ton)", unit: "PCS", cost: 190, qty: 120, min: 20 },
    { name: "Manual Chain Hoist Block 5-Ton Capacity (6m Lift)", unit: "UNIT", cost: 750, qty: 35, min: 8 },
    { name: "Lever Ratchet Puller Hoist 3-Ton (3m Lift)", unit: "UNIT", cost: 580, qty: 45, min: 10 },
    { name: "Industrial Heavy Duty Extension Power Cable Reel 50m (380V)", unit: "UNIT", cost: 450, qty: 55, min: 12 },
    { name: "Dry Chemical Powder Fire Extinguisher (6kg ABC)", unit: "PCS", cost: 145, qty: 180, min: 30 },
    { name: "CO2 Gas Clean Agent Fire Extinguisher (5kg)", unit: "PCS", cost: 260, qty: 95, min: 18 },
    { name: "Mobile Emergency Eyewash Station 60L Gravity Fed", unit: "UNIT", cost: 850, qty: 24, min: 5 },
    { name: "Emergency Spill Response Kit Oil & Chemical (240L Wheelie)", unit: "KIT", cost: 1150, qty: 20, min: 5 },
  ];

  // Generate up to 105 distinct materials to exceed the 100+ threshold
  const MATERIAL_TOTAL = 105;
  const materials = [];
  for (let i = 0; i < MATERIAL_TOTAL; i++) {
    let raw;
    if (i < baseMaterials.length) {
      raw = baseMaterials[i];
    } else {
      const idx = i - baseMaterials.length + 1;
      raw = {
        name: `Specialized Industrial Grade Auxiliary Component Spec-${idx}`,
        unit: randEl(["PCS", "SET", "MTR", "KG", "BOX", "ROLL"]),
        cost: randInt(45, 1200),
        qty: randInt(50, 800),
        min: randInt(10, 40)
      };
    }

    const mat = await prisma.material.create({
      data: {
        code: `MAT-2026-${String(1000 + i).padStart(6, '0')}`,
        name: raw.name,
        description: `Certified engineering grade material supplied for industrial project works.`,
        quantity: raw.qty,
        minStock: raw.min,
        unitCost: raw.cost,
        unit: raw.unit,
        status: "ACTIVE"
      }
    });
    materials.push(mat);

    // Material Movements
    await prisma.materialMovement.create({
      data: {
        code: `MM-2026-${String(1000 + i).padStart(6, '0')}-RCV`,
        materialId: mat.id,
        type: "RECEIVE",
        quantity: raw.qty,
        reference: `PO-2026-${1000 + i}`,
        notes: "Initial warehouse stocking from approved vendor."
      }
    });
  }

  // 10. SEED PROCUREMENT PIPELINE: SMRs, POs, GRNs & VENDOR BILLS (3-WAY MATCHING)
  console.log("\n[10/12] Seeding Procurement Pipeline (Site Material Requisitions, POs, GRNs & Vendor Bills)...");
  const requisitions = [];
  for (let r = 0; r < 25; r++) {
    const prj = projects[r % projects.length];
    const stg = stages[r % stages.length];
    const smrStatus = r < 12 ? "PO_CREATED" : (r < 18 ? "APPROVED" : (r < 22 ? "PENDING_APPROVAL" : "DRAFT"));
    const smr = await prisma.siteMaterialRequisition.create({
      data: {
        code: `SMR-2026-${String(1000 + r).padStart(6, '0')}`,
        projectId: prj.id,
        stageId: stg ? stg.id : null,
        status: smrStatus,
        requestedBy: "Eng. Ahmed Al-Zahrani (Site Superintendent)",
        requiredDate: new Date(Date.now() + 7 * 86400000),
        notes: `Operational site materials requisition for ${prj.title}`
      }
    });

    const mat = materials[r % materials.length];
    const smrItem = await prisma.siteMaterialRequisitionItem.create({
      data: {
        requisitionId: smr.id,
        materialId: mat ? mat.id : null,
        description: mat ? mat.name : `Standard Site Material Spec Package #${r + 1}`,
        quantity: 10,
        unit: mat ? mat.unit : "PCS",
        estimatedCost: mat ? mat.unitCost : 500
      }
    });
    requisitions.push({ smr, smrItem });
  }

  // Purchase Orders (35+), PO Items & GRNs
  const PO_TOTAL = 35;
  const createdPos = [];
  for (let i = 0; i < PO_TOTAL; i++) {
    const poAmount = randInt(45000, 480000);
    const poStatus = i % 3 === 0 ? "FULLY_RECEIVED" : (i % 3 === 1 ? "ORDERED" : "APPROVED");
    const linkedSmr = requisitions[i % requisitions.length];
    const po = await prisma.purchaseOrder.create({
      data: {
        code: `PO-2026-${String(1000 + i).padStart(6, '0')}`,
        projectId: projects[i % projects.length].id,
        supplierName: `Saudi National Industrial Supplies Co. #${i + 1}`,
        status: poStatus,
        totalAmount: poAmount,
        requisitionId: linkedSmr ? linkedSmr.smr.id : null
      }
    });

    // PO Items
    const poItem = await prisma.poItem.create({
      data: {
        poId: po.id,
        description: linkedSmr?.smrItem?.description || `Industrial Spare Parts & Consumables Package #${i + 1}`,
        quantity: 10,
        unitPrice: poAmount / 10,
        receivedQuantity: po.status === "FULLY_RECEIVED" ? 10 : 5,
        requisitionItemId: linkedSmr ? linkedSmr.smrItem.id : null
      }
    });

    // GRN
    let grnRecord = null;
    if (po.status === "FULLY_RECEIVED" || po.status === "ORDERED") {
      grnRecord = await prisma.grn.create({
        data: {
          code: `GRN-2026-${String(1000 + i).padStart(6, '0')}`,
          poId: po.id,
          receivedDate: new Date(),
          receivedBy: "Procurement Warehouse Officer"
        }
      });
    }

    createdPos.push({ po, poItem, grn: grnRecord });
  }

  // Vendor Bills (20+ bills for 3-way matching)
  for (let b = 0; b < 20; b++) {
    const poEntry = createdPos[b % createdPos.length];
    const isDiscrepancy = b === 3 || b === 7;
    const isPending = b >= 14;
    const matchingStatus = isDiscrepancy ? "TOLERANCE_EXCEEDED" : (isPending ? "UNMATCHED" : "MATCHED");
    const billStatus = isDiscrepancy ? "DISCREPANCY" : (isPending ? "PENDING_MATCH" : (b % 2 === 0 ? "PAID" : "APPROVED"));
    
    const billedUnit = isDiscrepancy ? poEntry.poItem.unitPrice * 1.12 : poEntry.poItem.unitPrice;
    const billedQty = poEntry.poItem.quantity;
    const subtotal = Number((billedQty * billedUnit).toFixed(2));
    const vat = Number((subtotal * 0.15).toFixed(2));
    const total = Number((subtotal + vat).toFixed(2));

    const bill = await prisma.vendorBill.create({
      data: {
        code: `VB-2026-${String(1000 + b).padStart(6, '0')}`,
        vendorBillNo: `INV-SUPP-${202600 + b}`,
        supplierName: poEntry.po.supplierName,
        poId: poEntry.po.id,
        projectId: poEntry.po.projectId,
        subtotal,
        vatAmount: vat,
        totalAmount: total,
        status: billStatus,
        matchingStatus,
        matchNotes: isDiscrepancy ? `Unit price discrepancy: Bill SAR ${billedUnit.toFixed(2)} vs PO SAR ${poEntry.poItem.unitPrice.toFixed(2)}` : "3-way matching verified against PO and GRN."
      }
    });

    await prisma.vendorBillItem.create({
      data: {
        billId: bill.id,
        poItemId: poEntry.poItem.id,
        quantityBilled: billedQty,
        unitPrice: billedUnit,
        totalExVat: subtotal
      }
    });
  }

  // 11. SEED INVOICE REQUESTS (50+), FINANCE INVOICES (WITH ZATCA SEAM), PAYMENTS & PAYROLL BATCHES/PAYSLIPS
  console.log("\n[11/12] Seeding Financial Pipeline (50+ Invoices, ZATCA Seam, Payments, Payroll Batches & Payslips)...");
  let previousHash: string | null = "stub-genesis-hash-2026";
  const INVOICE_TOTAL = 50;

  for (let i = 0; i < INVOICE_TOTAL; i++) {
    const prj = projects[i % projects.length];
    const cl = directClients[i % directClients.length];
    const invAmount = randInt(85000, 950000);
    const isIssued = i < 40;
    let invStatus = "DRAFT";
    if (isIssued) {
      if (i === 1 || i === 4) {
        invStatus = "OVERDUE";
      } else {
        invStatus = randEl(["UNPAID", "PARTIAL", "PAID"]);
      }
    }

    const invReq = await prisma.invoiceRequest.create({
      data: {
        code: `INVR-2026-${String(1000 + i).padStart(6, '0')}`,
        projectId: prj.id,
        amount: invAmount,
        status: isIssued ? "INVOICED" : "APPROVED",
        requestType: "PROGRESS",
        description: `Certified progress billing for ${prj.title}`
      }
    });

    const currentHash = isIssued ? `hash-zatca-sha256-inv-${1000 + i}` : null;

    const lineNet = Number((invAmount / 1.15).toFixed(2));
    const lineTax = Number((invAmount - lineNet).toFixed(2));

    const finInv = await prisma.financeInvoice.create({
      data: {
        code: `INV-2026-${String(1000 + i).padStart(6, '0')}`,
        clientId: cl.id,
        requestId: invReq.id,
        amount: lineNet,
        vatAmount: lineTax,
        grossAmount: invAmount,
        status: invStatus,
        isIssued,
        zatcaUuid: isIssued ? faker.string.uuid() : null,
        zatcaInvoiceHash: currentHash,
        zatcaPreviousInvoiceHash: isIssued ? previousHash : null,
        zatcaQrCode: isIssued ? "AQZHYW1jbwIKMTEwMDk5ODg3NwITMjAyNi0wOC0yMFQxODozMDowMAUFOTUwMDAFCjE0MjUwMA==" : null,
        zatcaClearanceStatus: isIssued ? (i % 5 === 0 ? "REPORTED" : "CLEARED") : null,
        zatcaSubmittedAt: isIssued ? new Date() : null,
        zatcaXmlUrl: null
      }
    });

    await prisma.financeInvoiceLine.create({
      data: {
        invoiceId: finInv.id,
        lineNumber: 1,
        name: `Progress Billing — ${prj.title}`,
        description: `Certified contracting & manpower deliverables (${invReq.code})`,
        quantity: 1,
        unitCode: "PCE",
        unitPrice: lineNet,
        vatRate: 0.15,
        discountAmount: 0,
        lineExtensionAmount: lineNet,
        taxAmount: lineTax,
        roundingAmount: invAmount
      }
    });

    if (isIssued) {
      previousHash = currentHash;
    }

    // Payments for PARTIAL or PAID invoices
    if (invStatus === "PAID") {
      await prisma.payment.create({
        data: {
          code: `PAYM-2026-${String(1000 + i).padStart(6, '0')}`,
          invoiceId: finInv.id,
          amount: invAmount,
          paymentDate: new Date()
        }
      });
    } else if (invStatus === "PARTIAL") {
      await prisma.payment.create({
        data: {
          code: `PAYM-2026-${String(1000 + i).padStart(6, '0')}`,
          invoiceId: finInv.id,
          amount: Number((invAmount * 0.5).toFixed(2)),
          paymentDate: new Date()
        }
      });
    }
  }

  // Payroll Batches & Payslips (6 batches x 20 payslips = 120 payslips)
  for (let b = 1; b <= 6; b++) {
    const monthStr = String(b).padStart(2, '0');
    const batch = await prisma.payrollBatch.create({
      data: {
        code: `PAYB-2026-${monthStr}`,
        name: `Payroll Cycle 2026-${monthStr} (All Divisions)`,
        status: b < 6 ? "PAID" : "APPROVED",
        totalAmount: 580000,
        createdBy: "HR / Payroll Lead"
      }
    });

    for (let p = 0; p < 20; p++) {
      const w = workers[p % workers.length];
      await prisma.payslip.create({
        data: {
          code: `PS-2026-${monthStr}-${String(1000 + p)}`,
          batchId: batch.id,
          workerId: w.id,
          regularHours: 176,
          overtimeHours: 20,
          basicSalary: Number(w.base_salary || 4500),
          overtimeSalary: 800,
          allowances: 1500,
          deductions: 200,
          netSalary: Number(w.base_salary || 4500) + 800 + 1500 - 200,
          status: batch.status === "PAID" ? "PAID" : "PENDING",
          paymentMethod: "WPS"
        }
      });
    }
  }

  // 12. SEED DOCUMENTS (100+), NOTIFICATIONS (200+) & AUDIT LOGS (500+)
  console.log("\n[12/12] Seeding Documents (100+), System Notifications (200+) & Audit Trails (500+)...");
  const docCatalog = [
    { name: "Aramco_Site_Safety_Clearance_Cert.pdf", days: 8, tag: "Aramco Compliance" },
    { name: "ISO_9001_Quality_Management_Audit.pdf", days: 18, tag: "ISO9001" },
    { name: "Heavy_Crane_Third_Party_Inspection_Pass.pdf", days: -3, tag: "Inspection" },
    { name: "Civil_Defense_Fire_Safety_License.pdf", days: 12, tag: "Civil Defense" },
    { name: "Commercial_Registration_CR_Renewal_2026.pdf", days: 24, tag: "Legal" },
    { name: "SABIC_Plant_Access_Pass_Batch_04.pdf", days: 14, tag: "SABIC Gate Pass" },
    { name: "Environmental_Zonal_Emission_Permit.pdf", days: 28, tag: "Environmental" },
    { name: "Scaffolding_Structural_Integrity_Cert.pdf", days: -6, tag: "Safety" },
  ];

  const DOC_TOTAL = 105;
  for (let i = 0; i < DOC_TOTAL; i++) {
    let docExpiry: Date | null = null;
    let docName = `Technical_Compliance_Document_${i + 1}.pdf`;
    let docTag = "General Compliance";

    if (i < docCatalog.length) {
      const item = docCatalog[i];
      docName = item.name;
      docTag = item.tag;
      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + item.days);
      docExpiry = targetDate;
    }

    await prisma.document.create({
      data: {
        code: `DOC-2026-${String(1000 + i).padStart(6, '0')}`,
        name: docName,
        fileType: "application/pdf",
        fileSize: randInt(150000, 4500000),
        url: `https://storage.gcm.sa/docs/2026/DOC-${1000 + i}.pdf`,
        entityType: "Contract",
        entityId: contracts[i % contracts.length].id,
        expiry: docExpiry,
        uploadMetadata: JSON.stringify({ uploadedBy: "Document Controller", tags: ["ZATCA", "Compliance", docTag] })
      }
    });
  }

  const NOTIF_TOTAL = 210;
  for (let i = 0; i < NOTIF_TOTAL; i++) {
    const user = users[i % users.length];
    const contractCode = `CON-2026-${String(1000 + (i % contracts.length)).padStart(6, '0')}`;
    await prisma.notification.create({
      data: {
        code: `NOTIF-2026-${String(1000 + i).padStart(6, '0')}`,
        userId: user.id,
        role: user.role,
        title: `Operational Notice: Update on Contract ${contractCode}`,
        message: `Milestone billing cleared. ZATCA e-Invoicing integration seam active for transaction #${i + 1}.`,
        isRead: i % 2 === 0
      }
    });
  }

  const AUDIT_TOTAL = 520;
  const auditEntities = ["FinanceInvoice", "Proposal", "Contract", "PurchaseOrder", "WorkerAssignment", "Document", "Milestone", "Material", "Equipment"];
  const auditActions = ["RECORD_CREATED", "RECORD_UPDATED", "STATUS_CHANGED", "APPROVAL_GRANTED", "INSPECTION_LOGGED"];

  for (let i = 0; i < AUDIT_TOTAL; i++) {
    const entity = auditEntities[i % auditEntities.length];
    const action = auditActions[i % auditActions.length];
    const auditCode = `AUD-2026-${String(1000 + i).padStart(6, '0')}`;
    await prisma.auditLog.upsert({
      where: { code: auditCode },
      update: {},
      create: {
        code: auditCode,
        action,
        entity,
        entityId: `${entity.toUpperCase().slice(0, 3)}-2026-${1000 + (i % 100)}`,
        details: `Enterprise resource transaction and operational trail #${i + 1} logged for compliance.`
      }
    });
  }

  // 13. SEEDING SOCPA / IFRS CHART OF ACCOUNTS & GENERAL LEDGER JOURNAL ENTRIES
  console.log("\n[13/13] Seeding SOCPA / IFRS Chart of Accounts & Initial General Ledger Journal Entries...");
  const accountsData = [
    { code: "1010", name: "Cash and Bank Balances", nameAr: "النقد وما في حكمه لدى البنوك", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 1450000 },
    { code: "1050", name: "VAT Input Tax Receivable (ZATCA)", nameAr: "ضريبة القيمة المضافة المدخلات المستردة", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 120000 },
    { code: "1120", name: "Post-Dated Cheques (PDC) Receivable", nameAr: "شيكات مؤجلة تحت التحصيل", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 85000 },
    { code: "1150", name: "Cash on Delivery (COD) Clearing Receivable", nameAr: "ذمم التحصيل عند الاستلام (COD)", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 4500 },
    { code: "1200", name: "Accounts Receivable (Trade Debtors)", nameAr: "العملاء والذمم المدينة التجارية", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 2850000 },
    { code: "1250", name: "Employee Loans & Salary Advances Receivable", nameAr: "سلف وقروض الموظفين", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 15000 },
    { code: "1260", name: "Contract Retention Receivable", nameAr: "محتجزات ضمان عقود لدى العملاء", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 150000 },
    { code: "1300", name: "Materials & Spare Parts Inventory", nameAr: "مخزون المواد وقطع الغيار", type: "ASSET", category: "CURRENT_ASSETS", currency: "SAR", balance: 920000 },
    { code: "1500", name: "Heavy Fleet, Machinery & Plant Equipment", nameAr: "أسطول المعدات والآليات الثقيلة", type: "ASSET", category: "NON_CURRENT", currency: "SAR", balance: 6500000 },
    { code: "2010", name: "Accounts Payable (Trade Vendors)", nameAr: "الموردون والذمم الدائنة التجارية", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 1120000 },
    { code: "2020", name: "GRN Accrual & Unbilled Payables", nameAr: "مستحقات استلام المواد وفواتير الموردين غير المصدرة", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 640000 },
    { code: "2050", name: "VAT Output Tax Payable (ZATCA)", nameAr: "ضريبة القيمة المضافة المستحقة لهيئة الزكاة", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 371739 },
    { code: "2060", name: "Accrued Salaries Payable (WPS)", nameAr: "رواتب وأجور مستحقة الدفع", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 0 },
    { code: "2070", name: "GOSI Social Insurance Contributions Payable", nameAr: "مستحقات المؤسسة العامة للتأمينات الاجتماعية", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 42500 },
    { code: "2080", name: "End of Service Benefits (EOSB) Provision", nameAr: "مخصص مكافأة نهاية الخدمة", type: "LIABILITY", category: "NON_CURRENT_LIABILITIES", currency: "SAR", balance: 185000 },
    { code: "2120", name: "Post-Dated Cheques (PDC) Payable", nameAr: "شيكات مؤجلة الدفع للموردين", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 0 },
    { code: "2150", name: "Customer Advances & Unearned Revenue", nameAr: "دفعات مقدمة من العملاء وإيرادات غير مكتسبة", type: "LIABILITY", category: "CURRENT_LIABILITIES", currency: "SAR", balance: 200000 },
    { code: "3010", name: "Share Capital", nameAr: "رأس المال المدفوع", type: "EQUITY", category: "EQUITY", currency: "SAR", balance: 5000000 },
    { code: "3020", name: "Retained Earnings", nameAr: "الأرباح المبقاة والاحتياطيات", type: "EQUITY", category: "EQUITY", currency: "SAR", balance: 4588261 },
    { code: "4010", name: "Contract Contracting & Manpower Supply Revenue", nameAr: "إيرادات عقود المقاولات وتوريد القوى العاملة", type: "REVENUE", category: "REVENUE", currency: "SAR", balance: 2478261 },
    { code: "4090", name: "Foreign Exchange Gain", nameAr: "أرباح فروق العملات الأجنبية", type: "REVENUE", category: "OTHER_INCOME", currency: "SAR", balance: 0 },
    { code: "5010", name: "Direct Operating & Mobilization Costs (COGS)", nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)", type: "EXPENSE", category: "COGS", currency: "SAR", balance: 1350000 },
    { code: "6010", name: "General & Administrative Expenses (OPEX)", nameAr: "المصروفات العمومية والإدارية (OPEX)", type: "EXPENSE", category: "OPEX", currency: "SAR", balance: 380000 },
    { code: "6050", name: "Bank, Courier & Treasury Charges", nameAr: "رسوم ومصاريف البنوك والشحن والخزينة", type: "EXPENSE", category: "OPEX", currency: "SAR", balance: 12000 },
    { code: "6090", name: "Foreign Exchange Loss", nameAr: "خسائر فروق العملات الأجنبية", type: "EXPENSE", category: "OPEX", currency: "SAR", balance: 0 },
  ];

  const createdAccountsMap = new Map<string, string>();
  for (const acc of accountsData) {
    const record = await prisma.account.create({
      data: acc
    });
    createdAccountsMap.set(acc.code, record.id);
  }

  // Create initial balanced Journal Entries for issued invoices
  const sampleInvoices = await prisma.financeInvoice.findMany({
    where: { isIssued: true },
    take: 10,
    orderBy: { createdAt: "asc" }
  });

  let jvCount = 1;
  for (const inv of sampleInvoices) {
    const totalAmount = inv.amount;
    const baseAmount = Number((totalAmount / 1.15).toFixed(2));
    const vatAmount = Number((totalAmount - baseAmount).toFixed(2));
    const jvCode = `JV-2026-${String(jvCount).padStart(6, '0')}`;
    jvCount++;

    await prisma.journalEntry.create({
      data: {
        code: jvCode,
        entryDate: inv.createdAt,
        description: `Automated revenue recognition & VAT accrual for Invoice ${inv.code}`,
        referenceType: "INVOICE",
        referenceId: inv.id,
        status: "POSTED",
        totalDebit: totalAmount,
        totalCredit: totalAmount,
        lines: {
          create: [
            {
              accountId: createdAccountsMap.get("1200")!,
              debit: totalAmount,
              credit: 0,
              description: `Debit Accounts Receivable (Trade Debtors) for ${inv.code}`
            },
            {
              accountId: createdAccountsMap.get("4010")!,
              debit: 0,
              credit: baseAmount,
              description: `Credit Contracting Revenue (Net Ex-VAT) for ${inv.code}`
            },
            {
              accountId: createdAccountsMap.get("2050")!,
              debit: 0,
              credit: vatAmount,
              description: `Credit 15% VAT Output Tax Payable to ZATCA for ${inv.code}`
            }
          ]
        }
      }
    });
  }

  // Create initial balanced Journal Entries for payments
  const samplePayments = await prisma.payment.findMany({
    take: 5,
    include: { invoice: true }
  });

  for (const p of samplePayments) {
    const jvCode = `JV-2026-${String(jvCount).padStart(6, '0')}`;
    jvCount++;

    await prisma.journalEntry.create({
      data: {
        code: jvCode,
        entryDate: p.paymentDate,
        description: `Bank collection and receivable settlement for Payment ${p.code} (Invoice: ${p.invoice?.code || 'N/A'})`,
        referenceType: "PAYMENT",
        referenceId: p.id,
        status: "POSTED",
        totalDebit: p.amount,
        totalCredit: p.amount,
        lines: {
          create: [
            {
              accountId: createdAccountsMap.get("1010")!,
              debit: p.amount,
              credit: 0,
              description: `Debit Cash and Bank Balances (SAR) for ${p.code}`
            },
            {
              accountId: createdAccountsMap.get("1200")!,
              debit: 0,
              credit: p.amount,
              description: `Credit Accounts Receivable (AR Settlement) for ${p.code}`
            }
          ]
        }
      }
    });
  }

  // [14/14] Seed Wave 2: Warehouses, Multi-Warehouse Stock, Price Lists, Sales Orders & Delivery Notes
  console.log("\n[14/14] Seeding Wave 2 Multi-Warehouse Inventory, Price Lists, Sales Orders & Delivery Notes...");
  const whMain = await prisma.warehouse.create({
    data: {
      code: "WH-MAIN",
      name: "Main Yanbu Central Warehouse",
      location: "Yanbu Industrial City, KSA",
      managerName: "Yousef Al-Mutairi",
      isDefault: true,
      isActive: true,
    },
  });
  const whJubail = await prisma.warehouse.create({
    data: {
      code: "WH-JUBAIL",
      name: "Jubail Eastern Province Depot",
      location: "Jubail Industrial City, KSA",
      managerName: "Hassan Al-Zahrani",
      isDefault: false,
      isActive: true,
    },
  });

  const seededMaterials = await prisma.material.findMany({ take: 25, orderBy: { code: "asc" } });
  for (let idx = 0; idx < seededMaterials.length; idx++) {
    const mat = seededMaterials[idx];
    const sellPrice = Number((mat.unitCost * 1.3).toFixed(2));
    await prisma.material.update({
      where: { id: mat.id },
      data: {
        sellingPrice: sellPrice,
        category: idx % 3 === 0 ? "Structural Steel" : idx % 3 === 1 ? "Electrical & MEP" : "Industrial Consumables",
        itemType: "PRODUCT",
        taxCategoryCode: "S",
        vatRate: 0.15,
      },
    });
    const mainQty = Math.max(10, Math.round(mat.quantity * 0.7));
    const jubailQty = Math.max(5, Math.round(mat.quantity * 0.3));
    await prisma.warehouseStock.createMany({
      data: [
        { warehouseId: whMain.id, materialId: mat.id, quantity: mainQty, reservedQuantity: 0, avgUnitCost: mat.unitCost },
        { warehouseId: whJubail.id, materialId: mat.id, quantity: jubailQty, reservedQuantity: 0, avgUnitCost: mat.unitCost },
      ],
    });
  }

  const stdPriceList = await prisma.priceList.create({
    data: {
      code: "PL-STD-2026",
      name: "Standard KSA Commercial Price List (2026)",
      currency: "SAR",
      isDefault: true,
      isActive: true,
      items: {
        create: seededMaterials.slice(0, 10).map((m) => ({
          materialId: m.id,
          unitPrice: Number((m.unitCost * 1.3).toFixed(2)),
          discountPct: 0,
        })),
      },
    },
  });
  await prisma.priceList.create({
    data: {
      code: "PL-VIP-2026",
      name: "Strategic Tier (Aramco / SABIC / RCY) Price List",
      currency: "SAR",
      isDefault: false,
      isActive: true,
      items: {
        create: seededMaterials.slice(0, 10).map((m) => ({
          materialId: m.id,
          unitPrice: Number((m.unitCost * 1.2).toFixed(2)),
          discountPct: 5,
        })),
      },
    },
  });

  const seededClients = await prisma.client.findMany({ take: 6, orderBy: { createdAt: "asc" } });
  if (seededClients.length > 0 && seededMaterials.length >= 3) {
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      const cli = seededClients[sIdx % seededClients.length];
      const mat = seededMaterials[sIdx];
      const qty = 10 + sIdx * 5;
      const unitPrice = Number((mat.unitCost * 1.3).toFixed(2));
      const lineTotal = Number((qty * unitPrice).toFixed(2));
      const vatAmount = Number((lineTotal * 0.15).toFixed(2));
      const grossTotal = Number((lineTotal + vatAmount).toFixed(2));
      const status = sIdx === 0 ? "CONFIRMED" : sIdx === 1 ? "PARTIALLY_DELIVERED" : sIdx === 2 ? "DELIVERED" : "INVOICED";

      const so = await prisma.salesOrder.create({
        data: {
          code: `SO-2026-${String(sIdx + 1).padStart(4, "0")}`,
          clientId: cli.id,
          priceListId: stdPriceList.id,
          warehouseId: whMain.id,
          salespersonName: sIdx % 2 === 0 ? "Omar Farooq" : "Faisal Al-Otaibi",
          commissionRate: 2.5,
          commissionAmount: Number((lineTotal * 0.025).toFixed(2)),
          status,
          subtotal: lineTotal,
          discountTotal: 0,
          vatTotal: vatAmount,
          grossTotal,
          invoicedAmount: status === "INVOICED" ? grossTotal : 0,
          notes: `Seeded Enterprise Sales Order #${sIdx + 1}`,
          items: {
            create: [
              {
                materialId: mat.id,
                description: mat.name,
                quantity: qty,
                deliveredQuantity: status === "DELIVERED" || status === "INVOICED" ? qty : status === "PARTIALLY_DELIVERED" ? Math.floor(qty / 2) : 0,
                invoicedQuantity: status === "INVOICED" ? qty : 0,
                unitPrice,
                discountPct: 0,
                discountAmount: 0,
                taxCategoryCode: "S",
                vatRate: 0.15,
                lineTotal,
                vatAmount,
                grossAmount: grossTotal,
              },
            ],
          },
        },
        include: { items: true },
      });

      if (status !== "CONFIRMED") {
        const delQty = status === "PARTIALLY_DELIVERED" ? Math.floor(qty / 2) : qty;
        const cogs = Number((delQty * mat.unitCost).toFixed(2));
        await prisma.deliveryNote.create({
          data: {
            code: `DN-2026-${String(sIdx + 1).padStart(4, "0")}`,
            salesOrderId: so.id,
            clientId: cli.id,
            warehouseId: whMain.id,
            status: status === "INVOICED" ? "INVOICED" : "DELIVERED",
            driverName: "Salman Al-Harbi",
            vehiclePlate: `KSA-${4100 + sIdx}`,
            totalCogs: cogs,
            items: {
              create: [
                {
                  salesOrderItemId: so.items[0].id,
                  materialId: mat.id,
                  description: mat.name,
                  quantity: delQty,
                  unitCost: mat.unitCost,
                  totalCost: cogs,
                },
              ],
            },
          },
        });
      }
    }
  }

  // [15/15] Seed Wave 3: Point of Sale (POS) Cashier Shift & Retail B2C Sales
  console.log("\n[15/15] Seeding Wave 3 POS Cashier Session & Retail B2C Sales...");
  if (seededMaterials.length >= 2) {
    const walkIn = await prisma.client.create({
      data: {
        code: "CLI-WALKIN-B2C",
        name: "Walk-In Retail Customer (B2C)",
        type: "Individual",
        city: "Yanbu",
        country: "SA",
        status: "ACTIVE",
      },
    });
    const posShift = await prisma.posSession.create({
      data: {
        code: "POS-SHFT-2026-0001",
        warehouseId: whMain.id,
        cashierName: "System Administrator",
        openingCash: 1000,
        expectedCash: 1345,
        totalCashSales: 345,
        totalCardSales: 460,
        totalTransferSales: 0,
        totalRefunds: 0,
        status: "OPEN",
        notes: "Active Main Counter POS Shift",
      },
    });
    const matA = seededMaterials[0];
    const unitA = Number((matA.unitCost * 1.3).toFixed(2));
    const netA = Number((unitA * 2).toFixed(2));
    const vatA = Number((netA * 0.15).toFixed(2));
    const grossA = Number((netA + vatA).toFixed(2));

    await prisma.posSale.create({
      data: {
        code: "POS-SALE-2026-0001",
        sessionId: posShift.id,
        warehouseId: whMain.id,
        clientId: walkIn.id,
        customerName: "Walk-In Retail Customer",
        cashierName: "System Administrator",
        subtotal: netA,
        discountTotal: 0,
        vatTotal: vatA,
        grossTotal: grossA,
        totalPaid: grossA,
        changeDue: 0,
        totalCogs: Number((matA.unitCost * 2).toFixed(2)),
        status: "COMPLETED",
        zatcaReportingState: "REPORTED",
        zatcaReportedAt: new Date(),
        items: {
          create: [
            {
              materialId: matA.id,
              description: matA.name,
              quantity: 2,
              unitPrice: unitA,
              unitCost: matA.unitCost,
              discountPct: 0,
              discountAmount: 0,
              taxCategoryCode: "S",
              vatRate: 0.15,
              lineTotal: netA,
              vatAmount: vatA,
              grossAmount: grossA,
            },
          ],
        },
        payments: {
          create: [
            { paymentMethod: "CASH", amount: Number((grossA / 2).toFixed(2)) },
            { paymentMethod: "MADA", amount: Number((grossA - Number((grossA / 2).toFixed(2))).toFixed(2)), reference: "MADA-88412" },
          ],
        },
      },
    });
  }

  // 16. WAVE 4: SAUDI PAYROLL STATUTORY PROFILES, CONTRACTS, LEAVES, LOANS & PORTAL LINKS
  console.log("\n[16/16] Seeding Wave 4 HR Contracts, Leave Requests, Worker Loans, Adjustments & Employee Portal Links...");
  if (workers.length >= 4) {
    const adminUser = users.find((u) => u.email === "admin@gcm.com");
    const hrUser = users.find((u) => u.email === "hr@gcm.com");
    const fourYearsAgo = new Date();
    fourYearsAgo.setFullYear(fourYearsAgo.getFullYear() - 4);
    const sixYearsAgo = new Date();
    sixYearsAgo.setFullYear(sixYearsAgo.getFullYear() - 6);

    await prisma.worker.update({
      where: { id: workers[0].id },
      data: {
        isSaudiNational: true,
        nationality: "Saudi Arabia",
        employmentType: "EMPLOYEE",
        allowanceEligible: true,
        hireDate: fourYearsAgo,
        annualLeaveBalance: 24,
        ...(adminUser ? { userId: adminUser.id } : {}),
      },
    });

    await prisma.worker.update({
      where: { id: workers[1].id },
      data: {
        isSaudiNational: true,
        nationality: "Saudi Arabia",
        employmentType: "EMPLOYEE",
        allowanceEligible: true,
        hireDate: sixYearsAgo,
        annualLeaveBalance: 30,
        ...(hrUser ? { userId: hrUser.id } : {}),
      },
    });

    await prisma.worker.update({
      where: { id: workers[2].id },
      data: {
        isSaudiNational: false,
        employmentType: "FREELANCER",
        allowanceEligible: false,
        hireDate: new Date(),
      },
    });

    for (let idx = 0; idx < 3; idx++) {
      const w = workers[idx];
      await prisma.employeeContract.create({
        data: {
          code: `EC-2026-000${idx + 1}`,
          workerId: w.id,
          contractType: idx === 2 ? "FREELANCE" : "FIXED_TERM",
          startDate: idx === 0 ? fourYearsAgo : idx === 1 ? sixYearsAgo : new Date(),
          endDate: new Date(Date.now() + 365 * 86400000),
          basicSalary: Number(w.base_salary || 5000),
          housingAllowance: idx === 2 ? 0 : Number(w.housing_allowance || 1250),
          transportAllowance: idx === 2 ? 0 : Number(w.transportation_allowance || 500),
          status: "ACTIVE",
          notes: "Qiwa Registered Employment Agreement",
        },
      });
    }

    await prisma.leaveRequest.create({
      data: {
        code: "LV-2026-0001",
        workerId: workers[0].id,
        leaveType: "ANNUAL",
        startDate: new Date(Date.now() + 14 * 86400000),
        endDate: new Date(Date.now() + 18 * 86400000),
        days: 5,
        paidSalary: 1250,
        reason: "Annual Family Vacation",
        status: "PENDING",
      },
    });

    await prisma.leaveRequest.create({
      data: {
        code: "LV-2026-0002",
        workerId: workers[1].id,
        leaveType: "SICK",
        startDate: new Date(Date.now() - 10 * 86400000),
        endDate: new Date(Date.now() - 9 * 86400000),
        days: 2,
        paidSalary: 500,
        reason: "Medical Rest (Hospital Report Attached)",
        status: "APPROVED",
        reviewedBy: "Noura Al-Shehri",
        reviewedAt: new Date(Date.now() - 8 * 86400000),
      },
    });

    await prisma.workerLoan.create({
      data: {
        code: "LN-2026-0001",
        workerId: workers[0].id,
        loanType: "LOAN",
        principalAmount: 6000,
        monthlyInstallment: 1000,
        recoveredAmount: 2000,
        remainingBalance: 4000,
        status: "ACTIVE",
        reason: "Housing Rent Advance",
      },
    });

    await prisma.workerLoan.create({
      data: {
        code: "LN-2026-0002",
        workerId: workers[3].id,
        loanType: "ADVANCE",
        principalAmount: 1500,
        monthlyInstallment: 500,
        recoveredAmount: 0,
        remainingBalance: 1500,
        status: "ACTIVE",
        reason: "Emergency Family Remittance",
      },
    });

    await prisma.payrollAdjustment.create({
      data: {
        code: "PADJ-2026-0001",
        workerId: workers[3].id,
        adjustmentType: "BONUS",
        amount: 500,
        reason: "Zero-Incident Aramco Safety Recognition Bonus",
        status: "PENDING",
      },
    });
  }

  // 17. WAVE 5: TREASURY BANKS, PDC, COD, MULTI-CURRENCY, FISCAL YEAR FY-2026, BUDGETS, TAX CODES & RETENTION
  console.log("\n[17/17] Seeding Wave 5 Treasury Banks, PDCs, COD, Currencies, FY-2026 Periods, Budgets, Tax Codes & Contract Retention...");
  const cashGlId = createdAccountsMap.get("1010") || null;
  const revGlId = createdAccountsMap.get("4010") || null;
  const cogsGlId = createdAccountsMap.get("5010") || null;
  const opexGlId = createdAccountsMap.get("6010") || null;

  const bankMain = await prisma.bankAccount.create({
    data: {
      code: "BNK-2026-0001",
      bankName: "Al Rajhi Bank",
      accountName: "GCM Main Operating Account (SAR)",
      accountNumber: "218608010445521",
      iban: "SA4480000218608010445521",
      currency: "SAR",
      glAccountId: cashGlId,
      openingBalance: 950000,
      currentBalance: 950000,
    },
  });
  await prisma.bankAccount.create({
    data: {
      code: "BNK-2026-0002",
      bankName: "Riyad Bank",
      accountName: "GCM WPS Payroll & Treasury Account",
      accountNumber: "105092837465100",
      iban: "SA4420000105092837465100",
      currency: "SAR",
      glAccountId: cashGlId,
      openingBalance: 500000,
      currentBalance: 500000,
    },
  });

  const sampleClients = await prisma.client.findMany({ take: 2, orderBy: { createdAt: "asc" } });
  await prisma.postDatedCheque.create({
    data: {
      code: "PDC-2026-0001",
      direction: "RECEIVABLE",
      chequeNumber: "CHQ-889412",
      bankName: "Saudi National Bank (SNB)",
      bankAccountId: bankMain.id,
      partyName: sampleClients[0]?.name || "Saudi Aramco Contractor",
      amount: 85000,
      issueDate: new Date(),
      maturityDate: new Date(Date.now() + 30 * 86400000),
      status: "RECEIVED",
      notes: "Milestone 2 Security Post-Dated Cheque",
    },
  });

  await prisma.codShipment.create({
    data: {
      code: "COD-2026-0001",
      customerName: sampleClients[1]?.name || "Yanbu Industrial Trading",
      courierName: "SMSA Express",
      trackingNumber: "SMSA-774829104",
      codAmount: 4500,
      status: "PENDING_COLLECTION",
      bankAccountId: bankMain.id,
      notes: "Spare parts cash-on-delivery dispatch",
    },
  });

  const fxSeed = [
    { currencyCode: "SAR", currencyName: "Saudi Riyal (Base)", rateToSar: 1.0, source: "Base Functional Currency" },
    { currencyCode: "USD", currencyName: "US Dollar", rateToSar: 3.75, source: "SAMA Official Peg" },
    { currencyCode: "EUR", currencyName: "Euro", rateToSar: 4.08, source: "SAMA Daily Rate" },
    { currencyCode: "AED", currencyName: "UAE Dirham", rateToSar: 1.021, source: "GCC Peg" },
    { currencyCode: "GBP", currencyName: "British Pound", rateToSar: 4.76, source: "SAMA Daily Rate" },
  ];
  for (const fx of fxSeed) {
    await prisma.currencyRate.create({ data: fx });
  }

  const fy2026 = await prisma.fiscalYear.create({
    data: {
      code: "FY-2026",
      name: "Fiscal Year 2026",
      startDate: new Date(Date.UTC(2026, 0, 1, 0, 0, 0)),
      endDate: new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999)),
      status: "OPEN",
      periods: {
        create: Array.from({ length: 12 }, (_, idx) => ({
          periodNumber: idx + 1,
          name: `2026-${String(idx + 1).padStart(2, "0")}`,
          startDate: new Date(Date.UTC(2026, idx, 1, 0, 0, 0)),
          endDate: new Date(Date.UTC(2026, idx + 1, 0, 23, 59, 59, 999)),
          isLocked: false,
        })),
      },
    },
  });

  if (revGlId) {
    await prisma.glBudget.create({ data: { fiscalYearId: fy2026.id, accountId: revGlId, annualAmount: 8500000, notes: "FY-2026 Contracting Revenue Target" } });
  }
  if (cogsGlId) {
    await prisma.glBudget.create({ data: { fiscalYearId: fy2026.id, accountId: cogsGlId, annualAmount: 4800000, notes: "FY-2026 Direct Mobilization & Labor Budget" } });
  }
  if (opexGlId) {
    await prisma.glBudget.create({ data: { fiscalYearId: fy2026.id, accountId: opexGlId, annualAmount: 1200000, notes: "FY-2026 G&A Operating Budget" } });
  }

  const taxSeed = [
    { code: "VAT-15", name: "Standard Rated VAT (15%)", taxType: "VAT", rate: 0.15, zatcaCategory: "S", glAccountCode: "2050" },
    { code: "VAT-0", name: "Zero Rated Export / Supply (0%)", taxType: "VAT", rate: 0.0, zatcaCategory: "Z", glAccountCode: "2050" },
    { code: "VAT-EX", name: "Exempt Financial / Residential (0%)", taxType: "VAT", rate: 0.0, zatcaCategory: "E", glAccountCode: "2050" },
    { code: "VAT-OOS", name: "Out of Scope of Saudi VAT", taxType: "VAT", rate: 0.0, zatcaCategory: "O", glAccountCode: "2050" },
    { code: "WHT-5", name: "Withholding Tax 5% (Technical / Rent / Dividends)", taxType: "WHT", rate: 0.05, glAccountCode: "2050" },
    { code: "WHT-15", name: "Withholding Tax 15% (Royalties / HQ Services)", taxType: "WHT", rate: 0.15, glAccountCode: "2050" },
    { code: "ZAKAT-2.5", name: "Saudi Zakat Statutory Rate (2.5%)", taxType: "ZAKAT", rate: 0.025, glAccountCode: "2050" },
  ];
  for (const tc of taxSeed) {
    await prisma.taxCode.create({ data: tc });
  }

  if (contracts.length > 0) {
    await prisma.contractBillingLedger.create({
      data: {
        code: "IPC-2026-0001",
        contractId: contracts[0].id,
        clientId: contracts[0].clientId,
        entryType: "IPC_PROGRESS",
        amount: 1500000,
        vatAmount: 225000,
        retentionPct: 10,
        retentionHeld: 150000,
        progressPct: 30,
        status: "POSTED",
        notes: "IPC #1 Progress Claim with 10% Performance Retention Holdback",
      },
    });
  }

  // Distinct company-employee fixture: preserve every existing manpower classification.
  // Link the canonical Viewer only when it does not already own a personnel record.
  const portalViewer = users.find(user => user.email === "viewer@gcm.com");
  const viewerAlreadyLinked = portalViewer ? await prisma.worker.findUnique({ where: { userId: portalViewer.id } }) : null;
  const employeeHireDate = new Date(); employeeHireDate.setUTCFullYear(employeeHireDate.getUTCFullYear() - 1);
  employeeHireDate.setUTCHours(0, 0, 0, 0);
  if(process.env.NODE_ENV!=="production") await seedPayrollPolicyFixtures(prisma);
  const companyEmployee = await prisma.worker.create({ data: {
    ...gosiFixture("LEGACY"), code: "EMP-DEMO-0001", first_name: "Demo", last_name: "Company Engineer", full_name: "Demo Company Engineer",
    personnelDomain: "COMPANY_EMPLOYEE", employmentType: "EMPLOYEE", status: "ACTIVE", trade: "Civil Engineer",
    isSaudiNational: true, nationality: "Saudi Arabia", hireDate: employeeHireDate, annualLeaveBalance: 21,
    base_salary: 6500, housing_allowance: 1500, transportation_allowance: 600, other_allowances: 0,
    payroll_eligibility: true, billing_eligibility: false,
    ...(portalViewer && !viewerAlreadyLinked ? { userId: portalViewer.id } : {}),
    notes: "Synthetic company employee for HR monthly salary preview, self-service and project-time testing. Not an hourly manpower worker.",
  } });
  await prisma.employeeContract.create({ data: {
    code: "EC-DEMO-COMPANY-0001", workerId: companyEmployee.id, contractType: "INDEFINITE", startDate: employeeHireDate,
    basicSalary: 6500, housingAllowance: 1500, transportAllowance: 600, status: "ACTIVE",
    notes: "Synthetic company contract matching profile compensation. HR must review any monthly salary run before compilation.",
  } });
  if (projects[0]) await prisma.workerAssignment.create({ data: {
    code: "WA-DEMO-COMPANY-0001", worker_id: companyEmployee.id, projectId: projects[0].id, project_id: projects[0].id,
    start_date: employeeHireDate, status: "ACTIVE", notes: "Synthetic company engineer project assignment; project time remains separate from monthly payroll.",
  } });

  console.log("\n================================================================");
  await seedRoleWorkflows(prisma, companyEmployee, users);
  await prisma.$transaction(tx=>seedEnterpriseWaves(tx,companyEmployee,users),{timeout:30000});
  const controlProject=await prisma.project.findFirst();
  const controlOwner=await prisma.user.findFirst({where:{role:'Project Manager'}});
  if(controlProject&&controlOwner)await prisma.projectControlRecord.create({data:{projectId:controlProject.id,kind:'RISK',title:'Demo site readiness review',description:'Synthetic fixture: review site readiness before mobilization.',createdById:controlOwner.id,ownerId:controlOwner.id}});
  // Planning examples have no delivered quantities, postings or fabricated approvals.
  if (controlOwner) {
    for (const [index, title] of ["Substation cable upgrade","Cooling water pump renewal","Warehouse extension"].entries()) {
      const source=projects[index];
      await prisma.project.create({data:{
        code:"PRJ-PLAN-00"+(index+1), title, clientId:source.clientId, site:source.site,
        projectManager:controlOwner.name, projectManagerId:controlOwner.id, status:"PLANNED",
        priority:index===0?"HIGH":"NORMAL", billingModel:"LUMP_SUM_IPC",
        description:"Demo planning package awaiting scope, schedule and independent baseline review."
      }});
    }
    for (const p of projects.filter(p=>p.status==="ON_HOLD" || p.status==="CLOSING")) {
      const paused=p.status==="ON_HOLD";
      await prisma.projectControlRecord.create({data:{projectId:p.id,kind:paused?"QUALITY_ISSUE":"RISK",
        title:paused?"Confirm site access before remobilization":"Check handover evidence and outstanding inspections",
        ownerId:controlOwner.id, createdById:controlOwner.id, targetDate:p.targetEndDate,
        description:"Synthetic project follow-up. Review site evidence before closing this item."}});
    }
  }
  console.log("📊 MODEL RECORD SUMMARY COUNTS (ALL PRISMA MODELS)");
  console.log("================================================================");
  const models = Prisma.dmmf.datamodel.models.map(m => m.name);
  for (const model of models) {
    const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
    try {
      if ((prisma as any)[delegateName]?.count) {
        const count = await (prisma as any)[delegateName].count();
        console.log(`  • ${model.padEnd(35, ' ')} : ${count} records`);
      }
    } catch (e: any) {
      console.log(`  • ${model.padEnd(35, ' ')} : ERROR - ${e.message}`);
    }
  }

  console.log("\n================================================================");
  // Explicit grants for disposable/demo fixtures only; production migrations infer no membership.
  for (const user of await prisma.user.findMany({ where: { role: { in: ['Project Manager', 'Supervisor'] } } })) {
    for (const project of await prisma.project.findMany({ select: { id: true } })) await prisma.projectMembership.upsert({ where: { userId_projectId: { userId: user.id, projectId: project.id } }, create: { userId: user.id, projectId: project.id, assignedBy: 'DEMO_FIXTURE' }, update: {} });
  }
  console.log("🔐 VERIFIED SYSTEM USER LOGINS & ROLES (PASSWORD: Password123!)");
  console.log("================================================================");
  const allUsers = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
  allUsers.forEach((u, idx) => {
    console.log(`  ${String(idx + 1).padStart(2, ' ')}. Role: ${u.role.padEnd(25, ' ')} | Email: ${u.email.padEnd(25, ' ')} | Name: ${u.name}`);
  });

  console.log("\n================================================================");
  console.log("✅ DEMO FIXTURES SEEDED; REVIEW MODEL COUNTS AND RUN WORKFLOW VERIFICATION.");
  console.log("================================================================");
}

main()
  .catch((e) => {
    console.error("❌ Fatal Seeding Error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
