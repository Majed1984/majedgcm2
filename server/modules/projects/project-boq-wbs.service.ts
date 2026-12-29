import {restrictedDeletes} from '../../services/restricted-deletes';
import { grossWorkTotal } from "../../services/project-claim-totals";
import { format } from "date-fns";
import {
  generateCode,
  roundHalala,
  logAudit,
  escapeHtml,
  isSameActor,
  withSerializableTransaction,
  shouldMask,
  hasPermission,
} from "../../utils";
import { lockProject, projectFault, finiteNumber, recalculateCosts } from "../../services/project-controls";
import { createProjectClaimInTransaction } from "../../services/project-claims";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { normalizeProjectCostCategory, PROJECT_COST_CATEGORIES } from "./project-cost-control.service";

/**
 * Project BOQ, Measurement Valuation & 3-Dimensional Variation Order Service (Wave P4)
 */

const STAGE_EST_COLUMN_MAP: Record<string, string> = {
  MATERIALS: "estMaterials",
  MANPOWER: "estManpower",
  EQUIPMENT: "estEquipment",
  SUBCONTRACTOR: "estSubcontractor",
  TRANSPORTATION: "estTransportation",
  OVERHEAD: "estOverhead",
  OTHER: "estOtherCosts",
};

const ACTIVE_RESERVATION_STATUSES = ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"];

/**
 * Single source of truth for BoqItem.certifiedQty: approved daily-progress entries plus
 * direct BoQ measurements that are certified (CERTIFIED, or INVOICED once linked to an IPC).
 * DRAFT measurements never contribute.
 */
export async function computeBoqCertifiedQty(tx: any, projectId: string, boqItemId: string): Promise<number> {
  const [approvedEntries, directMeasuredAgg] = await Promise.all([
    tx.progressMeasurementEntry.findMany({
      where: { projectId, boqItemId, status: { in: ["APPROVED", "ADJUSTMENT"] } },
    }),
    tx.boqMeasurement.aggregate({
      where: { projectId, boqItemId, status: { in: ["CERTIFIED", "INVOICED"] } },
      _sum: { currentQty: true },
    }),
  ]);
  const entryCum = approvedEntries.reduce((s: number, e: any) => s + Number(e.approvedQty || 0), 0);
  return roundHalala(Math.max(0, entryCum + Number(directMeasuredAgg._sum?.currentQty || 0)));
}

export async function listProjectBoq(db: any, projectId: string) {
  const items = await db.boqItem.findMany({
    where: { projectId },
    include: {
      stage: { select: { id: true, code: true, name: true } },
      measurements: {
        orderBy: { measurementDate: "desc" },
        take: 10,
      },
    },
    orderBy: [{ section: "asc" }, { itemNo: "asc" }, { createdAt: "asc" }],
  });

  const pending = await db.boqMeasurement.findMany({
    where:{projectId,status:"DRAFT"},orderBy:{measurementDate:"asc"},
    select:{id:true,code:true,boqItemId:true,currentQty:true}
  });
  const drafts = new Map<string,any[]>();
  for (const row of pending) {
    if (!drafts.has(row.boqItemId)) drafts.set(row.boqItemId,[]);
    drafts.get(row.boqItemId)!.push(row);
  }
  let totalContractAmount = 0;
  let totalMeasuredValue = 0;
  let totalCertifiedValue = 0;
  let totalEstimatedCost = 0;

  const enriched = items.map((item: any) => {
    const measuredValue = roundHalala(Number(item.measuredQty || 0) * Number(item.unitRate || 0));
    const certifiedValue = roundHalala(Number(item.certifiedQty || 0) * Number(item.unitRate || 0));
    const estCost = roundHalala(Number(item.contractQty || 0) * Number(item.estimatedUnitCost || 0));
    const completionPct =
      Number(item.contractQty || 0) > 0
        ? roundHalala(Math.min(100, (Number(item.certifiedQty || 0) / Number(item.contractQty)) * 100))
        : 0;

    totalContractAmount += Number(item.contractAmount || 0);
    totalMeasuredValue += measuredValue;
    totalCertifiedValue += certifiedValue;
    totalEstimatedCost += estCost;

    return {
      ...item,
      pendingMeasurements:drafts.get(item.id) || [],
      measuredValue,
      certifiedValue,
      estimatedCostTotal: estCost,
      completionPct,
    };
  });

  const boqProgressPct =
    totalContractAmount > 0 ? roundHalala(Math.min(100, (totalCertifiedValue / totalContractAmount) * 100)) : 0;

  return {
    items: enriched,
    summary: {
      itemCount: enriched.length,
      totalContractAmount: roundHalala(totalContractAmount),
      totalMeasuredValue: roundHalala(totalMeasuredValue),
      totalCertifiedValue: roundHalala(totalCertifiedValue),
      totalEstimatedCost: roundHalala(totalEstimatedCost),
      boqProgressPct,
    },
  };
}

export async function createBoqItem(db: any, projectId: string, body: any, actor: any) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Project financial BOQ edits are restricted for this role.", 403);
  }
  const itemNo = String(body.itemNo || "").trim();
  const description = String(body.description || "").trim();
  if (!itemNo || !description) {
    throw projectFault("BOQ itemNo and description are required.", 400);
  }
  const section = String(body.section || "General").trim() || "General";
  const unit = String(body.unit || "LS").trim() || "LS";
  const contractQty = finiteNumber(body.contractQty ?? 1, "contractQty");
  if (contractQty <= 0) throw projectFault("contractQty must be greater than zero.", 400);
  const unitRate = finiteNumber(body.unitRate ?? 0, "unitRate");
  const estimatedUnitCost = finiteNumber(body.estimatedUnitCost ?? 0, "estimatedUnitCost");
  const costCode = normalizeProjectCostCategory(body.costCode || "MATERIALS");
  const contractAmount = roundHalala(contractQty * unitRate);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    let stageId: string | null = null;
    if (body.stageId) {
      const stg = await tx.stage.findUnique({
        where: { id: String(body.stageId) },
        include: { milestone: true },
      });
      if (!stg || stg.milestone?.projectId !== projectId) {
        throw projectFault("Target stage does not belong to this project.", 400);
      }
      stageId = stg.id;
    }

    const code = await generateCode("BOQ", "projects", undefined, tx);
    const created = await tx.boqItem.create({
      data: {
        code,
        projectId,
        stageId,
        section,
        itemNo,
        description,
        unit,
        contractQty,
        unitRate,
        contractAmount,
        costCode,
        estimatedUnitCost,
        notes: body.notes ? String(body.notes).trim() : null,
      },
      include: { stage: { select: { id: true, code: true, name: true } } },
    });

    await logAudit(
      "CREATE",
      "BoqItem",
      created.id,
      `Added BOQ item ${created.itemNo} (${created.code}): ${created.description} (${contractQty} ${unit} @ SAR ${unitRate.toFixed(2)} = SAR ${contractAmount.toFixed(2)})`,
      actor,
      tx
    );
    return created;
  });
}

export async function updateBoqItem(projectId: string, itemId: string, body: any, actor: any) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Project financial BOQ edits are restricted for this role.", 403);
  }
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const existing = await tx.boqItem.findFirst({ where: { id: itemId, projectId } });
    if (!existing) throw projectFault("BOQ item not found on this project.", 404);

    const nextQty =
      body.contractQty !== undefined ? finiteNumber(body.contractQty, "contractQty") : existing.contractQty;
    if (nextQty <= 0) throw projectFault("contractQty must be greater than zero.", 400);
    const nextRate =
      body.unitRate !== undefined ? finiteNumber(body.unitRate, "unitRate") : existing.unitRate;
    const nextEstCost =
      body.estimatedUnitCost !== undefined
        ? finiteNumber(body.estimatedUnitCost, "estimatedUnitCost")
        : existing.estimatedUnitCost;

    const reservedAgg = await tx.claimQuantityReservation.aggregate({
      where: { boqItemId: existing.id, status: { in: ACTIVE_RESERVATION_STATUSES } },
      _sum: { reservedQty: true },
    });
    const reservedQty = roundHalala(Number(reservedAgg._sum?.reservedQty || 0));
    const certifiedQty = Number(existing.certifiedQty || 0);
    if (body.unitRate !== undefined && Math.abs(nextRate - Number(existing.unitRate || 0)) > 1e-9 && (certifiedQty > 0 || reservedQty > 0)) {
      throw projectFault("Rate is locked once quantity is certified or reserved; use an approved variation order.", 409);
    }
    const qtyFloor = Math.max(certifiedQty, reservedQty);
    if (nextQty < qtyFloor - 1e-6) {
      throw projectFault(
        `contractQty (${nextQty}) cannot be below the certified or reserved quantity (${qtyFloor}).`,
        409
      );
    }

    let stageId = existing.stageId;
    if (body.stageId !== undefined) {
      if (!body.stageId) {
        stageId = null;
      } else {
        const stg = await tx.stage.findUnique({
          where: { id: String(body.stageId) },
          include: { milestone: true },
        });
        if (!stg || stg.milestone?.projectId !== projectId) {
          throw projectFault("Target stage does not belong to this project.", 400);
        }
        stageId = stg.id;
      }
    }

    const updated = await tx.boqItem.update({
      where: { id: existing.id },
      data: {
        section: body.section !== undefined ? String(body.section).trim() || "General" : undefined,
        itemNo: body.itemNo !== undefined ? String(body.itemNo).trim() : undefined,
        description: body.description !== undefined ? String(body.description).trim() : undefined,
        unit: body.unit !== undefined ? String(body.unit).trim() || "LS" : undefined,
        stageId,
        contractQty: nextQty,
        unitRate: nextRate,
        contractAmount: roundHalala(nextQty * nextRate),
        costCode: body.costCode !== undefined ? normalizeProjectCostCategory(body.costCode) : undefined,
        estimatedUnitCost: nextEstCost,
        notes: body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : undefined,
      },
      include: { stage: { select: { id: true, code: true, name: true } } },
    });

    await logAudit("UPDATE", "BoqItem", updated.id, `Updated BOQ item ${updated.itemNo} (${updated.code}).`, actor, tx);
    return updated;
  });
}

export async function deleteBoqItem(projectId: string, itemId: string, actor: any) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Project financial BOQ edits are restricted for this role.", 403);
  }
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const existing = await tx.boqItem.findFirst({ where: { id: itemId, projectId } });
    if (!existing) throw projectFault("BOQ item not found on this project.", 404);
    if (Number(existing.certifiedQty || 0) > 0) {
      throw projectFault("Cannot delete a BOQ item that already has certified quantities.", 409);
    }
    await restrictedDeletes.boq(tx,existing.id);
    await logAudit("DELETE", "BoqItem", existing.id, `Deleted BOQ item ${existing.itemNo} (${existing.code}).`, actor, tx);
    return { success: true };
  });
}

export async function recordBoqMeasurement(projectId: string, boqItemId: string, body: any, actor: any) {
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const item = await tx.boqItem.findFirst({ where: { id: boqItemId, projectId } });
    if (!item) throw projectFault("BOQ item not found on this project.", 404);

    // Certify an existing DRAFT measurement (maker-checker): no new quantity is recorded.
    if (body.certifyMeasurementId) {
      if (!hasPermission(actor?.role, "projects", "approve")) {
        throw projectFault("Project approval permission required to certify BOQ measurements.", 403);
      }
      const draft = await tx.boqMeasurement.findFirst({
        where: { id: String(body.certifyMeasurementId), projectId, boqItemId: item.id },
      });
      if (!draft) throw projectFault("BOQ measurement not found on this item.", 404);
      if (draft.status !== "DRAFT") throw projectFault(`Measurement ${draft.code} is already ${draft.status}.`, 409);
      if (isSameActor(draft.measuredBy, actor, String(actor?.role || ""))) {
        throw projectFault("Segregation of Duties: the measurer cannot certify their own BOQ measurement.", 403);
      }
      const claimedDraft = await tx.boqMeasurement.updateMany({
        where: { id: draft.id, status: "DRAFT" },
        data: { status: "CERTIFIED" },
      });
      if (claimedDraft.count !== 1) throw projectFault("Measurement was certified concurrently.", 409);
      const certifiedAfter = await computeBoqCertifiedQty(tx, projectId, item.id);
      if (certifiedAfter > Number(item.contractQty || 0) + 1e-6) {
        throw projectFault(
          `Certified quantity (${certifiedAfter}) would exceed BOQ contract quantity (${item.contractQty}).`,
          409
        );
      }
      const certifiedItem = await tx.boqItem.update({ where: { id: item.id }, data: { certifiedQty: certifiedAfter } });
      await logAudit("APPROVE", "BoqMeasurement", draft.id, `Certified BOQ measurement ${draft.code} on ${item.itemNo}.`, actor, tx);
      return { measurement: { ...draft, status: "CERTIFIED" }, boqItem: certifiedItem };
    }

    const prevQty = Number(item.measuredQty || 0);
    let currentQty = 0;
    let cumulativeQty = prevQty;

    if (body.cumulativeQty !== undefined && body.cumulativeQty !== null && body.cumulativeQty !== "") {
      cumulativeQty = finiteNumber(body.cumulativeQty, "cumulativeQty");
      if (cumulativeQty < prevQty - 1e-6) {
        throw projectFault(
          `Cumulative measured quantity (${cumulativeQty}) cannot roll back below previous measured quantity (${prevQty}).`,
          400
        );
      }
      currentQty = roundHalala(cumulativeQty - prevQty);
    } else if (body.currentQty !== undefined && body.currentQty !== null && body.currentQty !== "") {
      currentQty = finiteNumber(body.currentQty, "currentQty");
      cumulativeQty = roundHalala(prevQty + currentQty);
    } else {
      throw projectFault("Provide either currentQty or cumulativeQty for BOQ measurement.", 400);
    }

    if (currentQty <= 0) {
      throw projectFault("Measured incremental quantity must be greater than zero.", 400);
    }

    const status = String(body.status || "CERTIFIED").trim().toUpperCase();
    if (!["DRAFT", "CERTIFIED"].includes(status)) {
      throw projectFault("Measurement status must be DRAFT or CERTIFIED.", 400);
    }
    if (status === "CERTIFIED" && !hasPermission(actor?.role, "projects", "approve")) {
      throw projectFault("Project approval permission required to certify BOQ measurements directly; record a DRAFT instead.", 403);
    }

    const measuredAmount = roundHalala(currentQty * Number(item.unitRate || 0));
    const code = await generateCode("BOQM", "projects", undefined, tx);
    const measurementDate = body.measurementDate ? new Date(body.measurementDate) : new Date();
    if (Number.isNaN(measurementDate.getTime())) {
      throw projectFault("Invalid measurementDate.", 400);
    }

    const measurement = await tx.boqMeasurement.create({
      data: {
        code,
        boqItemId: item.id,
        projectId,
        measurementDate,
        previousQty: prevQty,
        currentQty,
        cumulativeQty,
        measuredAmount,
        status,
        measuredBy: actor?.name || actor?.email || actor?.role || "Engineer",
        notes: body.notes ? String(body.notes).trim() : null,
      },
    });

    const certifiedAfter = await computeBoqCertifiedQty(tx, projectId, item.id);
    if (status === "CERTIFIED" && certifiedAfter > Number(item.contractQty || 0) + 1e-6) {
      throw projectFault(
        `Certified quantity (${certifiedAfter}) would exceed BOQ contract quantity (${item.contractQty}).`,
        409
      );
    }
    const updatedItem = await tx.boqItem.update({
      where: { id: item.id },
      data: {
        measuredQty: cumulativeQty,
        ...(status === "CERTIFIED" ? { certifiedQty: certifiedAfter } : {}),
      },
    });

    await logAudit(
      "CREATE",
      "BoqMeasurement",
      measurement.id,
      `Recorded BOQ measurement ${measurement.code} on ${item.itemNo}: +${currentQty} ${item.unit} (Cumulative: ${cumulativeQty} ${item.unit}, Value: SAR ${measuredAmount.toFixed(2)})`,
      actor,
      tx
    );

    return { measurement, boqItem: updatedItem };
  });
}

export async function generateIpcFromBoq(
  db: any,
  projectId: string,
  body: any,
  actor: any,
  idempotencyKey?: string
) {
  return withSerializableTransaction(async tx => {
    await lockProject(tx, projectId);
    const items = await tx.boqItem.findMany({ where: { projectId } });
    if (!items.length) {
      throw projectFault("No BOQ items exist on this project to value an IPC.", 400);
    }
    const certifiedCumulative = roundHalala(
      items.reduce((s: number, it: any) => s + Number(it.certifiedQty || 0) * Number(it.unitRate || 0), 0)
    );
    if (certifiedCumulative <= 0) {
      throw projectFault("Record and certify BOQ measured quantities before generating a BOQ-valued IPC.", 400);
    }

    // Snapshot existing claims so an idempotent replay (claim already existed) can be detected exactly,
    // without relying on clocks.
    const preexistingClaimIds = new Set<string>(
      (await tx.invoiceRequest.findMany({ where: { projectId }, select: { id: true } })).map((r: any) => r.id)
    );

    const claim = await createProjectClaimInTransaction(
      tx,
      projectId,
      {
        requestType: "PROGRESS_BILLING",
        cumulativeWorkVal: certifiedCumulative,
        ...(body.retentionRate !== undefined ? { retentionRate: Number(body.retentionRate) } : {}),
        ...(body.retentionOverrideReason !== undefined ? { retentionOverrideReason: body.retentionOverrideReason } : {}),
        advanceDeducted: body.advanceDeducted !== undefined ? Number(body.advanceDeducted) : 0,
        description:
          body.description ||
          `BOQ-Measured Interim Payment Certificate (Certified Cumulative: SAR ${certifiedCumulative.toLocaleString()})`,
      },
      actor,
      true,
      idempotencyKey
    );

    if (claim.status !== "PENDING") throw projectFault("This IPC has already been reviewed.",409);
    if (preexistingClaimIds.has(claim.id)) {
      // Idempotent replay: the claim was fixed at its original creation. Measurements certified since then
      // belong to a later IPC, so nothing is linked here.
      return { claim, certifiedCumulative: roundHalala(Number(claim.cumulativeWorkVal ?? certifiedCumulative)), replayed: true };
    }
    // Link certified uninvoiced BOQ measurements to this newly generated IPC
    await tx.boqMeasurement.updateMany({
      where: { projectId, status: "CERTIFIED", invoiceRequestId: null },
      data: { invoiceRequestId: claim.id, status: "INVOICED" },
    });

    return { claim, certifiedCumulative };
  }, {dbClient:db});
}

/**
 * Wave P4: 3-Dimensional Variation Order Approval (Contract Value + Project/Stage Budget + EOT Schedule)
 */
export async function approveVariationOrder3D(projectId: string, amdId: string, actor: any) {
  return withSerializableTransaction(async (tx) => {
    const project = await lockProject(tx, projectId);
    const amendment = await tx.projectAmendment.findUnique({ where: { id: amdId } });
    if (!amendment || amendment.projectId !== projectId) {
      throw projectFault("Variation Order not found on this project.", 404);
    }
    if (amendment.status !== "PENDING") {
      throw projectFault(`Variation Order ${amendment.code} is already ${amendment.status}.`, 400);
    }

    // Segregation of Duties check
    const creationAudit = await tx.auditLog.findFirst({
      where: { entity: "ProjectAmendment", entityId: amendment.id, action: "CREATE" },
      orderBy: { createdAt: "asc" },
    });
    const creatorMarker = creationAudit?.details ? String(creationAudit.details).match(/\[User: (.*?)\]/) : null;
    if (!creationAudit || !creatorMarker || !creatorMarker[1].trim()) {
      throw projectFault("Cannot verify who raised this variation order.", 409);
    }
    if (isSameActor(creationAudit.details, actor, typeof actor === "string" ? actor : String(actor?.role || ""))) {
      throw projectFault(
        "Segregation of Duties violation: The submitter of a Variation Order cannot self-approve it.",
        403
      );
    }

    const claimed = await tx.projectAmendment.updateMany({
      where: { id: amendment.id, status: "PENDING" },
      data: {
        status: "APPROVED",
        approvedBy: actor?.name || actor?.email || actor?.role || "Approver",
      },
    });
    if (claimed.count !== 1) {
      throw projectFault("Variation Order was reviewed concurrently.", 409);
    }

    await AccountingAutomationService.assertAccountingPeriodOpen(new Date(), tx);

    // Dimension 1: Commercial Contract Value
    const valueDelta = roundHalala(Number(amendment.valueChange || 0));
    const certified = await tx.invoiceRequest.findMany({
      where: { projectId, status: { in: ["APPROVED", "INVOICED"] } },
    });
    const certifiedFloor = certified.reduce((floor:number,row:any)=>Math.max(floor,row.cumulativeWorkVal),grossWorkTotal(certified));
    const newContractValue = roundHalala(Number(project.contractValue || 0) + valueDelta);
    if (valueDelta < 0 && newContractValue < certifiedFloor - 0.001) {
      throw projectFault(
        `Deduction would reduce Project Contract Value (SAR ${newContractValue.toFixed(2)}) below already certified work (SAR ${certifiedFloor.toFixed(2)}).`,
        409
      );
    }
    if (newContractValue < 0) {
      throw projectFault("Variation Order cannot reduce Project Contract Value below zero.", 400);
    }

    if (project.contractId && valueDelta !== 0) {
      const linkedContract = await tx.contract.findUnique({ where: { id: project.contractId } });
      if (linkedContract) {
        const nextMasterContractVal = roundHalala(Number(linkedContract.value || 0) + valueDelta);
        if (nextMasterContractVal < 0) {
          throw projectFault("Variation Order cannot reduce master Contract value below zero.", 400);
        }
        await tx.contract.update({
          where: { id: linkedContract.id },
          data: { value: nextMasterContractVal },
        });
      }
    }

    // Dimension 2: Budget Revision (Project.estimatedCost + optional Stage.est*)
    const budgetDelta = roundHalala(Number(amendment.budgetChange || 0));
    const nextEstimatedCost = roundHalala(Number(project.estimatedCost || 0) + budgetDelta);
    if (nextEstimatedCost < 0) {
      throw projectFault("Budget revision cannot reduce Project estimatedCost below zero.", 400);
    }

    if (amendment.targetStageId) {
      const targetStage = await tx.stage.findUnique({
        where: { id: amendment.targetStageId },
        include: { milestone: true },
      });
      if (!targetStage || targetStage.milestone?.projectId !== projectId) {
        throw projectFault("Variation Order target stage was not found on this project.", 404);
      }
      const cat = normalizeProjectCostCategory(amendment.budgetCategory || "OTHER");
      const col = STAGE_EST_COLUMN_MAP[cat] || "estOtherCosts";
      const currentBucketVal = Number((targetStage as any)[col] || 0);
      const nextBucketVal = roundHalala(currentBucketVal + budgetDelta);
      if (budgetDelta !== 0 && nextBucketVal < 0) {
        throw projectFault(
          `Budget change would make stage ${cat} budget negative (${currentBucketVal} ${budgetDelta >= 0 ? "+" : ""}${budgetDelta}).`,
          409
        );
      }
      if (budgetDelta !== 0) {
        await tx.stage.update({
          where: { id: targetStage.id },
          data: { [col]: nextBucketVal },
        });
      }
    }

    // Dimension 3: Schedule Extension of Time (EOT)
    const eotDays = Number(amendment.timeExtensionDays || 0);
    let nextTargetEndDate = project.targetEndDate;
    if (eotDays !== 0 && project.targetEndDate) {
      const baseDate = new Date(`${project.targetEndDate}T00:00:00Z`);
      if (!Number.isNaN(baseDate.getTime())) {
        baseDate.setUTCDate(baseDate.getUTCDate() + eotDays);
        nextTargetEndDate = baseDate.toISOString().slice(0, 10);
      }
    }

    const updatedProject = await tx.project.update({
      where: { id: projectId },
      data: {
        contractValue: newContractValue,
        estimatedCost: nextEstimatedCost,
        ...(nextTargetEndDate !== project.targetEndDate ? { targetEndDate: nextTargetEndDate } : {}),
      },
    });

    await recalculateCosts(tx, projectId);

    const updatedAmendment = await tx.projectAmendment.findUnique({ where: { id: amendment.id } });
    await logAudit(
      "APPROVE",
      "ProjectAmendment",
      amendment.id,
      `Approved 3D Variation Order ${amendment.code}: Contract Δ SAR ${valueDelta.toFixed(2)}, Budget Δ SAR ${budgetDelta.toFixed(2)}, EOT ${eotDays >= 0 ? "+" : ""}${eotDays}d`,
      actor,
      tx
    );

    return {
      amendment: updatedAmendment,
      project: updatedProject,
      appliedImpacts: {
        valueChange: valueDelta,
        budgetChange: budgetDelta,
        timeExtensionDays: eotDays,
        newContractValue,
        newEstimatedCost: nextEstimatedCost,
        newTargetEndDate: nextTargetEndDate,
      },
    };
  });
}

export function renderVariationOrderPdfHtml(project: any, amendment: any, masked: boolean): string {
  const fmtMoney = (v: number) =>
    masked ? "Restricted" : `SAR ${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const valueDelta = Number(amendment.valueChange || 0);
  const budgetDelta = Number(amendment.budgetChange || 0);
  const eotDays = Number(amendment.timeExtensionDays || 0);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { font-family: Arial, Tahoma, sans-serif; color: #0f172a; margin: 28px; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #1e3a8a; padding-bottom: 12px; margin-bottom: 18px; }
  .title-en { font-size: 18px; font-weight: 800; color: #1e3a8a; }
  .title-ar { font-size: 16px; font-weight: 700; color: #334155; direction: rtl; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-weight: 700; font-size: 11px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
  .grid { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  .grid th, .grid td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  .grid th { background: #f8fafc; font-weight: 700; color: #334155; width: 22%; }
  .impact { width: 100%; border-collapse: collapse; margin: 16px 0; }
  .impact th { background: #1e3a8a; color: #ffffff; padding: 8px 10px; text-align: left; }
  .impact td { border: 1px solid #cbd5e1; padding: 10px; font-weight: 700; font-size: 13px; }
  .sigs { display: flex; justify-content: space-between; gap: 16px; margin-top: 36px; }
  .sig-box { flex: 1; border-top: 1px solid #475569; padding-top: 8px; text-align: center; font-size: 11px; color: #475569; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title-en">VARIATION ORDER / CONTRACT AMENDMENT</div>
      <div style="margin-top:4px;">Ref: <strong>${escapeHtml(amendment.code)}</strong> · Issued ${format(new Date(amendment.createdAt || new Date()), "yyyy-MM-dd")}</div>
    </div>
    <div style="text-align:right;">
      <div class="title-ar">أمر تغيير / تعديل عقد مشروع</div>
      <div style="margin-top:4px;"><span class="badge">${escapeHtml(amendment.status)}</span></div>
    </div>
  </div>

  <table class="grid">
    <tr>
      <th>Project / المشروع</th>
      <td>${escapeHtml(project.code)} — ${escapeHtml(project.title)}</td>
      <th>Client / العميل</th>
      <td>${escapeHtml(project.client?.name || project.contract?.client?.name || "N/A")}</td>
    </tr>
    <tr>
      <th>Contract Ref / العقد</th>
      <td>${escapeHtml(project.contract?.code || "Direct Project")}</td>
      <th>VO Type / النوع</th>
      <td>${escapeHtml(amendment.type)}</td>
    </tr>
    <tr>
      <th>Effective Date / تاريخ السريان</th>
      <td>${escapeHtml(amendment.effectiveDate || format(new Date(), "yyyy-MM-dd"))}</td>
      <th>Approved By / المعتمد</th>
      <td>${escapeHtml(amendment.approvedBy || "Pending Approval")}</td>
    </tr>
    <tr>
      <th>Description / الوصف</th>
      <td colspan="3">${escapeHtml(amendment.description)}</td>
    </tr>
    ${amendment.reason ? `<tr><th>Justification / المبرر</th><td colspan="3">${escapeHtml(amendment.reason)}</td></tr>` : ""}
  </table>

  <table class="impact">
    <thead>
      <tr>
        <th>Commercial Contract Value Δ / أثر قيمة العقد</th>
        <th>Project Cost Budget Δ / أثر الميزانية</th>
        <th>Schedule Extension (EOT) / تمديد المدة</th>
        <th>Current Contract Value / قيمة العقد الحالية</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${valueDelta >= 0 ? "+" : ""}${fmtMoney(valueDelta)}</td>
        <td>${budgetDelta >= 0 ? "+" : ""}${fmtMoney(budgetDelta)}</td>
        <td>${eotDays >= 0 ? "+" : ""}${eotDays} Days</td>
        <td>${fmtMoney(Number(project.contractValue || 0))}</td>
      </tr>
    </tbody>
  </table>

  <div class="sigs">
    <div class="sig-box">Project Manager / مدير المشروع</div>
    <div class="sig-box">Commercial & Cost Control / التحكم بالتكاليف</div>
    <div class="sig-box">Finance / Executive Approval / اعتماد المالية والإدارة</div>
    <div class="sig-box">Client Representative / ممثل العميل</div>
  </div>
</body>
</html>`;
}
