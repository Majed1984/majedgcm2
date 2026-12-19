import "../server/init-env";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "../server/utils";
import apiRouter from "../server/routes/api/index";
import projectsRouter from "../server/routes/projects";
import { ThreeWayMatchingService } from "../server/modules/procurement/three-way-matching.service";
import { materialBudget } from "../server/services/material-budget";
import { SiteRequisitionService } from "../server/modules/procurement/site-requisition.service";
import {
  ZatcaQrTlvService,
  decodeZatcaPhase2Tlv,
} from "../server/modules/zatca/zatca-qr-tlv.service";
import { ZatcaUblBuilderService } from "../server/modules/zatca/zatca-ubl-builder.service";
import { AccountingAutomationService } from "../server/services/accounting-automation.service";

let server: http.Server;
let baseUrl: string;
let authToken: string;
let reviewerToken: string;

let testProjectId: string;
let testStageId: string;
let testClientId: string;

const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const app = express();
  app.use(express.json());

  app.use("/api", (req, res, next) => {
    authenticateToken(req, res, next);
  });
  app.use("/api", apiRouter);
  app.use("/api/projects", projectsRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address() as any;
      baseUrl = `http://127.0.0.1:${address.port}/api`;
      resolve();
    });
  });

  await AccountingAutomationService.ensureChartOfAccounts();

  const adminUser = await prisma.user.upsert({
    where: { email: "admin@gcm.sa" },
    update: { role: "Admin", isActive: true },
    create: {
      email: "admin@gcm.sa",
      name: "Admin User",
      role: "Admin",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  authToken = jwt.sign(
    { id: adminUser.id, username: "admin", role: "Admin", email: adminUser.email },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );
  const reviewer = await prisma.user.create({data:{email:'ipc-reviewer@procurement.fixture.invalid',name:'Independent claim reviewer',role:'Finance Manager',passwordHash:'fixture',isActive:true}});
  reviewerToken = jwt.sign({id:reviewer.id,email:reviewer.email,role:reviewer.role},process.env.JWT_SECRET || TEST_JWT_SECRET);

  // Setup test Client, Project, Milestone, and Stage with material budget
  const client = await prisma.client.create({
    data: {
      code: `CLI-TEST-${Date.now().toString().slice(-6)}`,
      name: "Yanbu Petrochemical Company (YPETRO)",
      type: "CLIENT",
      vatNumber: "300123456700003",
      street: "King Abdulaziz Industrial Road",
      buildingNumber: "5123",
      city: "Yanbu",
      postalZone: "46452",
      country: "SA",
    },
  });
  testClientId = client.id;

  const project = await prisma.project.create({
    data: {
      code: `PRJ-TEST-${Date.now().toString().slice(-6)}`,
      title: "Yanbu Industrial Complex Phase 2 Expansion",
      clientId: client.id,
      status: "IN_PROGRESS",
      contractValue: 5000000,
    },
  });
  testProjectId = project.id;
  // Explicit pre-existing approved advance: IPC recovery cannot invent available funds.
  await prisma.invoiceRequest.create({data:{code:'PROCUREMENT-IPC-APPROVED-ADVANCE',projectId:project.id,requestType:'ADVANCE_PAYMENT',amount:25000,status:'APPROVED',description:'Synthetic approved advance fixture'}});

  const milestone = await prisma.milestone.create({
    data: {
      code: `MLS-TEST-${Date.now().toString().slice(-6)}`,
      projectId: project.id,
      name: "Substructure & Concrete Works",
      estimatedValue: 1500000,
    },
  });

  const stage = await prisma.stage.create({
    data: {
      code: `STG-TEST-${Date.now().toString().slice(-6)}`,
      milestoneId: milestone.id,
      name: "Foundation Slab Pouring",
      estMaterials: 200000, // 200,000 SAR budgeted for materials
      actMaterials: 0,
    },
  });
  testStageId = stage.id;
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await prisma.$disconnect();
});

describe("GCM Smart ERP3 — Procurement, 3-Way Matching, IPC & ZATCA Phase 2 Flow", () => {
  // ==========================================================================
  // 1. SMR Creation, Stage Budget Validation & PO Commitment
  // ==========================================================================
  describe("Site Material Requisition & Stage Budget Validation", () => {
    it("creates an SMR with items under the authorized stage budget", async () => {
      const res = await fetch(`${baseUrl}/procurement/requisitions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          projectId: testProjectId,
          stageId: testStageId,
          requestedBy: "Eng. Tariq",
          items: [
            {
              description: "Sulfate Resistant Cement Type V (50kg bags)",
              quantity: 2000,
              unit: "BAG",
              estimatedCost: 25.0, // Total: 50,000 SAR
            },
            {
              description: "Deformed Steel Rebar 16mm (Ton)",
              quantity: 20,
              unit: "TON",
              estimatedCost: 3000.0, // Total: 60,000 SAR
            },
          ],
        }),
      });

      expect(res.status).toBe(201);
      const smr = await res.json();
      expect(smr.code).toMatch(/^SMR-/);
      expect(smr.items).toHaveLength(2);
      expect(smr.status).toBe("PENDING_APPROVAL");
    });

    it("rejects requisition approval if the amount exceeds the stage materials budget", async () => {
      // Create an SMR exceeding the 200k budget
      const overBudgetSmr = await SiteRequisitionService.createRequisition({
        projectId: testProjectId,
        stageId: testStageId,
        requestedBy: "Eng. Overbudget",
        items: [
          {
            description: "High Grade Structural Steel Columns",
            quantity: 100,
            unit: "TON",
            estimatedCost: 3500.0, // 350,000 SAR > 200,000 SAR budget!
          },
        ],
      });

      const res = await fetch(
        `${baseUrl}/procurement/requisitions/${overBudgetSmr.id}/approve`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
        }
      );

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe("BUDGET_EXCEEDED");
      expect(body.error).toContain("Budget Exceeded");
    });

    it("approves valid requisition and locks stage budget upon PO creation", async () => {
      // Create valid SMR for 40,000 SAR
      const smr = await SiteRequisitionService.createRequisition({
        projectId: testProjectId,
        stageId: testStageId,
        requestedBy: "Eng. Tariq",
        items: [
          {
            description: "Ready Mix Concrete C35",
            quantity: 160,
            unit: "M3",
            estimatedCost: 250.0, // 40,000 SAR
          },
        ],
      });

      // Approve SMR
      const approveRes = await fetch(
        `${baseUrl}/procurement/requisitions/${smr.id}/approve`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      expect(approveRes.status).toBe(200);
      const approved = await approveRes.json();
      expect(approved.status).toBe("APPROVED");

      // Create PO from SMR
      const poRes = await fetch(
        `${baseUrl}/procurement/requisitions/${smr.id}/create-po`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            supplierName: "Saudi Ready Mix Concrete Co.",
          }),
        }
      );

      expect(poRes.status).toBe(201);
      const po = await poRes.json();
      expect(po.code).toMatch(/^PO-/);
      expect(po.totalAmount).toBe(40000);
      expect(po.requisitionId).toBe(smr.id);

      // Verify Stage budget locked
      const updatedStage = await prisma.stage.findUnique({
        where: { id: testStageId },
      });
      expect(updatedStage?.actMaterials).toBe(0);
      expect((await materialBudget(prisma, testStageId)).materialCommitment).toBeGreaterThanOrEqual(40000);
    });
  });

  // ==========================================================================
  // 2. 3-Way Matching Engine: PO -> GRN -> Vendor Bill Verification
  // ==========================================================================
  describe("Three-Way Matching & Discrepancy Detection Engine", () => {
    let matchedPoId: string;
    let poItemId: string;

    beforeAll(async () => {
      // Create test SMR first to adhere to enterprise domain rules
      const smr = await prisma.siteMaterialRequisition.create({
        data: {
          code: `SMR-MATCH-${Date.now().toString().slice(-6)}`,
          projectId: testProjectId,
          stageId: testStageId,
          status: "PO_CREATED",
          requestedBy: "Site Engineer",
          items: {
            create: [
              {
                description: "Steel Scaffold Tubes 48.3mm x 6m",
                quantity: 100,
                unit: "PCS",
                estimatedCost: 15000,
              },
            ],
          },
        },
        include: { items: true },
      });

      // Create a test PO with 100 items at 150 SAR each
      const po = await prisma.purchaseOrder.create({
        data: {
          code: `PO-MATCH-${Date.now().toString().slice(-6)}`,
          projectId: testProjectId,
          requisitionId: smr.id,
          supplierName: "Al-Yamama Steel Industries",
          status: "APPROVED",
          totalAmount: 15000,
          items: {
            create: [
              {
                description: "Steel Scaffold Tubes 48.3mm x 6m",
                quantity: 100,
                unitPrice: 150.0,
                receivedQuantity: 0,
                requisitionItemId: smr.items[0].id,
              },
            ],
          },
        },
        include: { items: true },
      });

      matchedPoId = po.id;
      poItemId = po.items[0].id;
    });

    it("does not add receipt details to the PO rollup or accept a repeated receipt identity", () => {
      const input = {
        poItems: [{id:poItemId, quantity:10, unitPrice:10, receivedQuantity:5}],
        billItems: [{poItemId, quantityBilled:6, unitPrice:10}]
      };
      const line = {id:"receipt-line", poItemId, receivedQuantity:5};
      const evaluate = (grnItems: typeof line[]) => ThreeWayMatchingService.evaluateMatch({...input, grnItems});
      expect(evaluate([]).summary.totalReceivedQty).toBe(0);
      expect(evaluate([line]).summary.totalReceivedQty).toBe(5);
      expect(evaluate([line]).isMatched).toBe(false);
      expect(evaluate([line, line]).summary.totalReceivedQty).toBe(5);
      expect(evaluate([line, line]).discrepancies.some(d=>d.discrepancyType==="UNACCEPTED_GOODS")).toBe(true);
      expect(evaluate([line, {...line, id:"second"}]).isMatched).toBe(true);
    });

    it("detects UNACCEPTED_GOODS discrepancy when bill is submitted before GRN", async () => {
      const matchResult = ThreeWayMatchingService.evaluateMatch({
        poItems: [
          {
            id: poItemId,
            description: "Steel Scaffold Tubes",
            quantity: 100,
            unitPrice: 150.0,
            receivedQuantity: 0, // No goods received yet
          },
        ],
        billItems: [
          {
            poItemId,
            quantityBilled: 100,
            unitPrice: 150.0,
          },
        ],
      });

      expect(matchResult.isMatched).toBe(false);
      expect(matchResult.status).toBe("DISCREPANCY");
      expect(matchResult.matchingStatus).toBe("TOLERANCE_EXCEEDED");
      expect(matchResult.discrepancies).toHaveLength(1);
      expect(matchResult.discrepancies[0].discrepancyType).toBe("UNACCEPTED_GOODS");
    });

    it("records GRN goods receipt and posts automated SOCPA journal (Dr 5010 / Cr 2010)", async () => {
      // Post GRN for 100 units
      const grn = await prisma.grn.create({
        data: {
          code: `GRN-TEST-${Date.now().toString().slice(-6)}`,
          poId: matchedPoId,
          receivedBy: "Warehouse Storekeeper",
        },
      });

      // Update poItem received quantity to 100
      await prisma.poItem.update({
        where: { id: poItemId },
        data: { receivedQuantity: 100 },
      });

      // Trigger Accounting Automation for GRN
      const jv = await AccountingAutomationService.postGrnAccepted({
        grnId: grn.id,
        totalReceivedValue: 15000,
      });

      expect(jv).toBeDefined();
      expect(jv?.status).toBe("POSTED");
      expect(jv?.referenceType).toBe("GRN");
      expect(jv?.totalDebit).toBe(15000);
      expect(jv?.totalCredit).toBe(15000);

      // Verify Dr 5010 (COGS) and Cr 2010 (AP/GRNI)
      const lines = await prisma.journalEntryLine.findMany({
        where: { journalEntryId: jv?.id },
        include: { account: true },
      });

      const debitLine = lines.find((l) => l.debit > 0);
      const creditLine = lines.find((l) => l.credit > 0);

      expect(debitLine?.account.code).toBe("5010");
      expect(creditLine?.account.code).toBe("2010");
      expect(debitLine?.debit).toBe(15000);
      expect(creditLine?.credit).toBe(15000);
    });

    it("detects SOCPA 0% PRICE_MISMATCH discrepancy when supplier bills higher unit price", async () => {
      const matchResult = ThreeWayMatchingService.evaluateMatch({
        poItems: [
          {
            id: poItemId,
            description: "Steel Scaffold Tubes",
            quantity: 100,
            unitPrice: 150.0,
            receivedQuantity: 100,
          },
        ],
        billItems: [
          {
            poItemId,
            quantityBilled: 100,
            unitPrice: 155.0, // Billed SAR 155 vs Authorized SAR 150
          },
        ],
      });

      expect(matchResult.isMatched).toBe(false);
      expect(matchResult.discrepancies).toHaveLength(1);
      expect(matchResult.discrepancies[0].discrepancyType).toBe("PRICE_MISMATCH");
      expect(matchResult.discrepancies[0].actualPrice).toBe(155);
      expect(matchResult.discrepancies[0].expectedPrice).toBe(150);
    });

    it("detects QTY_EXCEEDED discrepancy when supplier bills more than received GRN", async () => {
      const matchResult = ThreeWayMatchingService.evaluateMatch({
        poItems: [
          {
            id: poItemId,
            description: "Steel Scaffold Tubes",
            quantity: 100,
            unitPrice: 150.0,
            receivedQuantity: 100,
          },
        ],
        billItems: [
          {
            poItemId,
            quantityBilled: 120, // 120 billed vs 100 received
            unitPrice: 150.0,
          },
        ],
      });

      expect(matchResult.isMatched).toBe(false);
      expect(matchResult.discrepancies).toHaveLength(1);
      expect(matchResult.discrepancies[0].discrepancyType).toBe("QTY_EXCEEDED");
      expect(matchResult.discrepancies[0].actualQty).toBe(120);
      expect(matchResult.discrepancies[0].expectedQty).toBe(100);
    });

    it("rejects unmapped bills and requires an independent, reasoned override of reconciled lines", async () => {
      const maker = {id:"maker",role:"Finance Manager"};
      const checker = {id:"checker",role:"Finance Manager"};
      const submit = (id:string) => ThreeWayMatchingService.processAndPostVendorBill({
        poId:matchedPoId,vendorBillNo:"TEST-MISMATCH",role:maker.role,user:maker,
        billItems:[{poItemId:id,quantityBilled:1,unitPrice:200}],
      });
      await expect(submit("missing-line")).rejects.toMatchObject({statusCode:400});
      const {vendorBill} = await submit(poItemId);
      const override = (user:typeof maker,reason:string) => ThreeWayMatchingService.approveOverrideVendorBill({
        billId:vendorBill.id,user,role:user.role,reason,
      });
      await expect(override(checker," ")).rejects.toMatchObject({statusCode:400});
      await expect(override(maker,"reviewed")).rejects.toMatchObject({statusCode:403});
      await prisma.vendorBill.update({where:{id:vendorBill.id},data:{subtotal:500}});
      await expect(override(checker,"reviewed")).rejects.toMatchObject({statusCode:409});
      expect((await prisma.vendorBill.findUniqueOrThrow({where:{id:vendorBill.id}})).status).toBe("DISCREPANCY");
      await prisma.vendorBill.update({where:{id:vendorBill.id},data:{status:"CANCELLED"}});
    });

    it("approves 3-Way Match via API and creates VendorBill when PO, GRN and Bill align 100%", async () => {
      const res = await fetch(`${baseUrl}/procurement/vendor-bills`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          poId: matchedPoId,
          vendorBillNo: "VINV-ALYAMAMA-2026-001",
          supplierName: "Al-Yamama Steel Industries",
          billItems: [
            {
              poItemId,
              quantityBilled: 100,
              unitPrice: 150.0,
            },
          ],
        }),
      });

      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.matchResult.isMatched).toBe(true);
      expect(data.matchResult.status).toBe("APPROVED");
      expect(data.matchResult.matchingStatus).toBe("MATCHED");
      expect(data.vendorBill.status).toBe("APPROVED");
      expect(data.vendorBill.totalAmount).toBe(17250); // 15,000 + 15% VAT (2,250) = 17,250
    });
  });

  // ==========================================================================
  // 3. Cumulative IPC Progress Billing Mathematics
  // ==========================================================================
  describe("Cumulative IPC Progress Billing Engine", () => {
    it("computes IPC #1 mathematics correctly ((Cumulative - Previous) - Retention - Advance)", async () => {
      // IPC #1: Cumulative = 200,000, Previous = 0, Retention 10%, Advance = 10,000
      // Current = 200,000 - 0 = 200,000
      // Retention = 200,000 * 10% = 20,000
      // Advance = 10,000
      // Net Payable = 200,000 - 20,000 - 10,000 = 170,000
      const res = await fetch(`${baseUrl}/projects/${testProjectId}/ipc`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          cumulativeWorkVal: 200000,
          retentionRate: 10.0,
          advanceDeducted: 10000,
          description: "IPC #1 - Substructure Foundation Pouring",
        }),
      });

      expect(res.status).toBe(201);
      const body = await res.json();

      expect(body.cumulativeWorkVal).toBe(200000);
      expect(body.previousWorkVal).toBe(0);
      expect(body.currentWorkVal).toBe(200000);
      expect(body.retentionDeducted).toBe(20000);
      expect(body.advanceDeducted).toBe(10000);
      expect(body.netPayable).toBe(170000);
      expect(body.amount).toBe(170000);
      // A successor certificate requires review of the pending predecessor.
      const selfReview = await fetch(`${baseUrl}/projects/${testProjectId}/billing/${body.id}/approve`, {method:'POST',headers:{Authorization:`Bearer ${authToken}`}});
      expect(selfReview.status).toBe(403);
      const review = await fetch(`${baseUrl}/projects/${testProjectId}/billing/${body.id}/approve`, {method:'POST',headers:{Authorization:`Bearer ${reviewerToken}`}});
      expect(review.status).toBe(200);
    });

    it("computes IPC #2 automatically chaining from IPC #1's cumulative value", async () => {
      // IPC #2: Cumulative = 500,000 SAR
      // Previous = 200,000 SAR (from IPC #1)
      // Current = 500,000 - 200,000 = 300,000 SAR
      // Retention 10% = 30,000 SAR
      // Advance = 15,000 SAR
      // Net Payable = 300,000 - 30,000 - 15,000 = 255,000 SAR
      const res = await fetch(`${baseUrl}/projects/${testProjectId}/ipc`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          cumulativeWorkVal: 500000,
          retentionRate: 10.0,
          advanceDeducted: 15000,
          description: "IPC #2 - Superstructure Core Columns Complete",
        }),
      });

      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.cumulativeWorkVal).toBe(500000);
      expect(body.previousWorkVal).toBe(200000);
      expect(body.currentWorkVal).toBe(300000);
      expect(body.retentionDeducted).toBe(30000);
      expect(body.advanceDeducted).toBe(15000);
      expect(body.netPayable).toBe(255000);
      expect(body.amount).toBe(255000);
    });
  });

  // ==========================================================================
  // 4. ZATCA Phase 2 Tag 1–9 TLV Generation & UBL 2.1 Tax Invoice XML
  // ==========================================================================
  describe("ZATCA Phase 2 E-Invoicing Engine", () => {
    it("generates a valid 9-Tag ZATCA Phase 2 TLV Base64 and QR Code", async () => {
      const qrResult = await ZatcaQrTlvService.generatePhase2Qr({
        sellerName: "Gulf Contracting & Manpower Co. (AMOAGC)",
        vatNumber: "300000000000003",
        timestamp: "2026-10-31T14:35:00Z",
        invoiceTotal: "115000.00",
        vatTotal: "15000.00",
        invoiceHash: "a4f5c6e8b9d0123456789abcdef0123456789abcdef0123456789abcdef01234",
      });

      expect(qrResult.base64Tlv).toBeTruthy();
      expect(qrResult.svg).toContain("<svg");
      expect(qrResult.dataUrl).toContain("data:image/png;base64,");

      // Decode the TLV and verify all 9 Tags exist
      const decodedTags = decodeZatcaPhase2Tlv(qrResult.base64Tlv);

      // Tag 1: Seller Name
      expect(decodedTags[1].toString("utf-8")).toBe("Gulf Contracting & Manpower Co. (AMOAGC) [SIMULATED]");
      // Tag 2: VAT Number
      expect(decodedTags[2].toString("utf-8")).toBe("300000000000003");
      // Tag 3: Timestamp
      expect(decodedTags[3].toString("utf-8")).toBe("2026-10-31T14:35:00Z");
      // Tag 4: Invoice Total
      expect(decodedTags[4].toString("utf-8")).toBe("115000.00");
      // Tag 5: VAT Total
      expect(decodedTags[5].toString("utf-8")).toBe("15000.00");
      // Tag 6: SHA-256 Hash (32 bytes)
      expect(decodedTags[6].length).toBe(32);
      // Tag 7: Digital Signature (ECDSA signature bytes)
      expect(decodedTags[7].length).toBeGreaterThan(30);
      // Tag 8: Public Key DER
      expect(decodedTags[8].length).toBeGreaterThan(30);
      // Tag 9: Certificate Signature bytes
      expect(decodedTags[9].length).toBeGreaterThan(20);
    });

    it("generates UBL 2.1 Tax Invoice XML (InvoiceTypeCode 388) embedding PIH and QR", () => {
      const ubl = ZatcaUblBuilderService.buildInvoiceXml({
        uuid: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        code: "INV-2026-0001",
        previousInvoiceHash: "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjhhZTU5ZjMzNWYwNzU0Zg==",
        qrCodeBase64: "ARlHdWxmIENvbnRyYWN0aW5nICYgTWFucG93ZXI=",
        seller: {
          name: "Gulf Contracting & Manpower Co. (AMOAGC)",
          vatNumber: "300000000000003",
        },
        buyer: {
          name: "Saudi Aramco Yanbu Refinery",
          vatNumber: "300000000000001",
        },
        baseAmount: 100000,
        vatAmount: 15000,
        totalWithVat: 115000,
      });

      expect(ubl.xml).toContain("<cbc:InvoiceTypeCode name=\"0100000\">388</cbc:InvoiceTypeCode>");
      expect(ubl.xml).toContain("<cbc:ID>PIH</cbc:ID>");
      expect(ubl.xml).toContain("<cbc:ID>QR</cbc:ID>");
      expect(ubl.xml).toContain("ARlHdWxmIENvbnRyYWN0aW5nICYgTWFucG93ZXI=");
      expect(ubl.invoiceHash).toBeTruthy();
    });

    it("signs invoice via API and generates balanced SOCPA GL journal (Dr 1200 / Cr 4010 / Cr 2050)", async () => {
      // Create a test invoice
      const invoice = await prisma.financeInvoice.create({
        data: {
          code: `INV-ZATCA-${Date.now().toString().slice(-6)}`,
          clientId: testClientId,
          amount: 100000, // 100k Net Ex-VAT (+ 15k VAT = 115k Gross)
          status: "DRAFT",
          isIssued: false,
        },
      });

      const res = await fetch(`${baseUrl}/finance/invoices/${invoice.id}/zatca-sign`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.clearanceStatus).toBe("CLEARED");
      expect(data.qrCode).toBeTruthy();
      expect(data.ublXml).toContain("<cbc:InvoiceTypeCode name=\"0100000\">388</cbc:InvoiceTypeCode>");

      // Verify automated balanced SOCPA GL posting
      expect(data.journalEntry).toBeDefined();
      expect(data.journalEntry.totalDebit).toBe(115000);
      expect(data.journalEntry.totalCredit).toBe(115000);

      const lines = await prisma.journalEntryLine.findMany({
        where: { journalEntryId: data.journalEntry.id },
        include: { account: true },
      });

      const arLine = lines.find((l) => l.account.code === "1200");
      const revLine = lines.find((l) => l.account.code === "4010");
      const vatLine = lines.find((l) => l.account.code === "2050");

      expect(arLine).toBeDefined();
      expect(revLine).toBeDefined();
      expect(vatLine).toBeDefined();

      expect(arLine?.debit).toBe(115000);
      expect(revLine?.credit).toBe(100000);
      expect(vatLine?.credit).toBe(15000);
    });
  });
});
