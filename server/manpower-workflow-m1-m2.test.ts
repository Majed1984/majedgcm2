// An integer overflow forces a SQLite statement failure. Prisma maps RAISE(ABORT) to a P2003 conflict.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";
import { prisma, authenticateToken } from "./utils";
import manpowerRouter from "./routes/manpower";
import hrPortalRouter from "./routes/hr-portal";
import projectsRouter from "./routes/projects";

describe("Manpower Phase M1 & M2 — Workflow Integrity, Transfer, Weekly Muster, Margin & PDF", () => {
  let server: http.Server;
  let baseUrl = "";
  let adminAuth = "";
  let mpMgr1Auth = "";
  let mpMgr2Auth = "";
  let supervisorAuth = "";

  const suffix = `MPM12-${Date.now().toString().slice(-6)}`;
  const createdIds = {
    clientId: "",
    contractId: "",
    projectId: "",
    reqId: "",
    reqLineId: "",
    groupAId: "",
    groupBId: "",
    workerMobId: "",
    workerStandbyId: "",
    workerTermId: "",
    tsId: "",
  };

  beforeAll(async () => {
    const secret = process.env.JWT_SECRET || "test-suite-ephemeral-jwt-secret-for-vitest-only";

    const createUniqueUser = async (email: string, name: string, role: string) => {
      const u = await prisma.user.create({
        data: { email, name, role, passwordHash: "test-hash", isActive: true },
      });
      return `Bearer ${jwt.sign({ id: u.id, email: u.email, name: u.name, role: u.role }, secret, { expiresIn: "1h" })}`;
    };

    adminAuth = await createUniqueUser(`admin.${suffix}@gcm.test`, "Admin M12", "Admin");
    mpMgr1Auth = await createUniqueUser(`mpmgr1.${suffix}@gcm.test`, "MP Manager One", "Manpower Manager");
    mpMgr2Auth = await createUniqueUser(`mpmgr2.${suffix}@gcm.test`, "MP Manager Two", "Manpower Manager");
    supervisorAuth = await createUniqueUser(`sup.${suffix}@gcm.test`, "Site Supervisor M12", "Supervisor");

    const app = express();
    app.use(express.json());
    app.use(authenticateToken);
    app.use("/api/manpower", manpowerRouter);
    app.use("/api/hr", hrPortalRouter);
    app.use("/api/projects", projectsRouter);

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
        name: `Aramco Contractor Client ${suffix}`,
        type: "CLIENT",
        city: "Jubail",
        country: "SA",
      },
    });
    createdIds.clientId = client.id;

    const contract = await prisma.contract.create({
      data: {
        code: `CNT-${suffix}`,
        title: `Jubail Piping Support ${suffix}`,
        clientId: client.id,
        status: "ACTIVE",
        value: 1500000,
      },
    });
    createdIds.contractId = contract.id;

    const project = await prisma.project.create({
      data: {
        code: `PRJ-${suffix}`,
        title: `Jubail Tank Farm Turnaround ${suffix}`,
        clientId: client.id,
        contractId: contract.id,
        status: "ACTIVE",
        location: "Jubail Industrial City",
      },
    });
    createdIds.projectId = project.id;

    const wMob = await prisma.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER", iqama_expiry: new Date("2035-01-01"),
        code: `WRK-MOB-${suffix}`,
        first_name: "Tariq",
        last_name: "Al-Harbi",
        full_name: "Tariq Al-Harbi",
        nationality: "Saudi",
        isSaudiNational: true,
        employmentType: "EMPLOYEE",
        allowanceEligible: true,
        trade: "Pipefitter",
        skill_level: "SKILLED",
        status: "MOBILIZED",
        base_salary: 6000,
        hourly_rate: 30,
        overtime_rate: 0, // triggers Saudi 1.5x fallback (45 SAR/hr)
        housing_allowance: 1500,
        transportation_allowance: 500,
      },
    });
    createdIds.workerMobId = wMob.id;

    const wStandby = await prisma.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER", iqama_expiry: new Date("2035-01-01"),
        code: `WRK-STB-${suffix}`,
        first_name: "Rami",
        last_name: "Saleh",
        full_name: "Rami Saleh",
        nationality: "Indian",
        isSaudiNational: false,
        employmentType: "EMPLOYEE",
        allowanceEligible: true,
        trade: "Welder 6G",
        skill_level: "MASTER",
        status: "STANDBY",
        base_salary: 4000,
        hourly_rate: 25,
        overtime_rate: 37.5,
        housing_allowance: 800,
        transportation_allowance: 300,
      },
    });
    createdIds.workerStandbyId = wStandby.id;

    const wTerm = await prisma.worker.create({
      data: {
        personnelDomain: "MANPOWER_WORKER", iqama_expiry: new Date("2035-01-01"),
        code: `WRK-TRM-${suffix}`,
        first_name: "Exited",
        last_name: "Worker",
        full_name: "Exited Worker",
        nationality: "Pakistani",
        isSaudiNational: false,
        employmentType: "EMPLOYEE",
        trade: "Helper",
        status: "TERMINATED",
        base_salary: 2500,
        hourly_rate: 15,
      },
    });
    createdIds.workerTermId = wTerm.id;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("M1-2: Company GOSI includes active company employees and excludes manpower workers", async () => {
    const company = [];
    for (const status of ["MOBILIZED", "STANDBY", "TERMINATED"]) company.push(await prisma.worker.create({ data: {
      code: `HR-${status}-${suffix}`, first_name: "Company", last_name: status, full_name: `Company ${status}`,
      personnelDomain: "COMPANY_EMPLOYEE", employmentType: "EMPLOYEE", status, base_salary: 5000,
    } }));
    try {
      const res = await fetch(`${baseUrl}/hr/gosi-report`, { headers: { Authorization: adminAuth } });
      expect(res.status).toBe(200);
      const data = await res.json(); const ids = data.rows.map((r: any) => r.workerId);
      expect(ids).toContain(company[0].id); expect(ids).toContain(company[1].id); expect(ids).not.toContain(company[2].id);
      expect(ids).not.toContain(createdIds.workerMobId); expect(ids).not.toContain(createdIds.workerStandbyId);
    } finally { await prisma.worker.deleteMany({ where: { id: { in: company.map(w => w.id) } } }); }
  });

  it("M1-3: Requirement approval enforces real user-ID SoD (blocks creator, allows second Manpower Manager)", async () => {
    const createRes = await fetch(`${baseUrl}/manpower/requirements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
      body: JSON.stringify({
        client_id: createdIds.clientId,
        contract_id: createdIds.contractId,
        project_id: createdIds.projectId,
        request_title: `Pipefitting Crew Demand ${suffix}`,
        site_location: "Jubail Sector 4",
        required_start_date: "2026-11-01",
        status: "PENDING_APPROVAL",
        lines: [
          {
            trade: "Pipefitter",
            required_quantity: 2,
            client_regular_rate: 85,
            client_overtime_rate: 127.5,
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const reqRec = await createRes.json();
    createdIds.reqId = reqRec.id;
    createdIds.reqLineId = reqRec.lines[0].id;

    // Creator attempts self-approval -> blocked by SoD (403)
    const selfApproveRes = await fetch(`${baseUrl}/manpower/requirements/${createdIds.reqId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr1Auth },
    });
    expect(selfApproveRes.status).toBe(403);

    // Different Manpower Manager approves -> succeeds (200)
    const peerApproveRes = await fetch(`${baseUrl}/manpower/requirements/${createdIds.reqId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
    });
    expect(peerApproveRes.status).toBe(200);
    const approved = await peerApproveRes.json();
    expect(approved.status).toBe("APPROVED");

    // Project detail endpoint now exposes linked ManpowerRequirement
    const prjRes = await fetch(`${baseUrl}/projects/${createdIds.projectId}`, {
      headers: { Authorization: adminAuth },
    });
    expect(prjRes.status).toBe(200);
    const prj = await prjRes.json();
    expect(Array.isArray(prj.ManpowerRequirement)).toBe(true);
    expect(prj.ManpowerRequirement.some((r: any) => r.id === createdIds.reqId)).toBe(true);
  });

  it("M1-4: Double-booking prevention (409) & atomic inter-crew worker transfer with counter recomputation", async () => {
    const createGroup = async (name: string) => {
      const r = await fetch(`${baseUrl}/manpower/deployment-groups`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({
          manpower_requirement_id: createdIds.reqId,
          name,
          start_date: "2026-11-01",
          site_location: "Jubail Plant A",
          shift_type: "DAY",
        }),
      });
      expect(r.status).toBe(201);
      return r.json();
    };

    const gA = await createGroup(`Crew Alpha ${suffix}`);
    const gB = await createGroup(`Crew Bravo ${suffix}`);
    createdIds.groupAId = gA.id;
    createdIds.groupBId = gB.id;

    // Assign workerMobId to Crew A via /assignments
    const asgRes = await fetch(`${baseUrl}/manpower/assignments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: createdIds.groupAId,
        worker_ids: [createdIds.workerMobId],
        start_date: "2026-11-02",
      }),
    });
    expect(asgRes.status).toBe(201);
    const asgs = await asgRes.json();
    const asgList = Array.isArray(asgs) ? asgs : (asgs?.assignments || []);
    const asgId = asgList[0]?.id || asgs?.id;
    expect(asgId).toBeTruthy();

    // Direct GET /assignments/:id returns enriched single assignment
    const asgDetailRes = await fetch(`${baseUrl}/manpower/assignments/${asgId}`, {
      headers: { Authorization: adminAuth },
    });
    expect(asgDetailRes.status).toBe(200);
    const asgDetail = await asgDetailRes.json();
    expect(asgDetail.id).toBe(asgId);

    // Double-booking attempt into Crew B via /assignments -> 409
    const dupAsgRes = await fetch(`${baseUrl}/manpower/assignments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: createdIds.groupBId,
        worker_ids: [createdIds.workerMobId],
      }),
    });
    expect(dupAsgRes.status).toBe(409);
    const dupBody = await dupAsgRes.json();
    expect(dupBody.code).toBe("WORKER_ALREADY_DEPLOYED");

    // Double-booking attempt via bulk-add -> 409
    const dupBulkRes = await fetch(`${baseUrl}/manpower/deployment-groups/${createdIds.groupBId}/workers/bulk-add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ worker_ids: [createdIds.workerMobId] }),
    });
    expect(dupBulkRes.status).toBe(409);

    // Atomic transfer from Crew A -> Crew B -> succeeds
    const transferRes = await fetch(
      `${baseUrl}/manpower/deployment-groups/${createdIds.groupAId}/workers/${createdIds.workerMobId}/transfer`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: adminAuth },
        body: JSON.stringify({
          target_deployment_group_id: createdIds.groupBId,
          reason: "Rebalancing piping crew",
        }),
      }
    );
    expect(transferRes.status).toBe(200);
    const transferData = await transferRes.json();
    expect(transferData.success).toBe(true);
    expect(transferData.newDeploymentGroupWorker?.deployment_group_id).toBe(createdIds.groupBId);

    // This historical fixture transfers before its November attendance period.
    const effective = {start_date:new Date("2026-11-05")};
    await prisma.workerAssignment.updateMany({where:{deployment_group_id:gB.id},data:effective});
    await prisma.deploymentGroupWorker.updateMany({where:{deployment_group_id:gB.id},data:effective});
    // Verify requirement line assigned_quantity remains accurate (1 active assignment, not 2!)
    const lineAfter = await prisma.manpowerRequirementLine.findUnique({ where: { id: createdIds.reqLineId } });
    expect(lineAfter?.assigned_quantity).toBe(1);

    // Verify a fresh mobilization record was created for the transfer
    const mobCount = await prisma.mobilizationRecord.count({
      where: { worker_id: createdIds.workerMobId, deployment_group_id: createdIds.groupBId },
    });
    expect(mobCount).toBeGreaterThanOrEqual(1);
  });

  it("rejects terminated replacements and rolls the outgoing release back on mobilization failure", async () => {
    const replace = (id: string) => fetch(`${baseUrl}/manpower/deployment-groups/${createdIds.groupBId}/workers/${createdIds.workerMobId}/replace`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ replacement_worker_id: id })
    });
    const blocked = await replace(createdIds.workerTermId);
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).code).toBe("WORKER_NOT_ASSIGNABLE");
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_incoming BEFORE INSERT ON "MobilizationRecord" BEGIN SELECT abs(-9223372036854775808) /* injected failure */; END`);
    try { expect((await replace(createdIds.workerStandbyId)).status).toBe(500); }
    finally { await prisma.$executeRawUnsafe("DROP TRIGGER fail_incoming"); }
    expect(await prisma.deploymentGroupWorker.count({where:{worker_id:createdIds.workerMobId, deployment_group_id:createdIds.groupBId,status:"ACTIVE"}})).toBe(1);
    expect(await prisma.workerAssignment.count({where:{worker_id:createdIds.workerStandbyId}})).toBe(0);
  });

  it("rolls back the whole attendance batch for duplicate, invalid or unassigned rows", async () => {
    const first = {worker_id:createdIds.workerMobId, work_date:"2026-11-06", regular_hours:8};
    const next = {...first, work_date:"2026-11-07"};
    for (const [row, code] of [
      [first, "DUPLICATE_ATTENDANCE"],
      [{...next, worker_id:createdIds.workerStandbyId}, "CREW_ASSIGNMENT_REQUIRED"],
      [{...next, attendance_status:"UNKNOWN"}, "INVALID_ATTENDANCE_STATUS"],
      [{...next, regular_hours:true}, "INVALID_ATTENDANCE_HOURS"],
      [{...next, work_date:"2026-02-30"}, "INVALID_DATE"]
    ] as const) {
      const response = await fetch(`${baseUrl}/manpower/attendance`, {
        method:"POST", headers:{"Content-Type":"application/json", Authorization:adminAuth},
        body:JSON.stringify({deployment_group_id:createdIds.groupBId, records:[first,row]})
      });
      expect((await response.json()).code).toBe(code);
      expect(await prisma.attendance.count({where:{worker_id:first.worker_id,work_date:new Date(first.work_date)}})).toBe(0);
    }
  });

  it("validates both ends of a dated placement and preserves unedited premium hours and notes",async()=>{
    const group=createdIds.groupBId,worker=createdIds.workerMobId;
    const post=(date:string,fields={})=>fetch(baseUrl+"/manpower/attendance",{method:"POST",
      headers:{Authorization:adminAuth,"Content-Type":"application/json"},
      body:JSON.stringify({deployment_group_id:group,records:[{worker_id:worker,work_date:date,regular_hours:6,...fields}]})});
    const assignment=await prisma.workerAssignment.findFirstOrThrow({where:{deployment_group_id:group,worker_id:worker}});
    expect((await post("2001-01-01")).status).toBe(409);
    await prisma.workerAssignment.update({where:{id:assignment.id},data:{end_date:new Date("2026-11-15")}});
    try {
      expect((await post("2026-11-16")).status).toBe(409);
      expect((await post("2026-11-15")).status).toBe(201);
      expect((await post("2026-11-05",{attendance_status:"LATE",holiday_hours:2,night_shift_hours:1,supervisor_notes:"Verified"})).status).toBe(201);
      expect((await post("2026-11-05",{overtime_hours:1})).status).toBe(201);
      expect(await prisma.attendance.findFirstOrThrow({where:{deployment_group_id:group,work_date:new Date("2026-11-05")}}))
        .toMatchObject({attendance_status:"LATE",holiday_hours:2,night_shift_hours:1,supervisor_notes:"Verified",overtime_hours:1});
    } finally {
      await prisma.workerAssignment.update({where:{id:assignment.id},data:{end_date:null}});
      await prisma.attendance.deleteMany({where:{deployment_group_id:group,work_date:{in:[new Date("2026-11-05"),new Date("2026-11-15")]}}});
    }
  });

  it("rejects empty dispatch and prevents release from being undone by a competing activation",async()=>{
    const group=createdIds.groupAId;
    const call=(intent:string)=>fetch(baseUrl+"/manpower/deployment-groups/"+group+"/"+intent,{method:"POST",headers:{Authorization:adminAuth,"Content-Type":"application/json"},body:"{}"});
    expect((await call("activate")).status).toBe(409);
    const responses=await Promise.all([call("release"),call("dispatch")]);
    expect(responses.map(r=>r.status)).toEqual([200,409]);
    for (const action of ["activate","mobilize","pause","complete"]) expect((await call(action)).status).toBe(409);
    expect((await prisma.deploymentGroup.findUniqueOrThrow({where:{id:group}})).status).toBe("RELEASED");
  });

  it("M1-1 & M1-5: Weekly multi-day attendance, real requirement timesheet compilation, reject without approval, approve, margin analytics & PDF", async () => {
    // 1. Multi-day Weekly Muster Matrix batch save (Sun 8h+2OT, Mon 8h, Tue ABSENT -> auto-zeroed)
    const attSaveRes = await fetch(`${baseUrl}/manpower/attendance`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: createdIds.groupBId,
        work_date: "2026-11-08",
        attendance_rows: [
          { worker_id: createdIds.workerMobId, work_date: "2026-11-08", attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 2 },
          { worker_id: createdIds.workerMobId, work_date: "2026-11-09", attendance_status: "PRESENT", regular_hours: 8, overtime_hours: 0 },
          { worker_id: createdIds.workerMobId, work_date: "2026-11-10", attendance_status: "ABSENT", regular_hours: 8, overtime_hours: 4 },
        ],
      }),
    });
    expect(attSaveRes.status).toBe(201);

    // Query back by crew + date range
    const attQueryRes = await fetch(
      `${baseUrl}/manpower/attendance?deployment_group_id=${createdIds.groupBId}&start_date=2026-11-08&end_date=2026-11-14`,
      { headers: { Authorization: adminAuth } }
    );
    expect(attQueryRes.status).toBe(200);
    const attQuery = await attQueryRes.json();
    expect(attQuery.items.length).toBe(3);
    const absentRow = attQuery.items.find((r: any) => r.attendance_status === "ABSENT");
    expect(Number(absentRow.regular_hours)).toBe(0);
    expect(Number(absentRow.overtime_hours)).toBe(0);

    // 2. Compile requirement timesheet -> must compile real 16h reg + 2h OT (NOT fabricated 176h!)
    const tsCreateRes = await fetch(`${baseUrl}/manpower/requirements/${createdIds.reqId}/timesheets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({
        deployment_group_id: createdIds.groupBId,
        period_start: "2026-11-08",
        period_end: "2026-11-14",
      }),
    });
    expect(tsCreateRes.status).toBe(201);
    const tsBody = await tsCreateRes.json();
    const ts = tsBody.timesheet || tsBody;
    createdIds.tsId = ts.id;
    expect(ts.status).toBe("PENDING_VERIFICATION");
    expect(Number(ts.total_regular_hours)).toBe(16);
    expect(Number(ts.total_overtime_hours)).toBe(2);
    expect(ts.workers?.length).toBe(1);
    expect(ts.workers[0].deployment_group_worker_id).toBeTruthy();

    // 3. Rejecting via /approve with status=REJECTED MUST NOT approve or create payroll/invoice outputs!
    const rejectViaApproveRes = await fetch(`${baseUrl}/manpower/group-timesheets/${createdIds.tsId}/approve`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "REJECTED", rejection_reason: "Check OT slip" }),
    });
    expect(rejectViaApproveRes.status).toBe(200);
    const rejectedTs = await rejectViaApproveRes.json();
    expect(rejectedTs.status).toBe("REJECTED");

    const prCountAfterReject = await prisma.payrollReadyRecord.count({ where: { group_timesheet_id: createdIds.tsId } });
    const invCountAfterReject = await prisma.invoiceReadyRecord.count({ where: { group_timesheet_id: createdIds.tsId } });
    expect(prCountAfterReject).toBe(0);
    expect(invCountAfterReject).toBe(0);

    // 4. Send back to PENDING_VERIFICATION then approve cleanly
    const resubmitRes = await fetch(`${baseUrl}/manpower/group-timesheets/${createdIds.tsId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: adminAuth },
      body: JSON.stringify({ status: "PENDING_VERIFICATION" }),
    });
    expect(resubmitRes.status).toBe(200);

    const approveRes = await fetch(`${baseUrl}/manpower/group-timesheets/${createdIds.tsId}/approve`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: mpMgr2Auth },
      body: JSON.stringify({ status: "APPROVED" }),
    });
    expect(approveRes.status).toBe(200);
    const approvedTs = await approveRes.json();
    expect(approvedTs.status).toBe("APPROVED");

    const prCountAfterApprove = await prisma.payrollReadyRecord.count({ where: { group_timesheet_id: createdIds.tsId } });
    const invRecsAfterApprove = await prisma.invoiceReadyRecord.findMany({ where: { group_timesheet_id: createdIds.tsId } });
    expect(prCountAfterApprove).toBe(1);
    expect(invRecsAfterApprove.length).toBe(1);
    expect(Number(invRecsAfterApprove[0].totalAmount || invRecsAfterApprove[0].total_billable_amount)).toBeGreaterThan(0);

    // 5. Client Sign-Off PDF endpoint returns 200 application/pdf
    const pdfRes = await fetch(`${baseUrl}/manpower/group-timesheets/${createdIds.tsId}/print-pdf`, {
      headers: { Authorization: adminAuth },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    // 6. Margin Analytics endpoint: full metrics for Admin, masked for Supervisor
    const adminMarginRes = await fetch(`${baseUrl}/manpower/analytics/margin`, {
      headers: { Authorization: adminAuth },
    });
    expect(adminMarginRes.status).toBe(200);
    const adminMargin = await adminMarginRes.json();
    expect(typeof adminMargin.summary.totalBilledExVat).toBe("number");
    expect(adminMargin.summary.totalBilledExVat).toBeGreaterThan(0);
    expect(typeof adminMargin.summary.totalLaborCost).toBe("number");
    expect(typeof adminMargin.summary.grossMarginAmount).toBe("number");

    const supMarginRes = await fetch(`${baseUrl}/manpower/analytics/margin`, {
      headers: { Authorization: supervisorAuth },
    });
    expect(supMarginRes.status).toBe(200);
    const supMargin = await supMarginRes.json();
    expect(supMargin.summary.totalBilledExVat).toBe("Restricted");
    expect(supMargin.summary.totalLaborCost).toBe("Restricted");
    expect(supMargin.summary.grossMarginAmount).toBe("Restricted");
    expect(typeof supMargin.summary.deploymentUtilizationPct).toBe("number");
  });
});
