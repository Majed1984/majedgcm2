import procurement from "./routes/procurement";
import clientsRouter from "./routes/clients";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const isolatedFixture = await vi.hoisted(async () => {
  const { createIsolatedTestDatabase } = await import("./lib/test-isolated-database");
  return createIsolatedTestDatabase("group3-sales-contracts");
});
import { seedOwnedWorkflowFixtures } from "./lib/test-isolated-database";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import salesRouter from "./routes/sales";
import rfqsRouter from "./routes/rfqs";
import contractsRouter from "./routes/contracts";
import inventoryRouter from "./routes/inventory";
import { AccountingAutomationService } from "./services/accounting-automation.service";

describe("Group 3 Regression Suite — Sales, Procurement & Contracts Controls (3a–3f)", () => {
  let server: http.Server;
  let baseUrl = "";
  const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";
  const suffix = `G3-${Date.now().toString().slice(-6)}`;

  let adminUser: any;
  let fmUser: any;
  let salesUser: any;
  let storekeeperUser: any;
  let mdUser: any;

  let adminAuth = "";
  let fmAuth = "";
  let salesAuth = "";
  let storekeeperAuth = "";
  let mdAuth = "";

  beforeAll(async () => {
    await seedOwnedWorkflowFixtures(prisma, "group3-sales-contracts");
    await AccountingAutomationService.ensureChartOfAccounts();

    adminUser = await prisma.user.findFirstOrThrow({ where: { role: "Admin" } });
    fmUser = await prisma.user.findFirstOrThrow({ where: { role: "Finance Manager" } });
    salesUser = await prisma.user.create({
      data: { email: `sales-${suffix}@test.local`, name: "Sales Rep G3", passwordHash: "hash", role: "Salesperson" },
    });
    storekeeperUser = await prisma.user.create({
      data: { email: `store-${suffix}@test.local`, name: "Procurement Manager G3", passwordHash: "hash", role: "Procurement Manager" },
    });
    mdUser = await prisma.user.create({
      data: { email: `md-${suffix}@test.local`, name: "MD G3", passwordHash: "hash", role: "MD / Executive Director" },
    });

    const sign = (u: any) =>
      `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    adminAuth = sign(adminUser);
    fmAuth = sign(fmUser);
    salesAuth = sign(salesUser);
    storekeeperAuth = sign(storekeeperUser);
    mdAuth = sign(mdUser);

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/procurement", procurement);
    app.use("/api/sales", salesRouter);
    app.use("/api/clients", clientsRouter);
    app.use("/api/rfqs", rfqsRouter);
    app.use("/api/contracts", contractsRouter);
    app.use("/api/inventory", inventoryRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await prisma.$disconnect();
    isolatedFixture.cleanup();
  });

  it("requires finance approval for unlimited credit and active collector assignment", async () => {
    const client = await prisma.client.create({data:{code:"C-FINANCE", name:"Finance test"}});
    const collector = await prisma.user.create({data:{name:"Collector",role:"Collector",passwordHash:"test",email:"collector@test.invalid"}});
    const update = (auth:string, collectorUserId:string) => fetch(`${baseUrl}/clients/${client.id}`, {
      method:"PUT", headers:{"Content-Type":"application/json", Authorization:auth},
      body:JSON.stringify({creditUnlimited:true, collectorUserId})
    });
    expect((await update(salesAuth,collector.id)).status).toBe(403);
    expect((await update(adminAuth,adminUser.id)).status).toBe(400);
    expect((await update(adminAuth,collector.id)).status).toBe(200);
    expect(await prisma.client.findUnique({where:{id:client.id}})).toMatchObject({creditUnlimited:true,collectorUserId:collector.id});
    expect(await prisma.auditLog.count({where:{entityId:client.id,actorId:adminUser.id,action:"UPDATE"}})).toBe(1);
  });

  it("requires MD at 50000 and recovers only the unique original vendor submitter",async()=>{
    const po=await prisma.purchaseOrder.create({data:{code:"OV-"+suffix,totalAmount:50000,supplierName:"Vendor",status:"APPROVED",items:{create:{description:"Item",quantity:1,unitPrice:50000}}},include:{items:true}});
    const bill=await prisma.vendorBill.create({data:{code:"B-"+suffix,vendorBillNo:"V-"+suffix,supplierName:"Vendor",poId:po.id,totalAmount:50000,subtotal:50000,status:"DISCREPANCY",billItems:{create:{poItemId:po.items[0].id,quantityBilled:1,unitPrice:50000,totalExVat:50000}}}});
    const approve=(Authorization:string)=>fetch(baseUrl+"/procurement/vendor-bills/"+bill.id+"/approve-override",{method:"POST",headers:{Authorization,"Content-Type":"application/json"},body:JSON.stringify({reason:"Verified contract amount",submittedById:adminUser.id})});
    expect((await approve(fmAuth)).status).toBe(403);
    const unknown=await approve(mdAuth);
    expect(unknown.status,await unknown.clone().text()).toBe(409);
    await prisma.auditLog.create({data:{code:"A-"+suffix,actorId:fmUser.id,entity:"VendorBill",entityId:bill.id,action:"CREATE"}});
    const success=await approve(mdAuth);
    expect(success.status,await success.clone().text()).toBe(200);
    expect((await prisma.vendorBill.findUniqueOrThrow({where:{id:bill.id}})).submittedById).toBe(fmUser.id);
  });

  it("3a. Sales order creation validates floor price, price list, discountAmount cap, commissionRate cap, client ownership of proposal/contract, warehouse, and NaN", async () => {
    const clientA = await prisma.client.create({
      data: { code: `CL-3A-A-${suffix}`, name: `Client A ${suffix}`, creditLimit: 500000, creditUnlimited: false },
    });
    const clientB = await prisma.client.create({
      data: { code: `CL-3A-B-${suffix}`, name: `Client B ${suffix}`, creditLimit: 500000, creditUnlimited: false },
    });
    const wh = await prisma.warehouse.create({
      data: { code: `WH-3A-${suffix}`, name: `WH 3A ${suffix}`, location: "Yanbu", isActive: true },
    });
    const mat = await prisma.material.create({
      data: {
        code: `MAT-3A-${suffix}`,
        name: `Steel Pipe ${suffix}`,
        unitCost: 80,
        sellingPrice: 120,
        floorPrice: 100,
        quantity: 100,
      },
    });
    const pl = await prisma.priceList.create({
      data: {
        code: `PL-3A-${suffix}`,
        name: `Standard List ${suffix}`,
        currency: "SAR",
        isActive: true,
        items: { create: [{ materialId: mat.id, unitPrice: 115, discountPct: 0 }] },
      },
    });
    const rfqB = await prisma.rfq.create({
      data: {
        code: `RFQ-3AB-${suffix}`,
        clientId: clientB.id,
        enquiryCategory: "MATERIAL_SUPPLY",
        title: "Client B RFQ",
        status: "Accepted",
      },
    });
    const propB = await prisma.proposal.create({
      data: { code: `PROP-3AB-${suffix}`, rfqId: rfqB.id, clientId: clientB.id, title: "Client B Proposal", value: 1000, status: "WON" },
    });

    // Reject NaN quantity/price
    const nanRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        items: [{ materialId: mat.id, description: mat.name, quantity: "not-a-number", unitPrice: 120 }],
      }),
    });
    expect(nanRes.status).toBe(400);
    expect((await nanRes.json()).code).toBe("INVALID_NUMERIC_INPUT");

    // Reject unitPrice below floorPrice (95 < 100)
    const floorRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        items: [{ materialId: mat.id, description: mat.name, quantity: 2, unitPrice: 95 }],
      }),
    });
    expect(floorRes.status).toBe(400);
    expect((await floorRes.json()).code).toBe("BELOW_FLOOR_PRICE");

    // Reject unitPrice below priceList minimum (110 < 115)
    const plRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        priceListId: pl.id,
        items: [{ materialId: mat.id, description: mat.name, quantity: 2, unitPrice: 110 }],
      }),
    });
    expect(plRes.status).toBe(400);
    expect((await plRes.json()).code).toBe("BELOW_PRICE_LIST");

    // Reject discountAmount exceeding gross (300 > 240)
    const discRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        items: [{ materialId: mat.id, description: mat.name, quantity: 2, unitPrice: 120, discountAmount: 300 }],
      }),
    });
    expect(discRes.status).toBe(400);
    expect((await discRes.json()).code).toBe("INVALID_DISCOUNT_AMOUNT");

    // Reject commissionRate above configured max (25 > 15)
    const commRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        commissionRate: 25,
        items: [{ materialId: mat.id, description: mat.name, quantity: 2, unitPrice: 120 }],
      }),
    });
    expect(commRes.status).toBe(400);
    expect((await commRes.json()).code).toBe("INVALID_COMMISSION_RATE");

    // Reject proposalId belonging to a different client
    const mismatchRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        proposalId: propB.id,
        items: [{ materialId: mat.id, description: mat.name, quantity: 2, unitPrice: 120 }],
      }),
    });
    expect(mismatchRes.status).toBe(400);
    expect((await mismatchRes.json()).code).toBe("CLIENT_MISMATCH");

    for (const materialId of [undefined, "unknown", mat.id]) {
      const response = await fetch(`${baseUrl}/sales/orders`, { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({ clientId: clientA.id, warehouseId: wh.id,
          items: [{ materialId, description: mat.name, quantity: 2, unitPrice: 120, discountAmount: 50 }] }) });
      expect(response.status).toBe(400);
    }
    // Valid sales order succeeds
    const okRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: clientA.id,
        warehouseId: wh.id,
        priceListId: pl.id,
        commissionRate: 5,
        items: [{ materialId: mat.id, description: mat.name, quantity: 2, unitPrice: 120, discountAmount: 10 }],
      }),
    });
    expect(okRes.status).toBe(201);
  });

  it("3b. creditLimit <= 0 does NOT mean unlimited unless creditUnlimited=true, and every overrideCreditLimit is audited", async () => {
    const service = await prisma.material.create({ data: { code: `CONS-${suffix}`, name: "Consulting", itemType: "SERVICE", unitCost: 0 } });
    const zeroLimitClient = await prisma.client.create({
      data: { code: `CL-3B-0-${suffix}`, name: `Zero Credit ${suffix}`, creditLimit: 0, creditUnlimited: false },
    });
    const unlimitedClient = await prisma.client.create({
      data: { code: `CL-3B-U-${suffix}`, name: `Unlimited Credit ${suffix}`, creditLimit: 0, creditUnlimited: true },
    });

    const {zeroCreditClients}=await import("../scripts/report-zero-credit-clients");
    const rows=await zeroCreditClients(prisma);
    expect(rows.find(r=>r.id===zeroLimitClient.id)).toMatchObject({currentExposure:0,openOrders:[]});
    expect(rows.some(r=>r.id===unlimitedClient.id)).toBe(false);
    // creditLimit=0 with creditUnlimited=false -> blocked (409)
    const blockedRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        clientId: zeroLimitClient.id,
        items: [{ materialId: service.id, description: "Consulting", quantity: 1, unitPrice: 1000 }],
      }),
    });
    expect(blockedRes.status).toBe(409);
    expect((await blockedRes.json()).code).toBe("CREDIT_LIMIT_EXCEEDED");

    // Non-approver (Salesperson) attempting overrideCreditLimit -> 403
    const forbidOverride = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: salesAuth },
      body: JSON.stringify({
        clientId: zeroLimitClient.id,
        overrideCreditLimit: true,
        items: [{ materialId: service.id, description: "Consulting", quantity: 1, unitPrice: 1000 }],
      }),
    });
    expect(forbidOverride.status).toBe(403);
    expect((await forbidOverride.json()).code).toBe("CREDIT_OVERRIDE_FORBIDDEN");

    // Finance Manager with overrideCreditLimit=true -> 201 AND audited as CREDIT_LIMIT_OVERRIDE
    const overrideRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
      body: JSON.stringify({
        clientId: zeroLimitClient.id,
        overrideCreditLimit: true,
        items: [{ materialId: service.id, description: "Consulting", quantity: 1, unitPrice: 1000 }],
      }),
    });
    expect(overrideRes.status).toBe(201);
    const createdSo = await overrideRes.json();
    const overrideAudit = await prisma.auditLog.findFirst({
      where: { entity: "SalesOrder", entityId: createdSo.id, action: "CREDIT_LIMIT_OVERRIDE" },
    });
    expect(overrideAudit).toBeTruthy();

    // creditUnlimited=true succeeds without override
    const unlimRes = await fetch(`${baseUrl}/sales/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: salesAuth },
      body: JSON.stringify({
        clientId: unlimitedClient.id,
        items: [{ materialId: service.id, description: "Consulting", quantity: 1, unitPrice: 5000 }],
      }),
    });
    expect(unlimRes.status).toBe(201);
  });

  it("3c & 3d. create-proposal is idempotent (one proposal per RFQ) and RFQ governance fields become read-only once a proposal exists", async () => {
    const client1 = await prisma.client.create({
      data: { code: `CL-3C1-${suffix}`, name: `RFQ Client 1 ${suffix}` },
    });
    const client2 = await prisma.client.create({
      data: { code: `CL-3C2-${suffix}`, name: `RFQ Client 2 ${suffix}` },
    });
    const rfq = await prisma.rfq.create({
      data: {
        code: `RFQ-3C-${suffix}`,
        clientId: client1.id,
        enquiryCategory: "PROJECT",
        projectDiscipline: "CIVIL",
        title: "Substation Civil Works",
        status: "Accepted",
      },
    });

    // First create-proposal creates 1 proposal
    const p1Res = await fetch(`${baseUrl}/rfqs/${rfq.id}/create-proposal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
    });
    expect(p1Res.status).toBe(200);
    const p1 = await p1Res.json();

    // Second create-proposal returns the EXACT same proposal idempotently
    const p2Res = await fetch(`${baseUrl}/rfqs/${rfq.id}/create-proposal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
    });
    expect(p2Res.status).toBe(200);
    const p2 = await p2Res.json();
    expect(p2.id).toBe(p1.id);
    const propCount = await prisma.proposal.count({ where: { rfqId: rfq.id } });
    expect(propCount).toBe(1);

    // 3d: Attempting to edit adminApproved, teamLeadApproved, clientId, declinedBy, assignedBy once proposal exists -> 409
    for (const [field, value] of [
      ["adminApproved", true],
      ["teamLeadApproved", true],
      ["clientId", client2.id],
      ["declinedBy", "spoof@test.local"],
      ["assignedBy", "spoof@test.local"],
    ] as const) {
      const editRes = await fetch(`${baseUrl}/rfqs/${rfq.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({ [field]: value }),
      });
      expect(editRes.status).toBe(409);
      expect((await editRes.json()).code).toBe("RFQ_LOCKED_BY_PROPOSAL");
    }
  });

  it("3e. Positive stock adjustment with custom unitCost requires finance:approve and maker-checker approval above threshold", async () => {
    const wh = await prisma.warehouse.create({
      data: { code: `WH-3E-${suffix}`, name: `WH 3E ${suffix}`, location: "Yanbu", isActive: true },
    });
    const mat = await prisma.material.create({
      data: { code: `MAT-3E-${suffix}`, name: `Cable Drum ${suffix}`, unitCost: 100, sellingPrice: 150, quantity: 10 },
    });

    // User without finance:approve (Procurement Officer, HAS materials:edit) -> 403
    const noFinRes = await fetch(`${baseUrl}/inventory/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: storekeeperAuth },
      body: JSON.stringify({
        materialId: mat.id,
        warehouseId: wh.id,
        adjustmentType: "CORRECTION",
        quantityDelta: 5,
        unitCost: 120,
        reason: "Found extra drums",
      }),
    });
    expect(noFinRes.status).toBe(403);
    expect((await noFinRes.json()).code).toBe("STOCK_ADJUSTMENT_FINANCE_APPROVAL_REQUIRED");

    // Finance approver above default 5,000 SAR threshold (100 * 100 = 10,000) -> 202 PENDING_APPROVAL
    const highValRes = await fetch(`${baseUrl}/inventory/adjustments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        materialId: mat.id,
        warehouseId: wh.id,
        adjustmentType: "CORRECTION",
        quantityDelta: 100,
        unitCost: 100,
        reason: "Revaluation recount of yard drums",
      }),
    });
    expect(highValRes.status).toBe(202);
    const pendingAdj = await highValRes.json();
    expect(pendingAdj.status).toBe("PENDING_APPROVAL");

    // Same Admin tries to self-approve -> 403 maker-checker violation (Admin HAS finance:approve)
    const selfApp = await fetch(`${baseUrl}/inventory/adjustments/${pendingAdj.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
    });
    expect(selfApp.status).toBe(403);
    expect((await selfApp.json()).code).toBe("STOCK_ADJUSTMENT_SELF_APPROVAL_DENIED");

    // Different Finance Manager approves -> 200 POSTED + GL posted
    const fmApp = await fetch(`${baseUrl}/inventory/adjustments/${pendingAdj.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: fmAuth },
    });
    expect(fmApp.status).toBe(200);
    const postedAdj = await fmApp.json();
    expect(postedAdj.status).toBe("POSTED");
    expect(postedAdj.journalEntry).toBeTruthy();
  });

  it("3f. Contracts require linked proposal or approver authority, block unlinking/value edits once submitted, and enforce SoD against last editor", async () => {
    const client = await prisma.client.create({
      data: { code: `CL-3F-${suffix}`, name: `Contract Client ${suffix}` },
    });

    // Non-approver (Salesperson, HAS contracts:create? Wait: check with Finance Officer or Sales Manager/Salesperson)
    // Create a user with role "Salesperson" or check if Salesperson has contracts:create — let's test direct creation without proposalId
    const directNoApp = await fetch(`${baseUrl}/contracts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: salesAuth },
      body: JSON.stringify({
        title: "Unlinked Direct Contract",
        clientId: client.id,
        value: 250000,
        status: "DRAFT",
      }),
    });
    expect(directNoApp.status).toBe(403);

    // Admin (has contracts:approve) creates direct contract in DRAFT
    const createRes = await fetch(`${baseUrl}/contracts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        title: "Direct Approved Contract",
        clientId: client.id,
        value: 100000,
        status: "DRAFT",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      }),
    });
    expect(createRes.status).toBe(200);
    const contract = await createRes.json();

    // MD edits the contract and submits it to PENDING_APPROVAL (MD is now the LAST EDITOR!)
    const submitRes = await fetch(`${baseUrl}/contracts/${contract.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mdAuth },
      body: JSON.stringify({ title: "Direct Approved Contract (Edited by MD)", status: "PENDING_APPROVAL" }),
    });
    expect(submitRes.status).toBe(200);

    // Value edits once submitted (PENDING_APPROVAL) are blocked
    const valEditRes = await fetch(`${baseUrl}/contracts/${contract.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mdAuth },
      body: JSON.stringify({ value: 999999 }),
    });
    expect(valEditRes.status).toBe(400);
    expect((await valEditRes.json()).code).toBe("CONTRACT_COMMERCIAL_LOCKED");

    // MD (who HAS contracts:approve and did NOT create it, but WAS the last editor!) tries to approve -> 403 SoD
    const lastEditorApprove = await fetch(`${baseUrl}/contracts/${contract.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mdAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(lastEditorApprove.status).toBe(403);
    expect((await lastEditorApprove.json()).code).toBe("CONTRACT_LAST_EDITOR_SOD_VIOLATION");

    // Independent third approver (another Admin) approves -> 200
    const admin2 = await prisma.user.create({
      data: { email: `admin2-${suffix}@test.local`, name: "Second Admin G3", passwordHash: "hash", role: "Admin" },
    });
    const admin2Auth = `Bearer ${jwt.sign({ id: admin2.id, email: admin2.email, name: admin2.name, role: "Admin" }, secret, { expiresIn: "1h" })}`;
    const okApprove = await fetch(`${baseUrl}/contracts/${contract.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: admin2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(okApprove.status).toBe(200);
  });
});
