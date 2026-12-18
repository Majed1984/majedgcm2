import { format } from "date-fns";
import { generateCode, getSystemSettings, isSameActor, logAudit, roundHalala } from "../../utils";
import { projectOperation } from "../../services/project-operation";
import { recalculateCosts } from "../../services/project-controls";
import { postInternalPlantRechargeGl } from "./fleet-accounting.service";

/**
 * Consolidated Monthly / Period Plant Timesheet Service (Wave F4)
 *
 * Mirrors Manpower's GroupTimesheet workflow:
 * 1. Aggregates unlinked daily EquipmentUsage records for (assignmentId, periodStart, periodEnd)
 *    including Work, OT, Standby, and 0-Bill Breakdown hours + Mob/Demob fees.
 * 2. Enforces Segregation of Duties (SoD) on approval: creator cannot self-approve.
 * 3. Atomically posts:
 *    - 1 consolidated ProjectCost + Project.actualCost increment + balanced GL (Dr 5010 / Cr 5090) for internal projects
 *    - 1 consolidated InvoiceReadyRecord (with 15% VAT) for commercial rentals or contracted T&M projects
 *    - Marks constituent daily EquipmentUsage logs APPROVED to prevent double-billing.
 */

export async function generateConsolidatedPlantTimesheet(
  tx: any,
  params: {
    code: string;
    assignmentId: string;
    periodStart: Date;
    periodEnd: Date;
    includeMobFee?: boolean;
    includeDemobFee?: boolean;
    clientSignedRef?: string | null;
    notes?: string | null;
    actorTag: string;
    actor: any;
  }
) {
  const assignment = await tx.equipmentAssignment.findUnique({
    where: { id: params.assignmentId },
    include: {
      equipment: true,
      project: { include: { contract: true } },
      client: true,
    },
  });
  if (!assignment) {
    throw Object.assign(new Error("Equipment assignment not found."), { statusCode: 404 });
  }

  const startDay = new Date(
    Date.UTC(params.periodStart.getUTCFullYear(), params.periodStart.getUTCMonth(), params.periodStart.getUTCDate(), 0, 0, 0, 0)
  );
  const endDay = new Date(
    Date.UTC(params.periodEnd.getUTCFullYear(), params.periodEnd.getUTCMonth(), params.periodEnd.getUTCDate(), 23, 59, 59, 999)
  );
  if (endDay < startDay) {
    throw Object.assign(new Error("periodEnd cannot be earlier than periodStart."), { statusCode: 400 });
  }

  // Pull unlinked, unapproved/non-rejected daily shift logs for this assignment (or matching equipment+project if legacy)
  const dailyLogs = await tx.equipmentUsage.findMany({
    where: {
      equipmentId: assignment.equipmentId,
      timesheetId: null,
      status: { in: ["DRAFT", "SUBMITTED"] },
      date: { gte: startDay, lte: endDay },
      OR: [
        { assignmentId: assignment.id },
        ...(assignment.assignmentType === "PROJECT" && assignment.projectId
          ? [{ assignmentId: null, projectId: assignment.projectId }]
          : [{ assignmentId: null, projectId: null }]),
      ],
    },
    orderBy: { date: "asc" },
  });

  if (dailyLogs.length === 0) {
    throw Object.assign(
      new Error(
        `No unlinked DRAFT/SUBMITTED shift usage logs found for assignment ${assignment.code} between ${format(startDay, "yyyy-MM-dd")} and ${format(endDay, "yyyy-MM-dd")}.`
      ),
      { statusCode: 400, code: "NO_ELIGIBLE_USAGE_LOGS" }
    );
  }

  let totalWorkingHours = 0;
  let totalOvertimeHours = 0;
  let totalStandbyHours = 0;
  let totalBreakdownHours = 0;
  let internalCostTotal = 0;
  let billableTotal = 0;

  for (const log of dailyLogs) {
    totalWorkingHours = roundHalala(totalWorkingHours + Number(log.hoursUsed || 0));
    totalOvertimeHours = roundHalala(totalOvertimeHours + Number(log.overtimeHours || 0));
    totalStandbyHours = roundHalala(totalStandbyHours + Number(log.standbyHours || 0));
    totalBreakdownHours = roundHalala(totalBreakdownHours + Number(log.breakdownHours || 0));

    const logInternal =
      Number(log.internalCostAmount || 0) > 0 ? Number(log.internalCostAmount) : Number(log.cost || 0);
    const logBillable =
      Number(log.billableAmount || 0) > 0 ? Number(log.billableAmount) : Number(log.cost || 0);
    internalCostTotal = roundHalala(internalCostTotal + logInternal);
    billableTotal = roundHalala(billableTotal + logBillable);
  }

  const mobFeeAmount = params.includeMobFee ? roundHalala(Number(assignment.mobFee || 0)) : 0;
  const demobFeeAmount = params.includeDemobFee ? roundHalala(Number(assignment.demobFee || 0)) : 0;
  if (mobFeeAmount>0 || demobFeeAmount>0) {
    const billed = await tx.equipmentTimesheet.findFirst({where:{
      assignmentId:assignment.id,status:{not:"REJECTED"},OR:[
        ...(mobFeeAmount>0 ? [{mobFeeAmount:{gt:0}}]:[]),
        ...(demobFeeAmount>0 ? [{demobFeeAmount:{gt:0}}]:[]),
      ],
    }});
    if (billed) throw Object.assign(new Error("A selected transport fee is already billed on "+billed.code),{statusCode:409});
  }
  const finalBillableTotal = roundHalala(billableTotal + mobFeeAmount + demobFeeAmount);

  const timesheet = await tx.equipmentTimesheet.create({
    data: {
      code: params.code,
      assignmentId: assignment.id,
      equipmentId: assignment.equipmentId,
      projectId: assignment.projectId || null,
      clientId: assignment.clientId || assignment.project?.contract?.clientId || null,
      periodStart: startDay,
      periodEnd: endDay,
      totalWorkingHours,
      totalOvertimeHours,
      totalStandbyHours,
      totalBreakdownHours,
      mobFeeAmount,
      demobFeeAmount,
      internalCostTotal,
      billableTotal: finalBillableTotal,
      clientSignedRef: params.clientSignedRef ? String(params.clientSignedRef).trim() : null,
      status: "SUBMITTED",
      createdBy: params.actorTag,
      notes: params.notes ? String(params.notes).trim() : null,
    },
    include: {
      equipment: { select: { id: true, code: true, name: true, type: true } },
      assignment: { select: { id: true, code: true, assignmentType: true } },
      project: { select: { id: true, code: true, title: true } },
      client: { select: { id: true, code: true, name: true } },
    },
  });

  // Link all constituent daily logs to this consolidated timesheet
  await tx.equipmentUsage.updateMany({
    where: { id: { in: dailyLogs.map((l: any) => l.id) } },
    data: { timesheetId: timesheet.id },
  });

  await logAudit(
    "CREATE",
    "EquipmentTimesheet",
    timesheet.id,
    `Consolidated ${dailyLogs.length} shift logs into Plant Timesheet ${timesheet.code} for ${assignment.equipment.code} (${totalWorkingHours}h work / ${totalOvertimeHours}h OT / ${totalStandbyHours}h stby / ${totalBreakdownHours}h bkdwn)`,
    params.actor,
    tx
  );

  return { timesheet, linkedUsageCount: dailyLogs.length };
}

export async function decideConsolidatedPlantTimesheet(
  tx: any,
  params: {
    timesheetId: string;
    decision: "APPROVED" | "REJECTED";
    clientSignedRef?: string | null;
    notes?: string | null;
    user: any;
    role: string;
    actorTag: string;
    vatRate: number;
    generateIrrCode: (txClient: any) => Promise<string>;
  }
) {
  const ts = await tx.equipmentTimesheet.findUnique({
    where: { id: params.timesheetId },
    include: {
      equipment: true,
      assignment: true,
      project: { include: { contract: true } },
      client: true,
      usages: true,
    },
  });
  if (!ts) {
    throw Object.assign(new Error("Consolidated plant timesheet not found."), { statusCode: 404 });
  }
  if (!["DRAFT", "SUBMITTED"].includes(ts.status)) {
    throw Object.assign(
      new Error(`Plant timesheet ${ts.code} is already ${ts.status} and cannot be modified.`),
      { statusCode: 400, code: "INVALID_TIMESHEET_STATE" }
    );
  }

  // Strict Segregation of Duties on APPROVAL (creator cannot self-approve)
  if (params.decision === "APPROVED" && isSameActor(ts.createdBy, params.user, params.role)) {
    throw Object.assign(
      new Error(
        `Segregation of Duties violation: Creator of Plant Timesheet ${ts.code} cannot self-approve their own billing consolidation.`
      ),
      { statusCode: 403, code: "SOD_VIOLATION" }
    );
  }

  if (params.decision === "REJECTED") {
    // Unlink daily logs so site engineers can correct and re-consolidate
    await tx.equipmentUsage.updateMany({
      where: { timesheetId: ts.id },
      data: { timesheetId: null },
    });
    const rejected = await tx.equipmentTimesheet.update({
      where: { id: ts.id },
      data: {
        status: "REJECTED",
        approvedBy: params.actorTag,
        approvedAt: new Date(),
        notes: params.notes !== undefined ? String(params.notes || "").trim() || null : ts.notes,
      },
      include: {
        equipment: { select: { id: true, code: true, name: true, type: true } },
        assignment: { select: { id: true, code: true, assignmentType: true } },
        project: { select: { id: true, code: true, title: true } },
        client: { select: { id: true, code: true, name: true } },
      },
    });
    await logAudit("UPDATE", "EquipmentTimesheet", ts.id, `Rejected Plant Timesheet ${ts.code}`, params.user || params.role, tx);
    return { timesheet: rejected, projectCostPosted: false, invoiceReadyCreated: false, journalPosted: false };
  }

  // APPROVAL PATH
  const sourceKey = `FLEET-TS-${ts.id}`;
  const vatRate = Number(params.vatRate ?? 0.15);
  const periodLabel = `${format(new Date(ts.periodStart), "yyyy-MM-dd")} to ${format(new Date(ts.periodEnd), "yyyy-MM-dd")}`;

  let projectCostId: string | null = ts.projectCostId || null;
  let invoiceReadyRecordId: string | null = ts.invoiceReadyRecordId || null;
  let journalEntryId: string | null = ts.journalEntryId || null;
  let projectCostPosted = false;
  let invoiceReadyCreated = false;
  let journalPosted = false;

  // 1. Lock all constituent daily logs as APPROVED so single-log approval cannot double-post
  await tx.equipmentUsage.updateMany({
    where: { timesheetId: ts.id },
    data: { status: "APPROVED" },
  });

  // 2. Internal Project: 1 consolidated ProjectCost + 1 balanced GL (Dr 5010 / Cr 5090)
  if (ts.projectId && ts.internalCostTotal > 0) {
    const existingCost = await tx.projectCost.findFirst({ where: { sourceKey } });
    if (!existingCost) {
      const pcCode = await generateCode("PC", "projects", undefined, tx);
      const totalLoggedHrs = roundHalala(ts.totalWorkingHours + ts.totalOvertimeHours + ts.totalStandbyHours);
      const createdPc = await projectOperation(tx, "projectCost", "create", {
        data: {
          code: pcCode,
          projectId: ts.projectId,
          category: "Equipment",
          description: `Consolidated Plant Timesheet ${ts.code}: ${ts.equipment.name} (${ts.equipment.code}) — ${periodLabel} (${ts.totalWorkingHours}h work, ${ts.totalOvertimeHours}h OT, ${ts.totalStandbyHours}h standby)`,
          quantity: totalLoggedHrs > 0 ? totalLoggedHrs : 1,
          unit: "hr",
          unitCost: totalLoggedHrs > 0 ? roundHalala(ts.internalCostTotal / totalLoggedHrs) : ts.internalCostTotal,
          estimatedCost: 0,
          actualCost: ts.internalCostTotal,
          supplier: "Internal Fleet Division",
          reference: ts.code,
          sourceModule: "FLEET",
          sourceKey,
          notes: ts.clientSignedRef ? `Signed Ref: ${ts.clientSignedRef}` : null,
        },
      });
      await recalculateCosts(tx, ts.projectId);
      projectCostId = createdPc.id;
      projectCostPosted = true;
    }

    const jv = await postInternalPlantRechargeGl(tx, {
      timesheetId: ts.id,
      timesheetCode: ts.code,
      equipmentCode: ts.equipment.code,
      projectCode: ts.project?.code || ts.projectId,
      amount: ts.internalCostTotal,
      entryDate: new Date(ts.periodEnd),
      actor: params.user || params.role,
    });
    if (jv) {
      journalEntryId = jv.id;
      journalPosted = true;
    }
  }

  // 3. Billing: 1 consolidated InvoiceReadyRecord (Commercial Rental OR Contracted Project)
  const resolvedClientId =
    ts.assignment.assignmentType === "RENTAL"
      ? ts.assignment.clientId || ts.clientId
      : ts.project?.contract?.clientId || null;
  const resolvedContractId =
    ts.assignment.assignmentType === "PROJECT"
      ? ts.project?.contractId || ts.assignment.contractId || null
      : ts.assignment.contractId || null;

  const suppressProjectTmBilling =
    ts.assignment.assignmentType === "PROJECT" &&
    ts.project &&
    ["LUMP_SUM_IPC", "UNIT_RATE_BOQ", "COST_PLUS"].includes(String((ts.project as any).billingModel || "").toUpperCase());

  if (resolvedClientId && ts.billableTotal > 0 && !suppressProjectTmBilling) {
    const existingIrr = await tx.invoiceReadyRecord.findFirst({ where: { source_key: sourceKey } });
    if (!existingIrr) {
      const irrCode = await params.generateIrrCode(tx);
      const billingAmount = roundHalala(ts.billableTotal);
      const vatAmount = roundHalala(billingAmount * vatRate);
      const totalAmount = roundHalala(billingAmount + vatAmount);
      const feeSuffix =
        ts.mobFeeAmount > 0 || ts.demobFeeAmount > 0
          ? ` + Mob/Demob SAR ${roundHalala(ts.mobFeeAmount + ts.demobFeeAmount).toFixed(2)}`
          : "";

      const createdIrr = await tx.invoiceReadyRecord.create({
        data: {
          code: irrCode,
          sourceModule: "equipment",
          sourceType: ts.assignment.assignmentType === "RENTAL" ? "fleet_rental_timesheet" : "fleet_project_timesheet",
          source_module: "EQUIPMENT",
          source_type: ts.assignment.assignmentType === "RENTAL" ? "FLEET_RENTAL" : "FLEET_USAGE",
          source_key: sourceKey,
          clientId: resolvedClientId,
          client_id: resolvedClientId,
          contractId: resolvedContractId,
          contract_id: resolvedContractId,
          projectId: ts.projectId || null,
          project_id: ts.projectId || null,
          period_start: ts.periodStart,
          period_end: ts.periodEnd,
          total_billable_hours: roundHalala(ts.totalWorkingHours + ts.totalOvertimeHours + ts.totalStandbyHours),
          description: `Consolidated Plant Timesheet ${ts.code} (${ts.equipment.code} ${ts.equipment.name}) — ${periodLabel}${feeSuffix}`,
          amount: billingAmount,
          billing_amount: billingAmount,
          total_billable_amount: billingAmount,
          total_billing: billingAmount,
          vatAmount,
          totalAmount,
          status: "PENDING",
          createdBy: "SYSTEM",
        },
      });
      invoiceReadyRecordId = createdIrr.id;
      invoiceReadyCreated = true;
    }
  }

  const updated = await tx.equipmentTimesheet.update({
    where: { id: ts.id },
    data: {
      status: "APPROVED",
      approvedBy: params.actorTag,
      approvedAt: new Date(),
      clientSignedRef:
        params.clientSignedRef !== undefined
          ? String(params.clientSignedRef || "").trim() || null
          : ts.clientSignedRef,
      notes: params.notes !== undefined ? String(params.notes || "").trim() || null : ts.notes,
      projectCostId,
      invoiceReadyRecordId,
      journalEntryId,
    },
    include: {
      equipment: { select: { id: true, code: true, name: true, type: true } },
      assignment: { select: { id: true, code: true, assignmentType: true } },
      project: { select: { id: true, code: true, title: true } },
      client: { select: { id: true, code: true, name: true } },
    },
  });

  await logAudit(
    "APPROVE",
    "EquipmentTimesheet",
    updated.id,
    `Approved Plant Timesheet ${updated.code} (Internal Cost SAR ${updated.internalCostTotal.toFixed(2)}, Billable SAR ${updated.billableTotal.toFixed(2)})`,
    params.user || params.role,
    tx
  );

  return {
    timesheet: updated,
    projectCostPosted,
    invoiceReadyCreated,
    journalPosted,
  };
}
