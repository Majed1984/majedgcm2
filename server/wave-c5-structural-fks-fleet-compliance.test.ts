import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import procurementRouter from "./routes/procurement";
import financeRouter from "./routes/finance";
import treasuryRouter from "./routes/treasury";
import fleetRouter from "./routes/fleet";
import apiRouter from "./routes/api/index";

describe("Wave C5 (Migration M17): Structural FKs (PO.vendorId, Payment.bankAccountId, VendorBill.bankAccountId) & Fleet KSA Compliance + Fuel Logs", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let financeAuth = "";
  let supervisorAuth = "";

  const suffix = `C5M17-${Date.now().toString().slice(-6)}`;
  const createdUserIds: string[] = [];
  const cleanup = {
    clientId: "",
    vendorId: "",
    contractId: "",
    projectId: "",
    poId: "",
    vendorBillId: "",
    invoiceId: "",
    bankAccountId: "",
    equipmentId: "",
    fuelLogId: "",
  };

  beforeAll(async () => {
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    const createUniqueUser = async (email: string, name: string, role: string) => {
      const u = await prisma.user.create({
        data: { email, name, role, passwordHash: "test-hash", isActive: true },
      });
      createdUserIds.push(u.id);
      return `Bearer ${jwt.sign(
        { id: u.id, email: u.email, name: u.name, role: u.role },
        secret,
        { expiresIn: "1h" }
      )}`;
    };

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin C5", "Admin");
    financeAuth = await createUniqueUser(`fin.${suffix}@gcm.test`, "Finance C5", "Finance Manager");
    supervisorAuth = await createUniqueUser(`sup.${suffix}@gcm.test`, "Supervisor C5", "Supervisor");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/procurement", procurementRouter);
    app.use("/api/finance", financeRouter);
    app.use("/api/treasury", treasuryRouter);
    app.use("/api/fleet", fleetRouter);
    app.use("/api", apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const client = await prisma.client.create({
      data: {
        code: `CLI-${suffix}`,
        name: `Maaden Industrial Client ${suffix}`,
        type: "CLIENT",
        status: "ACTIVE",
        vatNumber: "300000000000003",
      },
    });
    cleanup.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CON-${suffix}`,
        title: `Industrial EPC Contract ${suffix}`,
        clientId: client.id,
        value: 3000000,
        status: "ACTIVE",
      },
    });
    cleanup.contractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Ras Al-Khair Plant Expansion ${suffix}`,
        client: { connect: { id: client.id } },
        contract: { connect: { id: contract.id } },
        estimatedCost: 1500000,
        contractValue: 2000000,
        status: "IN_PROGRESS",
      },
    });
    cleanup.projectId = project.id;
  for(const u of await prisma.user.findMany({where:{role:{in:["Project Manager","Supervisor"]}}}))await prisma.projectMembership.create({data:{projectId:project.id,userId:u.id,assignedBy:"TEST-EXPLICIT-ASSIGNMENT"}});


    const ledger = await prisma.account.create({data:{code:"BANK-"+suffix,name:"Dedicated bank",nameAr:"بنك",type:"ASSET",category:"CURRENT_ASSETS"}});
    const bank = await prisma.bankAccount.create({
      data: {
        glAccountId:ledger.id,
        code: `BNK-${suffix}`,
        bankName: "SNB AlAhli",
        accountName: `GCM C5 Treasury SAR ${suffix}`,
        accountNumber: `200${suffix.slice(-6)}`,
        iban: `SA0310000000608010${suffix.slice(-6)}`,
        currency: "SAR",
        currentBalance: 250000,
        isActive: true,
      },
    });
    cleanup.bankAccountId = bank.id;
  });

  afterAll(async () => {
    try {
      if (cleanup.fuelLogId) {
        await prisma.projectCost.deleteMany({ where: { sourceKey: `FLEET-FUEL-${cleanup.fuelLogId}` } });
        await prisma.equipmentFuelLog.deleteMany({ where: { id: cleanup.fuelLogId } });
      }
      if (cleanup.equipmentId) {
        await prisma.equipmentFuelLog.deleteMany({ where: { equipmentId: cleanup.equipmentId } });
        await prisma.equipment.deleteMany({ where: { id: cleanup.equipmentId } });
      }
      if (cleanup.invoiceId) {
        await prisma.payment.deleteMany({ where: { invoiceId: cleanup.invoiceId } });
        await prisma.journalEntry.deleteMany({ where: { referenceId: cleanup.invoiceId } });
        await prisma.financeInvoice.deleteMany({ where: { id: cleanup.invoiceId } });
      }
      if (cleanup.vendorBillId) {
        await prisma.projectCost.deleteMany({ where: { sourceKey: `PROC-VB-${cleanup.vendorBillId}` } });
        await prisma.journalEntry.deleteMany({ where: { referenceId: cleanup.vendorBillId } });
        await prisma.vendorBill.deleteMany({ where: { id: cleanup.vendorBillId } });
      }
      if (cleanup.poId) {
        await prisma.journalEntry.deleteMany({ where: { referenceId: cleanup.poId } });
        await prisma.vendorBill.deleteMany({ where: { poId: cleanup.poId } });
        await prisma.grn.deleteMany({ where: { poId: cleanup.poId } });
        await prisma.poItem.deleteMany({ where: { poId: cleanup.poId } });
        await prisma.purchaseOrder.deleteMany({ where: { id: cleanup.poId } });
      }
      if (cleanup.bankAccountId) {
        await prisma.bankAccount.deleteMany({ where: { id: cleanup.bankAccountId } });
      }
      if (cleanup.vendorId) {
        await prisma.client.deleteMany({ where: { id: cleanup.vendorId } });
      }
      if (cleanup.projectId) {
        await prisma.projectCost.deleteMany({ where: { projectId: cleanup.projectId } });
        await prisma.project.deleteMany({ where: { id: cleanup.projectId } });
      }
      if (cleanup.contractId) {
        await prisma.contract.deleteMany({ where: { id: cleanup.contractId } });
      }
      if (cleanup.clientId) {
        await prisma.client.deleteMany({ where: { id: cleanup.clientId } });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } catch {
      // best-effort cleanup
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("1. Persists PurchaseOrder.vendorId FK, enriches Suppliers Directory with live PO count & spend, and persists Payment.bankAccountId & VendorBill.bankAccountId/paidAt FKs", async () => {
    // 1. Create Vendor
    const supRes = await fetch(`${baseUrl}/procurement/suppliers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: `Al-Zamil Industrial Steel ${suffix}`,
        vatNumber: "300009998887773",
      }),
    });
    expect(supRes.status).toBe(201);
    const vendor = await supRes.json();
    cleanup.vendorId = vendor.id;

    await prisma.material.create({data:{code:`C5-PIPE-${suffix}`,name:`HDPE Pipe 200mm ${suffix}`,unit:"M",quantity:0,unitCost:400}});
    // 2. Create PO passing vendorId FK
    const poRes = await fetch(`${baseUrl}/procurement/pos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        vendorId: vendor.id,
        supplierName: vendor.name,
        projectId: cleanup.projectId,
        items: [{ description: `HDPE Pipe 200mm ${suffix}`, quantity: 10, unitPrice: 400 }],
      }),
    });
    expect(poRes.status).toBe(201);
    const po = await poRes.json();
    cleanup.poId = po.id;
    expect(po.vendorId).toBe(vendor.id);
    expect(po.vendor?.id).toBe(vendor.id);

    // 3. Verify GET /procurement/suppliers computes live poCount & totalCommitted (and masks for Supervisor)
    const supListAdmin = await (
      await fetch(`${baseUrl}/procurement/suppliers`, { headers: { Authorization: adminAuth } })
    ).json();
    const matchedSup = supListAdmin.find((s: any) => s.id === vendor.id);
    expect(matchedSup.poCount).toBe(1);
    expect(matchedSup.totalCommitted).toBe(4000);

    // 4. Approve -> Dispatch -> GRN -> Vendor Bill -> Pay with bankAccountId FK
    await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    await fetch(`${baseUrl}/procurement/pos/${po.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "ORDERED" }),
    });
    const grnRes = await fetch(`${baseUrl}/procurement/pos/${po.id}/grn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        receivedBy: "Storekeeper C5",
        items: [{ itemId: po.items[0].id, receivedQuantity: 10 }],
      }),
    });
    expect([200, 201]).toContain(grnRes.status);

    const vbRes = await fetch(`${baseUrl}/procurement/vendor-bills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        poId: po.id,
        vendorBillNo: `VB-C5-${suffix}`,
        supplierName: vendor.name,
        billItems: [{ poItemId: po.items[0].id, quantityBilled: 10, unitPrice: 400 }],
      }),
    });
    expect(vbRes.status).toBe(201);
    const vbPayload = await vbRes.json();
    const vb = vbPayload.vendorBill;
    cleanup.vendorBillId = vb.id;

    const apPayRes = await fetch(`${baseUrl}/procurement/vendor-bills/${vb.id}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({ bankAccountId: cleanup.bankAccountId, reference: `WIRE-C5-${suffix}` }),
    });
    expect(apPayRes.status).toBe(200);
    const apPaid = await apPayRes.json();
    expect(apPaid.bill.bankAccountId).toBe(cleanup.bankAccountId);
    expect(apPaid.bill.paidAt).toBeTruthy();
    expect(apPaid.bill.bankAccount?.bankName).toBe("SNB AlAhli");

    // 5. Create issued AR Invoice -> Pay with bankAccountId, paymentMethod & reference -> verify persisted FK on Payment
    const inv = await prisma.financeInvoice.create({
      data: {
        code: `INV-${suffix}`,
        clientId: cleanup.clientId,
        amount: 5000,
        vatAmount: 750,
        grossAmount: 5750,
        status: "UNPAID",
        isIssued: true,
        issuanceStatus: "ISSUED",
        zatcaClearanceStatus: "CLEARED",
      },
    });
    cleanup.invoiceId = inv.id;

    const arPayRes = await fetch(`${baseUrl}/finance/invoices/${inv.id}/payments`, {
      method: "POST",
      headers: { "Idempotency-Key": "receipt-"+suffix, "Content-Type": "application/json", Authorization: financeAuth },
      body: JSON.stringify({
        amount: 5750,
        bankAccountId: cleanup.bankAccountId,
        paymentMethod: "SADAD_WIRE",
        reference: `AR-C5-${suffix}`,
      }),
    });
    expect([200, 201]).toContain(arPayRes.status);
    const arPaid = await arPayRes.json();
    const arPaymentRow = arPaid.payment || arPaid;
    expect(arPaymentRow.bankAccountId).toBe(cleanup.bankAccountId);
    expect(arPaymentRow.paymentMethod).toBe("SADAD_WIRE");
    expect(arPaymentRow.reference).toBe(`AR-C5-${suffix}`);

    // 6. Verify Treasury /banks reports _count.payments >= 1 and _count.vendorBills >= 1
    const banks = await (
      await fetch(`${baseUrl}/treasury/banks`, { headers: { Authorization: financeAuth } })
    ).json();
    const myBank = banks.find((b: any) => b.id === cleanup.bankAccountId);
    expect(myBank._count.payments).toBe(1);
    expect(myBank._count.vendorBills).toBe(1);
    const headers = { "Content-Type":"application/json", Authorization:financeAuth };
    const statement = await fetch(baseUrl+"/treasury/reconciliations", {
      method:"POST", headers, body:JSON.stringify({bankAccountId:myBank.id,
        statementDate:new Date().toISOString(),statementBalance:myBank.currentBalance,
        lines:[{amount:-vb.totalAmount},{amount:5750}]})
    });
    const recon=await statement.json();
    expect(statement.status,JSON.stringify(recon)).toBe(201);
    for (const [referenceType,referenceId,amount] of [
      ["VENDOR_BILL_PAYMENT",vb.id,-vb.totalAmount],["PAYMENT",arPaymentRow.id,5750]
    ] as const) {
      const journal=await prisma.journalEntry.findFirstOrThrow({where:{referenceType,referenceId,status:"POSTED"}});
      const line=recon.lines.find((l:any)=>l.amount===amount);
      const match=await fetch(baseUrl+"/treasury/reconciliations/"+recon.id+"/match-line", {
        method:"PUT", headers,body:JSON.stringify({lineId:line.id,journalEntryId:journal.id})
      });
      expect(match.status,await match.text()).toBe(200);
    }
    await prisma.bankReconciliationLine.deleteMany({where:{reconciliationId:recon.id}});
    await prisma.bankReconciliation.delete({where:{id:recon.id}});
  });

  it("2. Tracks Fleet KSA Compliance (Istimara/Fahas/TUV/Insurance expiry alerts) and logs Fuel consumption with meterHours advancement, ProjectCost auto-post & RBAC masking", async () => {
    const yesterday = new Date(Date.now() - 5 * 86400000).toISOString().split("T")[0];
    const in15Days = new Date(Date.now() + 15 * 86400000).toISOString().split("T")[0];
    const in180Days = new Date(Date.now() + 180 * 86400000).toISOString().split("T")[0];

    // 1. Register equipment with KSA compliance dates (1 expired + 1 expiring soon + 2 valid)
    const eqRes = await fetch(`${baseUrl}/fleet`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        name: `Liebherr 80T Crane ${suffix}`,
        type: "Mobile Crane",
        dailyRate: 3200,
        plateNumber: `KSA-${suffix.slice(-4)}`,
        chassisVin: `VIN-${suffix}`,
        ownershipType: "OWNED",
        meterHours: 1200,
        istimaraExpiry: yesterday, // EXPIRED
        fahasExpiry: in15Days, // EXPIRING_SOON
        tuvCertExpiry: in180Days, // VALID
        insuranceExpiry: in180Days, // VALID
      }),
    });
    expect(eqRes.status).toBe(201);
    const eq = await eqRes.json();
    cleanup.equipmentId = eq.id;
    expect(eq.plateNumber).toBe(`KSA-${suffix.slice(-4)}`);
    expect(eq.meterHours).toBe(1200);

    // 2. Verify GET /fleet/compliance surfaces the EXPIRED Istimara and EXPIRING_SOON Fahas alerts
    const compRes = await fetch(`${baseUrl}/fleet/compliance`, {
      headers: { Authorization: adminAuth },
    });
    expect(compRes.status).toBe(200);
    const comp = await compRes.json();
    const eqAlerts = comp.alerts.filter((a: any) => a.equipmentId === eq.id);
    expect(eqAlerts).toHaveLength(2);
    expect(eqAlerts.some((a: any) => a.docType === "istimaraExpiry" && a.severity === "EXPIRED")).toBe(true);
    expect(eqAlerts.some((a: any) => a.docType === "fahasExpiry" && a.severity === "EXPIRING_SOON")).toBe(true);

    // 3. Log Fuel refill linked to project -> advances meterHours (1200 -> 1245) & auto-posts ProjectCost(category: "Fuel")
    const fuelRes = await fetch(`${baseUrl}/fleet/fuel-logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        equipmentId: eq.id,
        projectId: cleanup.projectId,
        liters: 200,
        unitPrice: 1.15,
        meterReading: 1245,
        operatorName: "Nasser Al-Harbi",
        stationRef: "SASCO Jubail #12",
      }),
    });
    expect(fuelRes.status).toBe(201);
    const fuelLog = await fuelRes.json();
    cleanup.fuelLogId = fuelLog.id;
    expect((await prisma.equipment.findUniqueOrThrow({where:{id:eq.id}})).meterHours).toBe(1200);
    expect((await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLog.id}/approve`, { method: "POST", headers: { Authorization: financeAuth } })).status).toBe(200);
    expect(fuelLog.liters).toBe(200);
    expect(fuelLog.totalCost).toBe(230);

    const updatedEq = await prisma.equipment.findUnique({ where: { id: eq.id } });
    expect(updatedEq?.meterHours).toBe(1245);

    const fuelProjCost = await prisma.projectCost.findFirst({
      where: { sourceKey: `FLEET-FUEL-${fuelLog.id}` },
    });
    expect(fuelProjCost).toBeTruthy();
    expect(fuelProjCost?.category).toBe("Fuel");
    expect(fuelProjCost?.sourceModule).toBe("FLEET");
    expect(Number(fuelProjCost?.actualCost)).toBe(230);

    // 4. Verify RBAC masking on GET /fleet/fuel-logs for Supervisor (fleet_rates masked)
    const maskedFuel = await (
      await fetch(`${baseUrl}/fleet/fuel-logs?equipmentId=${eq.id}`, {
        headers: { Authorization: supervisorAuth },
      })
    ).json();
    expect(maskedFuel[0].unitPrice).toBe("Restricted");
    expect(maskedFuel[0].totalCost).toBe("Restricted");

    // 5. Verify GET /fleet/analytics includes fuelSpend & fuelLiters
    const anal = await (
      await fetch(`${baseUrl}/fleet/analytics`, { headers: { Authorization: adminAuth } })
    ).json();
    const myAsset = anal.assetProfitability.find((a: any) => a.id === eq.id);
    expect(myAsset.fuelLiters).toBe(200);
    expect(myAsset.fuelSpend).toBe(230);

    // 6. Verify hard-delete of GL-posted fuel log is blocked (409) and POST /reverse removes ProjectCost & posts reversing GL
    const delBlockedRes = await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLog.id}`, {
      method: "DELETE",
      headers: { Authorization: adminAuth },
    });
    expect(delBlockedRes.status).toBe(409);

    const revRes = await fetch(`${baseUrl}/fleet/fuel-logs/${fuelLog.id}/reverse`, {
      method: "POST",
      headers: { Authorization: adminAuth },
    });
    expect(revRes.status).toBe(200);
    const revBody = await revRes.json();
    expect(revBody.reversalJournalEntry?.totalDebit).toBe(230);
    const costAfterRev = await prisma.projectCost.findFirst({
      where: { sourceKey: `FLEET-FUEL-${fuelLog.id}` },
    });
    expect(costAfterRev).toBeNull();
  });
});
