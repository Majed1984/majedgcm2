import { createHash } from "node:crypto";
import { grossWorkTotal } from "../../services/project-claim-totals";
import {
  generateCode,
  logAudit,
  hasPermission,
  roundHalala,
  shouldMask,
  withSerializableTransaction,
} from "../../utils";
import { lockProject, projectFault, finiteNumber, validDate } from "../../services/project-controls";
import { releaseRejectedClaim } from "../../services/project-claims";
import { getAvailableRetention, resolveClaimRetentionPolicy } from "../../services/contract-retention";
import { computeBoqCertifiedQty } from "./project-boq-wbs.service";

export async function createLocation(projectId: string, body: any, actor: any) {
  const code = String(body.code || "").trim().toUpperCase();
  const name = String(body.name || "").trim();
  if (!code || !name) throw projectFault("Location code and name are required.", 400);
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const created = await tx.projectLocation.upsert({
      where: { projectId_code: { projectId, code } },
      update: { name, locationType: String(body.locationType || "SUBSTATION").toUpperCase(), notes: body.notes || null },
      create: { projectId, code, name, locationType: String(body.locationType || "SUBSTATION").toUpperCase(), isDefault: Boolean(body.isDefault), notes: body.notes || null },
    });
    await logAudit("CREATE", "ProjectLocation", created.id, `Configured location ${created.code} (${created.name})`, actor, tx);
    return created;
  });
}

export async function createSector(projectId: string, body: any, actor: any) {
  const code = String(body.code || "").trim().toUpperCase();
  const name = String(body.name || "").trim();
  if (!code || !name) throw projectFault("Sector code and name are required.", 400);
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    let locationId: string | null = body.locationId ? String(body.locationId) : null;
    if (locationId) {
      const loc = await tx.projectLocation.findFirst({ where: { id: locationId, projectId } });
      if (!loc) throw projectFault("Selected location does not belong to this project.", 400);
    }
    const created = await tx.projectSector.upsert({
      where: { projectId_code: { projectId, code } },
      update: { name, locationId, isSharedScope: Boolean(body.isSharedScope), notes: body.notes || null },
      create: { projectId, locationId, code, name, isSharedScope: Boolean(body.isSharedScope), notes: body.notes || null },
    });
    await logAudit("CREATE", "ProjectSector", created.id, `Configured sector ${created.code} (${created.name})`, actor, tx);
    return created;
  });
}

export async function allocateBoqAcrossLocations(
  projectId: string,
  boqItemId: string,
  body: { allocations: Array<{ locationId?: string | null; sectorId?: string | null; allocatedQty: number; approvedWeightPct?: number | null; notes?: string }>; approve?: boolean },
  actor: any
) {
  const rows = Array.isArray(body?.allocations) ? body.allocations : [];
  const approve = Boolean(body.approve);
  if (approve && !hasPermission(actor?.role, "projects", "approve") && !hasPermission(actor?.role, "finance", "approve")) {
    throw projectFault("Approval authority required to approve BOQ location allocations.", 403);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const boq = await tx.boqItem.findFirst({ where: { id: boqItemId, projectId } });
    if (!boq) throw projectFault("BOQ item not found on this project.", 404);

    let totalAllocated = 0;
    for (const r of rows) {
      const qty = finiteNumber(r.allocatedQty, "allocatedQty");
      if (qty <= 0) throw projectFault("Allocated quantity must be greater than zero.", 400);
      totalAllocated = roundHalala(totalAllocated + qty);
      if (r.locationId && !await tx.projectLocation.findFirst({ where: { id: r.locationId, projectId } })) {
        throw projectFault("Allocation location does not belong to this project.", 400);
      }
      if (r.sectorId && !await tx.projectSector.findFirst({ where: { id: r.sectorId, projectId } })) {
        throw projectFault("Allocation sector does not belong to this project.", 400);
      }
    }

    if (totalAllocated > Number(boq.contractQty || 0) + 0.0001) {
      throw projectFault(
        `Allocated sum (${totalAllocated} ${boq.unit}) cannot exceed contractual BOQ total (${boq.contractQty} ${boq.unit}).`,
        400,
        "BOQ_ALLOCATION_EXCEEDS_CONTRACT"
      );
    }

    await tx.boqLocationAllocation.deleteMany({ where: { projectId, boqItemId } });
    const createdRows = [];
    for (const r of rows) {
      const rec = await tx.boqLocationAllocation.create({
        data: {
          projectId,
          boqItemId,
          locationId: r.locationId || null,
          sectorId: r.sectorId || null,
          allocatedQty: roundHalala(Number(r.allocatedQty)),
          approvedWeightPct: r.approvedWeightPct !== undefined && r.approvedWeightPct !== null ? Number(r.approvedWeightPct) : null,
          status: approve ? "APPROVED" : "DRAFT",
          approvedBy: approve ? (actor?.name || actor?.email || actor?.role) : null,
          approvedAt: approve ? new Date() : null,
          notes: r.notes || null,
        },
        include: { location: true, sector: true },
      });
      createdRows.push(rec);
    }

    await logAudit(
      approve ? "APPROVE" : "UPDATE",
      "BoqLocationAllocation",
      boq.id,
      `Allocated ${totalAllocated} / ${boq.contractQty} ${boq.unit} on ${boq.itemNo} (${approve ? "APPROVED" : "DRAFT"}; unallocated Shared Scope: ${roundHalala(boq.contractQty - totalAllocated)} ${boq.unit})`,
      actor,
      tx
    );

    return {
      boqItemId: boq.id,
      contractQtyPreserved: boq.contractQty,
      allocatedQty: totalAllocated,
      unallocatedSharedScopeQty: roundHalala(Math.max(0, boq.contractQty - totalAllocated)),
      allocations: createdRows,
    };
  });
}

export async function linkActivityToBoq(projectId: string, body: any, actor: any) {
  const activityId = String(body.activityId || "").trim();
  const boqItemId = String(body.boqItemId || "").trim();
  if (!activityId || !boqItemId) throw projectFault("activityId and boqItemId are required.", 400);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const [act, boq] = await Promise.all([
      tx.projectActivity.findFirst({ where: { id: activityId, projectId } }),
      tx.boqItem.findFirst({ where: { id: boqItemId, projectId } }),
    ]);
    if (!act || !boq) throw projectFault("Activity and BOQ item must belong to this project.", 404);

    const created = await tx.activityBoqLink.create({
      data: {
        projectId,
        activityId: act.id,
        boqItemId: boq.id,
        locationId: body.locationId || act.locationId || null,
        sectorId: body.sectorId || act.sectorId || null,
        weightPct: body.weightPct !== undefined ? finiteNumber(body.weightPct, "weightPct", 100) : 0,
        plannedQty: body.plannedQty !== undefined ? finiteNumber(body.plannedQty, "plannedQty") : 0,
        stageSpanNote: body.stageSpanNote ? String(body.stageSpanNote) : null,
      },
      include: { activity: true, boqItem: true, location: true, sector: true },
    });

    await logAudit("CREATE", "BoqItem", boq.id, `Linked activity ${act.sourceActivityId} to BOQ ${boq.itemNo}`, actor, tx);
    return created;
  });
}

export async function upsertReadinessGate(projectId: string, body: any, actor: any) {
  const title = String(body.title || "").trim();
  const gateType = String(body.gateType || "PERMIT").toUpperCase();
  if (!title) throw projectFault("Readiness gate title is required.", 400);

  const validTypes = ["PERMIT", "SITE_HANDOVER", "MATERIAL_APPROVAL", "PROCUREMENT_SUPPLY", "PROCUREMENT_RECEIPT", "INSPECTION", "DOCUMENT"];
  if (!validTypes.includes(gateType)) {
    throw projectFault(`Invalid gateType '${gateType}'.`, 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    let activityId = body.activityId ? String(body.activityId) : null;
    if (activityId) {
      const act = await tx.projectActivity.findFirst({
        where: { projectId, OR: [{ id: activityId }, { sourceActivityId: activityId }] },
      });
      if (!act) throw projectFault("Target activity does not belong to this project.", 404);
      activityId = act.id;
    }

    if (body.id) {
      const existingGate = await tx.projectReadinessGate.findFirst({ where: { id: String(body.id), projectId } });
      if (!existingGate) throw projectFault("Readiness gate not found on this project.", 404);
    }
    if (body.purchaseOrderId) {
      const po = await tx.purchaseOrder.findFirst({ where: { id: String(body.purchaseOrderId), projectId } });
      if (!po) throw projectFault("Purchase Order does not belong to this project.", 400);
    }
    if (body.requisitionId) {
      const reqRow = await tx.siteMaterialRequisition.findFirst({ where: { id: String(body.requisitionId), projectId } });
      if (!reqRow) throw projectFault("Material requisition does not belong to this project.", 400);
    }
    if (body.documentId) {
      const doc = await tx.document.findFirst({
        where: { id: String(body.documentId), OR: [{ projectId }, { entityType: "Project", entityId: projectId }] },
      });
      if (!doc) throw projectFault("Linked document does not belong to this project.", 400);
    }

    const receivedQty = Number(body.receivedQty ?? 0) || 0;
    const acceptedQty = Number(body.acceptedQty ?? 0) || 0;
    const requiredQty = body.requiredQty !== undefined && body.requiredQty !== null && body.requiredQty !== "" ? Number(body.requiredQty) : null;

    const payload = {
      projectId,
      activityId,
      locationId: body.locationId || null,
      sectorId: body.sectorId || null,
      gateType,
      title,
      workType: body.workType || null,
      materialCode: body.materialCode || null,
      requiredQty,
      requiredUnit: body.requiredUnit || null,
      receivedQty,
      acceptedQty,
      status: String(body.status || "PENDING").toUpperCase(),
      requestedDate: body.requestedDate ? validDate(body.requestedDate, "requestedDate") : null,
      requiredDate: body.requiredDate ? validDate(body.requiredDate, "requiredDate") : null,
      receivedDate: body.receivedDate ? validDate(body.receivedDate, "receivedDate") : null,
      responsibleParty: body.responsibleParty ? String(body.responsibleParty) : null,
      purchaseOrderId: body.purchaseOrderId || null,
      requisitionId: body.requisitionId || null,
      documentId: body.documentId || null,
      blockingReason: body.blockingReason ? String(body.blockingReason) : null,
      notes: body.notes ? String(body.notes) : null,
    };

    const gate = body.id
      ? await tx.projectReadinessGate.update({ where: { id: String(body.id) }, data: payload })
      : await tx.projectReadinessGate.create({ data: payload });

    await logAudit("UPDATE", "ProjectReadinessGate", gate.id, `Updated ${gateType} gate '${title}' (status: ${gate.status}, accepted: ${acceptedQty}/${requiredQty ?? "-"})`, actor, tx);
    return gate;
  });
}

export async function evaluateActivityReadiness(db: any, projectId: string) {
  const [activities, gates, dependencies] = await Promise.all([
    db.projectActivity.findMany({
      where: { projectId, activityType: { not: "GROUP" } },
      include: { location: true, sector: true },
      orderBy: { sortOrder: "asc" },
    }),
    db.projectReadinessGate.findMany({
      where: { projectId },
      include: { location: true, sector: true, activity: { select: { id: true, sourceActivityId: true, name: true } } },
    }),
    db.activityDependency.findMany({
      where: { projectId },
      include: { predecessor: { select: { id: true, sourceActivityId: true, name: true, status: true, actualFinishDate: true } } },
    }),
  ]);

  const PASS_STATUSES = new Set(["APPROVED", "RECEIVED", "ACCEPTED", "RELEASED"]);

  const items = activities.map((act: any) => {
    const matchedGates = gates.filter(
      (g: any) =>
        g.activityId === act.id ||
        (!g.activityId && g.sectorId && act.sectorId && g.sectorId === act.sectorId)
    );
    const reasons: Array<{ gateId?: string; category: string; message: string; responsibleParty?: string | null }> = [];

    for (const g of matchedGates) {
      const reqQty = Number(g.requiredQty || 0);
      const accQty = Number(g.acceptedQty || 0);
      const recQty = Number(g.receivedQty || 0);
      const st = String(g.status || "PENDING").toUpperCase();

      if (["PROCUREMENT_SUPPLY", "PROCUREMENT_RECEIPT"].includes(g.gateType)) {
        if (reqQty > 0 && accQty < reqQty) {
          reasons.push({
            gateId: g.id,
            category: g.gateType,
            message:
              g.blockingReason ||
              `Material shortage for ${g.sector?.code || act.sector?.code || "activity"}: ${accQty} ${g.requiredUnit || ""} accepted (${recQty} received) vs ${reqQty} ${g.requiredUnit || ""} required (${g.title}).`,
            responsibleParty: g.responsibleParty,
          });
        } else if (!PASS_STATUSES.has(st)) {
          reasons.push({
            gateId: g.id,
            category: g.gateType,
            message: g.blockingReason || `${g.title} status is '${st}'.`,
            responsibleParty: g.responsibleParty,
          });
        }
      } else if (!PASS_STATUSES.has(st)) {
        reasons.push({
          gateId: g.id,
          category: g.gateType,
          message: g.blockingReason || `${g.gateType.replace(/_/g, " ")} '${g.title}' is '${st}' (Required: ${g.requiredDate || "TBD"}).`,
          responsibleParty: g.responsibleParty,
        });
      }
    }

    // Check explicit milestone prerequisites (e.g. A130 checking soil disposal A430 if linked)
    const blockingPreds = dependencies.filter(
      (d: any) =>
        d.successorId === act.id &&
        d.dependencyType === "FS" &&
        d.predecessor?.status !== "COMPLETED" &&
        !d.predecessor?.actualFinishDate
    );
    for (const p of blockingPreds) {
      if (act.activityType === "MILESTONE") {
        reasons.push({
          category: "PREREQUISITE_ACTIVITY",
          message: `Prerequisite ${p.predecessor.sourceActivityId} (${p.predecessor.name}) is '${p.predecessor.status}' (not yet completed).`,
          responsibleParty: "Site / Planning",
        });
      }
    }

    return {
      activityId: act.id,
      sourceActivityId: act.sourceActivityId,
      name: act.name,
      activityType: act.activityType,
      location: act.location?.code || null,
      sector: act.sector?.code || "Shared scope",
      isReady: reasons.length === 0,
      status: reasons.length === 0 ? "READY" : "BLOCKED",
      gates: matchedGates,
      reasons,
    };
  });

  return {
    items,
    blockedCount: items.filter((i: any) => !i.isReady).length,
    readyCount: items.filter((i: any) => i.isReady).length,
  };
}

export async function recordProgressEntry(projectId: string, body: any, actor: any) {
  const activityId = String(body.activityId || "").trim();
  const entryDate = validDate(body.entryDate || new Date().toISOString().slice(0, 10), "entryDate")!;
  const reportedQty = finiteNumber(body.reportedQty ?? 0, "reportedQty");
  if (!activityId) throw projectFault("activityId is required.", 400);
  if (reportedQty <= 0) throw projectFault("reportedQty must be greater than zero.", 400);
  const unit = String(body.unit || "LS").trim() || "LS";
  const requestedStatus = String(body.status || "SUBMITTED").toUpperCase();
  if (!["DRAFT", "SUBMITTED"].includes(requestedStatus)) {
    throw projectFault("New progress entries must start as DRAFT or SUBMITTED (never directly APPROVED).", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const act = await tx.projectActivity.findFirst({
      where: { projectId, OR: [{ id: activityId }, { sourceActivityId: activityId }] },
    });
    if (!act) throw projectFault("Activity does not belong to this project.", 404);

    if (body.boqItemId) {
      const boq = await tx.boqItem.findFirst({ where: { id: String(body.boqItemId), projectId } });
      if (!boq) throw projectFault("Selected BOQ item does not belong to this project.", 400);
    }

    const code = await generateCode("PM", "projects", undefined, tx);
    const created = await tx.progressMeasurementEntry.create({
      data: {
        code,
        projectId,
        activityId: act.id,
        boqItemId: body.boqItemId || null,
        locationId: body.locationId || act.locationId || null,
        sectorId: body.sectorId || act.sectorId || null,
        dailyReportId: body.dailyReportId || null,
        entryDate,
        reportedQty: roundHalala(reportedQty),
        approvedQty: null,
        unit,
        evidenceUrl: body.evidenceUrl ? String(body.evidenceUrl).trim() : null,
        documentId: body.documentId ? String(body.documentId).trim() : null,
        labourHours: Number(body.labourHours || 0) || 0,
        equipmentHours: Number(body.equipmentHours || 0) || 0,
        blockers: body.blockers ? String(body.blockers).trim() : null,
        status: requestedStatus,
        submittedById: actor?.id || null,
        submittedByName: actor?.name || actor?.email || actor?.role || "Site Engineer",
        notes: body.notes ? String(body.notes).trim() : null,
      },
      include: { activity: true, boqItem: true, location: true, sector: true },
    });

    await logAudit(
      "CREATE",
      "ProgressMeasurementEntry",
      created.id,
      `Logged ${requestedStatus} daily progress ${created.code} on ${act.sourceActivityId}: ${reportedQty} ${unit} (${entryDate})`,
      actor,
      tx
    );
    return created;
  });
}

export async function reviewProgressEntry(
  projectId: string,
  entryId: string,
  body: { decision: "APPROVED" | "RETURNED"; approvedQty?: number; eligibleForClaim?: boolean; returnReason?: string },
  actor: any
) {
  if (!hasPermission(actor?.role, "projects", "approve")) {
    throw projectFault("Project approval permission required to approve daily measurements.", 403);
  }
  const decision = String(body.decision || "").toUpperCase();
  if (!["APPROVED", "RETURNED"].includes(decision)) {
    throw projectFault("Decision must be APPROVED or RETURNED.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const entry = await tx.progressMeasurementEntry.findFirst({
      where: { id: entryId, projectId },
      include: { boqItem: true, activity: true },
    });
    if (!entry) throw projectFault("Measurement entry not found on this project.", 404);
    if (!["DRAFT", "SUBMITTED"].includes(entry.status)) {
      throw projectFault(`Entry ${entry.code} is already '${entry.status}'. Use an adjustment entry after approval.`, 409);
    }
    if (entry.submittedById && actor?.id && entry.submittedById === actor.id) {
      throw projectFault("Separation of Duties: submitter cannot self-approve their own quantity entry.", 403);
    }

    const approvedQty =
      decision === "APPROVED"
        ? roundHalala(finiteNumber(body.approvedQty ?? entry.reportedQty, "approvedQty"))
        : 0;

    if (decision === "APPROVED" && approvedQty <= 0) {
      throw projectFault("Approved quantity must be positive.", 400);
    }
    if (decision === "RETURNED" && !String(body.returnReason || "").trim()) {
      throw projectFault("A return reason is required when returning an entry for correction.", 400);
    }

    const updated = await tx.progressMeasurementEntry.update({
      where: { id: entry.id },
      data: {
        status: decision,
        approvedQty: decision === "APPROVED" ? approvedQty : null,
        eligibleForClaim: decision === "APPROVED" ? Boolean(body.eligibleForClaim ?? true) : false,
        approvedById: actor?.id || null,
        approvedByName: actor?.name || actor?.email || actor?.role || "Approver",
        approvedAt: new Date(),
        returnReason: decision === "RETURNED" ? String(body.returnReason).trim() : null,
      },
      include: { activity: true, boqItem: true, location: true, sector: true },
    });

    // Sync approved certified quantities onto BoqItem if linked (preserving any direct BoqMeasurement records)
    if (decision === "APPROVED" && entry.boqItemId) {
      const cumApproved = await computeBoqCertifiedQty(tx, projectId, entry.boqItemId);
      const boqContractQty = Number(entry.boqItem?.contractQty || 0);
      if (boqContractQty > 0 && cumApproved > boqContractQty + 0.0001) {
        throw projectFault(
          `Approving ${approvedQty} ${entry.unit} would bring certified quantity on BOQ ${entry.boqItem?.itemNo || entry.boqItemId} to ${cumApproved}, above its contract quantity (${boqContractQty}).`,
          409,
          "BOQ_CONTRACT_QTY_EXCEEDED"
        );
      }
      await tx.boqItem.update({
        where: { id: entry.boqItemId },
        data: {
          measuredQty: Math.max(Number(entry.boqItem?.measuredQty || 0), cumApproved),
          certifiedQty: cumApproved,
        },
      });
    }

    await logAudit(
      decision === "APPROVED" ? "APPROVE" : "REJECT",
      "ProgressMeasurementEntry",
      entry.id,
      `${decision} measurement ${entry.code} (${entry.activity.sourceActivityId}): reported ${entry.reportedQty} ${entry.unit}, approved ${decision === "APPROVED" ? approvedQty : 0} ${entry.unit}`,
      actor,
      tx
    );
    return updated;
  });
}

export async function createMeasurementAdjustment(
  projectId: string,
  parentEntryId: string,
  body: { deltaQty: number; reason: string },
  actor: any
) {
  if (!hasPermission(actor?.role, "projects", "approve")) {
    throw projectFault("Approval authority required to issue a post-approval quantity adjustment.", 403);
  }
  const reason = String(body.reason || "").trim();
  const deltaQty = Number(body.deltaQty);
  if (!reason) throw projectFault("An adjustment reason is required.", 400);
  if (!Number.isFinite(deltaQty) || deltaQty === 0) throw projectFault("Non-zero deltaQty is required.", 400);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const parent = await tx.progressMeasurementEntry.findFirst({
      where: { id: parentEntryId, projectId },
      include: { boqItem: true },
    });
    if (!parent || parent.status !== "APPROVED" || parent.isAdjustment) {
      throw projectFault("Adjustments can only be linked to a primary APPROVED measurement entry.", 400);
    }

    const [priorAdjs, resAgg] = await Promise.all([
      tx.progressMeasurementEntry.aggregate({
        where: { projectId, parentEntryId: parent.id, status: { in: ["APPROVED", "ADJUSTMENT"] } },
        _sum: { approvedQty: true },
      }),
      tx.claimQuantityReservation.aggregate({
        where: { projectId, measurementEntryId: parent.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
        _sum: { reservedQty: true },
      }),
    ]);
    const currentNet = roundHalala(Number(parent.approvedQty || 0) + Number(priorAdjs._sum?.approvedQty || 0));
    const reservedQty = roundHalala(Number(resAgg._sum?.reservedQty || 0));
    const postAdjNet = roundHalala(currentNet + deltaQty);
    if (postAdjNet < 0) {
      throw projectFault(`Adjustment would reduce net approved quantity below zero (${currentNet} + ${deltaQty}).`, 400);
    }
    if (postAdjNet < reservedQty - 0.0001) {
      throw projectFault(
        `Cannot reduce net approved quantity to ${postAdjNet} ${parent.unit}; ${reservedQty} ${parent.unit} is already allocated to active claims.`,
        409,
        "ADJUSTMENT_BELOW_RESERVED"
      );
    }

    // Positive adjustments raise certified quantity: they must not be self-approved. They are left SUBMITTED
    // so a second approver can approve them through the normal measurement review (reviewProgressEntry enforces
    // submitter != approver and the BOQ contract-quantity cap). Reductions stay immediately effective.
    const needsSecondApprover = deltaQty > 0;
    if (needsSecondApprover && parent.boqItemId && parent.boqItem) {
      const contractQty = Number(parent.boqItem.contractQty || 0);
      const cumNow = await computeBoqCertifiedQty(tx, projectId, parent.boqItemId);
      if (contractQty > 0 && cumNow + deltaQty > contractQty + 0.0001) {
        throw projectFault(
          `Adjustment would bring certified quantity to ${roundHalala(cumNow + deltaQty)}, above BOQ contract quantity (${contractQty}).`,
          409,
          "BOQ_CONTRACT_QTY_EXCEEDED"
        );
      }
    }

    const code = await generateCode("PMA", "projects", undefined, tx);
    const ksaToday = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    const adj = await tx.progressMeasurementEntry.create({
      data: {
        code,
        projectId,
        activityId: parent.activityId,
        boqItemId: parent.boqItemId,
        locationId: parent.locationId,
        sectorId: parent.sectorId,
        entryDate: ksaToday,
        reportedQty: deltaQty,
        approvedQty: needsSecondApprover ? null : roundHalala(deltaQty),
        unit: parent.unit,
        status: needsSecondApprover ? "SUBMITTED" : "APPROVED",
        isAdjustment: true,
        parentEntryId: parent.id,
        submittedById: actor?.id || null,
        submittedByName: actor?.name || actor?.email || actor?.role,
        approvedById: needsSecondApprover ? null : actor?.id || null,
        approvedByName: needsSecondApprover ? null : actor?.name || actor?.email || actor?.role,
        approvedAt: needsSecondApprover ? null : new Date(),
        eligibleForClaim: false,
        notes: reason,
      },
    });

    if (parent.boqItemId && !needsSecondApprover) {
      const cumApproved = await computeBoqCertifiedQty(tx,projectId,parent.boqItemId);
      await tx.boqItem.update({
        where: { id: parent.boqItemId },
        data: {
          measuredQty: Math.max(Number(parent.boqItem?.measuredQty || 0), cumApproved),
          certifiedQty: cumApproved,
        },
      });
    }

    await logAudit("UPDATE", "ProgressMeasurementEntry", adj.id, `Adjustment ${adj.code} against ${parent.code}: ${deltaQty > 0 ? "+" : ""}${deltaQty} ${parent.unit} (${reason})${needsSecondApprover ? " [pending second approver]" : ""}`, actor, tx);
    return adj;
  });
}

export async function computeQuantitativeProgress(db: any, projectId: string, statusDate?: string) {
  const cutoff = statusDate && /^\d{4}-\d{2}-\d{2}$/.test(statusDate) ? statusDate : null;
  const [boqItems, entries, locations, allocations, activities] = await Promise.all([
    db.boqItem.findMany({ where: { projectId }, orderBy: [{ section: "asc" }, { itemNo: "asc" }] }),
    db.progressMeasurementEntry.findMany({
      where: { projectId, ...(cutoff ? { entryDate: { lte: cutoff } } : {}) },
      include: { location: true, sector: true, activity: { select: { id: true, sourceActivityId: true, name: true } } },
      orderBy: { entryDate: "asc" },
    }),
    db.projectLocation.findMany({ where: { projectId }, orderBy: { code: "asc" } }),
    db.boqLocationAllocation.findMany({ where: { projectId, status: "APPROVED" }, include: { location: true, sector: true } }),
    db.projectActivity.findMany({ where: { projectId, activityType: { not: "GROUP" } } }),
  ]);

  const itemBreakdown = boqItems.map((boq: any) => {
    const itemEntries = entries.filter((e: any) => e.boqItemId === boq.id);
    const approvedCumulativeQty = roundHalala(
      itemEntries
        .filter((e: any) => e.status === "APPROVED")
        .reduce((s: number, e: any) => s + Number(e.approvedQty || 0), 0)
    );
    const pendingReportedQty = roundHalala(
      itemEntries
        .filter((e: any) => ["DRAFT", "SUBMITTED"].includes(e.status))
        .reduce((s: number, e: any) => s + Number(e.reportedQty || 0), 0)
    );
    const contractQty = Number(boq.contractQty || 0);
    const itemProgressPct = contractQty > 0
      ? roundHalala(Math.min(100, Math.max(0, (approvedCumulativeQty / contractQty) * 100)))
      : 0;
    const itemAllocations = allocations.filter((a: any) => a.boqItemId === boq.id);
    const approvedAllocatedQty = roundHalala(itemAllocations.reduce((s: number, a: any) => s + Number(a.allocatedQty || 0), 0));
    const unallocatedSharedQty = roundHalala(Math.max(0, contractQty - approvedAllocatedQty));

    return {
      boqItemId: boq.id,
      itemNo: boq.itemNo,
      description: boq.description,
      unit: boq.unit,
      contractQty,
      approvedCumulativeQty,
      pendingReportedQty,
      itemProgressPct,
      weightPct: Number(boq.approvedWeightPct || 0),
      approvedAllocatedQty,
      unallocatedSharedQty,
      basis: `${approvedCumulativeQty.toLocaleString()} / ${contractQty.toLocaleString()} ${boq.unit} = ${itemProgressPct}%`,
    };
  });

  // Derive weights from approvedWeightPct (if allocated to 100%) OR priced contractAmount if available
  const explicitWeightSum = roundHalala(itemBreakdown.reduce((s: number, i: any) => s + i.weightPct, 0));
  const totalContractValue = roundHalala(boqItems.reduce((s: number, b: any) => s + Number(b.contractAmount || 0), 0));
  let weightSource: "APPROVED_TECHNICAL_WEIGHTS" | "PRICED_BOQ" | "UNWEIGHTED" = "UNWEIGHTED";

  const weightedItems = itemBreakdown.map((item: any, idx: number) => {
    let effectiveWeight = 0;
    if (explicitWeightSum > 0) {
      weightSource = "APPROVED_TECHNICAL_WEIGHTS";
      effectiveWeight = item.weightPct;
    } else if (totalContractValue > 0) {
      weightSource = "PRICED_BOQ";
      effectiveWeight = roundHalala((Number(boqItems[idx].contractAmount || 0) / totalContractValue) * 100);
    }
    const contribution = roundHalala((item.itemProgressPct * effectiveWeight) / 100);
    return { ...item, effectiveWeight, weightedContributionPct: contribution };
  });

  const overallApprovedProgressPct =
    weightSource === "UNWEIGHTED"
      ? null
      : roundHalala(weightedItems.reduce((s: number, i: any) => s + i.weightedContributionPct, 0));

  // Location / Substation rollups (defer substation % if denominator not approved!)
  const locationRollups = locations.map((loc: any) => {
    const locEntries = entries.filter((e: any) => e.locationId === loc.id && e.status === "APPROVED");
    const approvedQtySum = roundHalala(locEntries.reduce((s: number, e: any) => s + Number(e.approvedQty || 0), 0));
    const pendingQtySum = roundHalala(
      entries
        .filter((e: any) => e.locationId === loc.id && ["DRAFT", "SUBMITTED"].includes(e.status))
        .reduce((s: number, e: any) => s + Number(e.reportedQty || 0), 0)
    );
    const locAllocs = allocations.filter((a: any) => a.locationId === loc.id);
    const hasApprovedDenominator = locAllocs.length > 0;
    let overallLocationPct: number | null = null;
    if (hasApprovedDenominator) {
      const allocWeightTotal = roundHalala(locAllocs.reduce((s: number, a: any) => s + Number(a.approvedWeightPct || 0), 0));
      if (allocWeightTotal > 0) {
        overallLocationPct = roundHalala(
          locAllocs.reduce((sum: number, a: any) => {
            const locApprovedForItem = locEntries
              .filter((e: any) => e.boqItemId === a.boqItemId && (!a.sectorId || e.sectorId === a.sectorId))
              .reduce((q: number, e: any) => q + Number(e.approvedQty || 0), 0);
            const pct = a.allocatedQty > 0 ? Math.min(100, (locApprovedForItem / a.allocatedQty) * 100) : 0;
            return sum + (pct * Number(a.approvedWeightPct || 0)) / allocWeightTotal;
          }, 0)
        );
      }
    }

    return {
      locationId: loc.id,
      code: loc.code,
      name: loc.name,
      approvedQtySum,
      pendingQtySum,
      hasApprovedDenominator,
      overallLocationPct,
      deferReason: hasApprovedDenominator && overallLocationPct !== null
        ? null
        : "Substation overall % deferred until BOQ quantity & weight split is formally approved.",
    };
  });

  // Planned cumulative curve through statusDate (duration-weighted over scheduled activities)
  const effectiveCutoff = cutoff || new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  let plannedPctThroughCutoff = 0;
  if (activities.length > 0) {
    const datedActivities = activities.filter(
      (a: any) => a.plannedStartDate && a.plannedFinishDate && a.activityType === "ACTIVITY" && Number(a.durationDays || 0) > 0
    );
    const dated = datedActivities.length > 0
      ? datedActivities
      : activities.filter((a: any) => a.plannedStartDate && a.plannedFinishDate && a.activityType !== "GROUP");
    if (dated.length > 0) {
      const totalWeight = dated.reduce((s: number, a: any) => s + Math.max(1, Number(a.durationDays || 1)), 0);
      const weightedDone = dated.reduce((sum: number, a: any) => {
        const w = Math.max(1, Number(a.durationDays || 1));
        if (effectiveCutoff < a.plannedStartDate) return sum;
        if (effectiveCutoff >= a.plannedFinishDate) return sum + w;
        const startMs = Date.parse(`${a.plannedStartDate}T00:00:00Z`);
        const endMs = Date.parse(`${a.plannedFinishDate}T00:00:00Z`);
        const curMs = Date.parse(`${effectiveCutoff}T00:00:00Z`);
        const span = Math.max(1, endMs - startMs);
        return sum + w * Math.min(1, Math.max(0, (curMs - startMs) / span));
      }, 0);
      plannedPctThroughCutoff = roundHalala((weightedDone / Math.max(1, totalWeight)) * 100);
    }
  }

  return {
    statusDate: effectiveCutoff,
    weightSource,
    explicitWeightSum,
    overallApprovedProgressPct,
    plannedPctThroughCutoff,
    variancePctPoints:
      overallApprovedProgressPct !== null ? roundHalala(overallApprovedProgressPct - plannedPctThroughCutoff) : null,
    items: weightedItems,
    locationRollups,
    entries,
  };
}

export async function recordDelayEvent(projectId: string, body: any, actor: any) {
  const title = String(body.title || "").trim();
  const eventDate = validDate(body.eventDate || new Date().toISOString().slice(0, 10), "eventDate")!;
  if (!title) throw projectFault("Delay event title is required.", 400);
  const durationDays = Math.max(0, Number.parseInt(String(body.durationDays ?? 0), 10) || 0);
  const forecastImpactDays = Math.max(0, Number.parseInt(String(body.forecastImpactDays ?? durationDays), 10) || 0);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const code = await generateCode("DLY", "projects", undefined, tx);
    const affectedActivityIds = Array.isArray(body.affectedActivityIds)
      ? JSON.stringify(body.affectedActivityIds)
      : typeof body.affectedActivityIds === "string"
        ? body.affectedActivityIds
        : "[]";
    const created = await tx.projectDelayEvent.create({
      data: {
        code,
        projectId,
        sectorId: body.sectorId || null,
        eventType: String(body.eventType || "PERMIT").toUpperCase(),
        title,
        eventDate,
        durationDays,
        affectedActivityIds,
        allegedResponsibleParty: body.allegedResponsibleParty ? String(body.allegedResponsibleParty) : null,
        evidenceUrl: body.evidenceUrl ? String(body.evidenceUrl) : null,
        documentId: body.documentId ? String(body.documentId) : null,
        forecastImpactDays,
        reviewStatus: "RECORDED",
        recordedBy: actor?.name || actor?.email || actor?.role || "Site Engineer",
        notes: body.notes ? String(body.notes) : null,
      },
    });
    await logAudit("CREATE", "ProjectDelayEvent", created.id, `Recorded delay ${created.code} (${created.eventType}): ${title}, ${durationDays}d (forecast impact: ${forecastImpactDays}d)`, actor, tx);
    return created;
  });
}

export async function reviewDelayEvent(
  projectId: string,
  delayId: string,
  body: { reviewStatus: "UNDER_REVIEW" | "REJECTED" | "EOT_APPROVED"; approvedExtensionDays?: number; notes?: string },
  actor: any
) {
  if (!hasPermission(actor?.role, "projects", "approve")) {
    throw projectFault("Approval permission required to review delay events or grant EOT.", 403);
  }
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const d = await tx.projectDelayEvent.findFirst({ where: { id: delayId, projectId } });
    if (!d) throw projectFault("Delay event not found.", 404);
    const approvedExtensionDays =
      body.reviewStatus === "EOT_APPROVED"
        ? Math.max(0, Number.parseInt(String(body.approvedExtensionDays ?? d.forecastImpactDays), 10) || 0)
        : 0;
    const updated = await tx.projectDelayEvent.update({
      where: { id: d.id },
      data: {
        reviewStatus: body.reviewStatus,
        approvedExtensionDays,
        reviewedBy: actor?.name || actor?.email || actor?.role,
        notes: body.notes ?? d.notes,
      },
    });
    await logAudit("UPDATE", "ProjectDelayEvent", updated.id, `Reviewed delay ${updated.code}: ${body.reviewStatus} (approved EOT: ${approvedExtensionDays}d)`, actor, tx);
    return updated;
  });
}

// Stage 3: Invoice-Ready Queue & Atomic Concurrent Quantity Reservation
export async function getClaimsQueue(db: any, projectId: string, role: string) {
  const masked = shouldMask(role, "projects");
  const [project, entries, reservations, invoiceRequests, checklist, readiness, openSnags] = await Promise.all([
    db.project.findUnique({
      where: { id: projectId },
      include: { contract: { select: { id: true, code: true, status: true, type: true, description: true } }, dlpRecord: true },
    }),
    db.progressMeasurementEntry.findMany({
      where: { projectId, status: "APPROVED" },
      include: {
        activity: { select: { id: true, sourceActivityId: true, name: true } },
        boqItem: true,
        location: true,
        sector: true,
      },
      orderBy: { entryDate: "asc" },
    }),
    db.claimQuantityReservation.findMany({
      where: { projectId, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
      include: { invoiceRequest: { select: { id: true, code: true, status: true } } },
    }),
    db.invoiceRequest.findMany({
      where: { projectId },
      include: { invoices: { where: { status: { not: "CANCELLED" } }, select: { id: true, status: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.projectCloseoutChecklist.findUnique({ where: { projectId } }),
    evaluateActivityReadiness(db, projectId),
    db.projectSnagItem.count({where:{projectId,status:{not:"VERIFIED_CLOSED"}}}),
  ]);
  if (!project) throw projectFault("Project not found.", 404);

  const readinessMap = new Map(readiness.items.map((r: any) => [r.activityId, r]));
  const adjByParent = new Map<string, number>();
  for (const e of entries) {
    if (e.isAdjustment && e.parentEntryId) {
      adjByParent.set(e.parentEntryId, roundHalala((adjByParent.get(e.parentEntryId) || 0) + Number(e.approvedQty || 0)));
    }
  }

  const queueItems = entries
    .filter((entry: any) => !entry.isAdjustment)
    .map((entry: any) => {
      const adjDelta = adjByParent.get(entry.id) || 0;
      const approvedQty = roundHalala(Math.max(0, Number(entry.approvedQty || 0) + adjDelta));
    const entryReservations = reservations.filter((r: any) => r.measurementEntryId === entry.id);
    const reservedQty = roundHalala(entryReservations.reduce((s: number, r: any) => s + Number(r.reservedQty || 0), 0));
    const availableQty = roundHalala(Math.max(0, approvedQty - reservedQty));
    const unitRate = Number(entry.boqItem?.unitRate || 0);
    const actReady: any = readinessMap.get(entry.activityId);

    const holdReasons: string[] = [];
    if (!entry.eligibleForClaim) holdReasons.push("Not marked eligible for claim yet");
    if (!entry.boqItemId) holdReasons.push("Unlinked from priced BOQ item");
    else if (unitRate <= 0) holdReasons.push("Missing priced BOQ unit rate (contract review item)");
    if (actReady && !actReady.isReady) holdReasons.push(`Activity readiness blocked (${actReady.reasons.length} gates)`);
    if (availableQty <= 0) holdReasons.push("Fully allocated to active claims");

    return {
      measurementEntryId: entry.id,
      code: entry.code,
      entryDate: entry.entryDate,
      activityId: entry.activityId,
      sourceActivityId: entry.activity?.sourceActivityId,
      activityName: entry.activity?.name,
      boqItemId: entry.boqItemId,
      boqItemNo: entry.boqItem?.itemNo || null,
      boqDescription: entry.boqItem?.description || null,
      location: entry.location?.code || null,
      sector: entry.sector?.code || "Shared scope",
      unit: entry.unit,
      approvedQty,
      reservedQty,
      availableQty,
      unitRate: masked ? "Restricted" : unitRate,
      availableAmount: masked ? "Restricted" : roundHalala(availableQty * unitRate),
      claimStatus: holdReasons.length === 0 ? "READY_TO_CLAIM" : "ON_HOLD",
      holdReasons,
      activeReservations: masked ? entryReservations.map(({id, invoiceRequestId, reservedQty, status}:any) =>
        ({id, invoiceRequestId, reservedQty, status})) : entryReservations,
    };
  });

  const unresolvedContractItems: string[] = [];
  if (!checklist?.contractVerified) {
    unresolvedContractItems.push("Verify advance payment (e.g. 30%), retention (e.g. 10%), and milestone collection rules against executed contract before billing.");
  }
  if (!project.contract?.description) {
    unresolvedContractItems.push("Contract payment terms are omitted/unspecified in record.");
  }

  return {
    queueItems,
    openSnags,
    invoiceRequests: masked ? invoiceRequests.map(({id,code,status,requestType,quantity,invoices}:any) =>
      ({id,code,status,requestType,quantity,invoices,amount:"Restricted"})) : invoiceRequests,
    closeoutChecklist: masked && checklist ? {
      contractVerified: checklist.contractVerified, finalAcceptanceStatus: checklist.finalAcceptanceStatus,
      punchListClosed: checklist.punchListClosed, asBuiltDocsApproved: checklist.asBuiltDocsApproved,
      retentionReleaseStatus: checklist.retentionReleaseStatus
    } : checklist,
    unresolvedContractItems,
  };
}

export async function createClaimFromMeasurementQueue(
  projectId: string,
  body: {
    allocations: Array<{ measurementEntryId: string; claimQty: number }>;
    description?: string;
    retentionRate?: number;
    retentionOverrideReason?: string;
    advanceDeducted?: number;
    submissionKey?: string;

  },
  actor: any
) {
  if ((!hasPermission(actor?.role, "projects", "edit") && !hasPermission(actor?.role, "finance", "create")) || shouldMask(actor?.role, "projects")) {
    throw projectFault("Unmasked Project Edit or Finance Billing permission required to create claim reservations.", 403);
  }
  const allocations = Array.isArray(body?.allocations) ? body.allocations : [];
  if (!allocations.length) throw projectFault("Select at least one measurement entry quantity to reserve.", 400);

  const seen = new Set<string>();
  for (const line of allocations) {
    const id = line?.measurementEntryId;
    if (typeof id !== "string" || !id.trim()) throw projectFault("Each allocation requires a measurement ID.");
    if (seen.has(id)) throw projectFault("Combine duplicate measurements into one quantity per entry.", 409);
    seen.add(id);
  }

  return withSerializableTransaction(async (tx) => {
    const project = await lockProject(tx, projectId);
    const retentionPolicy = await resolveClaimRetentionPolicy(tx, projectId, body, actor);
    const boqReservedInClaim = new Map<string, number>();
    let replayCode: string | undefined;
    let requestFingerprint: string | undefined;
    if (body.submissionKey !== undefined) {
      if (typeof body.submissionKey !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.submissionKey))
        throw projectFault("Invalid submission key.");
      const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
      replayCode = "BREQ-Q-" + digest([projectId,actor.id,body.submissionKey]).slice(0,32);
      requestFingerprint = digest([allocations.map(l=>[l.measurementEntryId,l.claimQty]),retentionPolicy.retentionRate,
        body.advanceDeducted ?? 0,body.description ?? "",retentionPolicy.overrideReason ?? ""]);
      const claim = await tx.invoiceRequest.findUnique({where:{code:replayCode}});
      if (claim) {
        if (claim.requestFingerprint !== requestFingerprint || claim.status === "REJECTED")
          throw projectFault("Submission has changed or was released. Refresh the claims queue.",409);
        const reservations = await tx.claimQuantityReservation.findMany({where:{projectId,invoiceRequestId:claim.id}});
        return {claim,reservations};
      }
    }
    const readiness = await evaluateActivityReadiness(tx, projectId);
    const readinessByActivity = new Map(readiness.items.map((r: any) => [r.activityId, r]));

    // First verify & reserve atomically using optimistic count/aggregate inside Serializable tx
    const resolvedLines: Array<{ entry: any; claimQty: number; unitRate: number; amount: number }> = [];
    for (const line of allocations) {
      const claimQty = roundHalala(finiteNumber(line.claimQty, "claimQty"));
      if (claimQty <= 0) throw projectFault("Reserved claim quantity must be positive.", 400);

      // Lock entry row explicitly inside transaction for SQLite/Postgres concurrent safety
      const lockedCount = await tx.progressMeasurementEntry.updateMany({
        where: { id: line.measurementEntryId, projectId, status: "APPROVED", isAdjustment: false },
        data: { updatedAt: new Date() },
      });
      if (lockedCount.count !== 1) {
        throw projectFault(`Measurement entry '${line.measurementEntryId}' is not a claimable APPROVED entry on this project.`, 400);
      }

      const entry = await tx.progressMeasurementEntry.findUnique({
        where: { id: line.measurementEntryId },
        include: { boqItem: true },
      });
      if (!entry) throw projectFault("Measurement entry not found.", 404);
      if (!entry.eligibleForClaim) {
        throw projectFault(`Measurement ${entry.code} is not marked eligible for claim yet.`, 400);
      }
      if (!entry.boqItemId) {
        throw projectFault(`Measurement ${entry.code} must be linked to a BOQ item before claiming.`, 400);
      }
      const actReady: any = readinessByActivity.get(entry.activityId);
      if (actReady && !actReady.isReady) {
        throw projectFault(`Activity readiness gates are blocking claim on ${entry.code} (${actReady.reasons.length} blocked gates).`, 400);
      }

      const [activeAgg, adjAgg] = await Promise.all([
        tx.claimQuantityReservation.aggregate({
          where: { measurementEntryId: entry.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
          _sum: { reservedQty: true },
        }),
        tx.progressMeasurementEntry.aggregate({
          where: { projectId, parentEntryId: entry.id, status: { in: ["APPROVED", "ADJUSTMENT"] } },
          _sum: { approvedQty: true },
        }),
      ]);
      const netApproved = roundHalala(Math.max(0, Number(entry.approvedQty || 0) + Number(adjAgg._sum?.approvedQty || 0)));
      const alreadyReserved = roundHalala(Number(activeAgg._sum?.reservedQty || 0));
      const available = roundHalala(Math.max(0, netApproved - alreadyReserved));

      if (claimQty > available + 0.0001) {
        throw projectFault(
          `Cannot reserve ${claimQty} ${entry.unit} on ${entry.code}: only ${available} ${entry.unit} remains available (${alreadyReserved} already allocated).`,
          409,
          "CLAIM_QUANTITY_EXCEEDED"
        );
      }

      const boqContractQty = Number(entry.boqItem?.contractQty || 0);
      if (boqContractQty > 0) {
        const boqReservedAgg = await tx.claimQuantityReservation.aggregate({
          where: { boqItemId: entry.boqItemId, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
          _sum: { reservedQty: true },
        });
        const boqClaimed = roundHalala(
          Number(boqReservedAgg._sum?.reservedQty || 0) + (boqReservedInClaim.get(entry.boqItemId) || 0) + claimQty
        );
        if (boqClaimed > boqContractQty + 0.0001) {
          throw projectFault(
            `Cannot claim ${claimQty} ${entry.unit} on ${entry.code}: total claimed quantity on BOQ ${entry.boqItem?.itemNo || entry.boqItemId} (${boqClaimed}) would exceed its contract quantity (${boqContractQty}).`,
            409,
            "BOQ_CONTRACT_QTY_EXCEEDED"
          );
        }
        boqReservedInClaim.set(entry.boqItemId, roundHalala((boqReservedInClaim.get(entry.boqItemId) || 0) + claimQty));
      }

      const unitRate = Number(entry.boqItem?.unitRate || 0);
      if (unitRate <= 0) {
        throw projectFault(
          `Measurement ${entry.code} lacks a priced BOQ rate; confirm BOQ prices before claiming or submit priced rates first.`,
          400
        );
      }

      resolvedLines.push({
        entry,
        claimQty,
        unitRate,
        amount: roundHalala(claimQty * unitRate),
      });
    }

    const grossAmount = roundHalala(resolvedLines.reduce((s, l) => s + l.amount, 0));
    const totalQtyReserved = roundHalala(resolvedLines.reduce((s, l) => s + l.claimQty, 0));
    const retentionRate = retentionPolicy.retentionRate;
    const advanceDeducted = body.advanceDeducted !== undefined ? roundHalala(finiteNumber(body.advanceDeducted, "advanceDeducted")) : 0;
    const retentionDeducted = roundHalala((grossAmount * retentionRate) / 100);
    if (retentionDeducted + advanceDeducted > grossAmount + 0.001) {
      throw projectFault("Retention and advance deductions cannot exceed gross claim amount.", 400);
    }
    const netPayable = roundHalala(grossAmount - retentionDeducted - advanceDeducted);

    const prior = await tx.invoiceRequest.findMany({ where: {projectId,status:{not:"REJECTED"}} });
    if (prior.some(row => row.requestType === "PROGRESS_BILLING")) {
      throw projectFault("Reconcile the cumulative billing sequence before claiming measured quantities.",409);
    }
    const advanceBalance = prior.reduce((total,row) =>
      total + (row.requestType === "ADVANCE_PAYMENT" && ["APPROVED","INVOICED"].includes(row.status) ? row.amount : 0)
      - row.advanceDeducted, 0);
    if (advanceDeducted > Math.max(0,roundHalala(advanceBalance)) + 0.001)
      throw projectFault("Advance recovery exceeds the remaining approved advance.");
    if (!(project.contractValue > 0)) {
      throw projectFault(
        "Project has no authorized contract value. Approve a contract value or variation before claiming measured quantities.",
        400,
        "IPC_EXCEEDS_CONTRACT_VALUE"
      );
    }
    {
      const priorGross = grossWorkTotal(prior);
      if (priorGross + grossAmount > project.contractValue + 0.001) {
        throw projectFault(
          `Cumulative project claims (${(priorGross + grossAmount).toFixed(2)}) would exceed project contract value (${Number(project.contractValue).toFixed(2)}).`,
          400
        );
      }
    }

    const code = replayCode ?? await generateCode("BREQ", "BillingRequest", undefined, tx);
    const claim = await tx.invoiceRequest.create({
      data: {
        code,
        projectId,
        requestedById: actor?.id || null,
        requestType: "QUANTITY",
        requestFingerprint,
        amount: netPayable,
        quantity: totalQtyReserved,
        currentWorkVal: grossAmount,
        retentionRate,
        retentionDefaultRate: retentionPolicy.defaultRetentionRate,
        retentionOverrideReason: retentionPolicy.overrideReason,
        retentionOverriddenById: retentionPolicy.overriddenById,
        retentionDeducted,
        advanceDeducted,
        netPayable,
        status: "PENDING",
        description:
          body.description ||
          `Quantity-reserved claim (${resolvedLines.map((l) => `${l.entry.code}: ${l.claimQty} ${l.entry.unit}`).join(", ")})`,
      },
    });

    const createdReservations = [];
    for (const l of resolvedLines) {
      const resRow = await tx.claimQuantityReservation.create({
        data: {
          projectId,
          invoiceRequestId: claim.id,
          measurementEntryId: l.entry.id,
          boqItemId: l.entry.boqItemId,
          locationId: l.entry.locationId,
          sectorId: l.entry.sectorId,
          reservedQty: l.claimQty,
          unitRate: l.unitRate,
          reservedAmount: l.amount,
          status: "DRAFT_RESERVED",
        },
      });
      createdReservations.push(resRow);
    }

    await logAudit(
      "CREATE",
      "ClaimQuantityReservation",
      claim.id,
      `Created claim ${claim.code} reserving ${totalQtyReserved} units across ${resolvedLines.length} measurement entries (SAR ${grossAmount.toFixed(2)})`,
      actor,
      tx
    );
    await logAudit("CREATE", "InvoiceRequest", claim.id, `Created quantity-reserved claim ${claim.code}`, actor, tx);
    if (retentionPolicy.isOverride) {
      await logAudit(
        "RETENTION_OVERRIDE",
        "InvoiceRequest",
        claim.id,
        `Overrode retention rate on ${claim.code} from default ${retentionPolicy.defaultRetentionRate}% to ${retentionPolicy.retentionRate}%${retentionPolicy.overrideReason ? ` (Reason: ${retentionPolicy.overrideReason})` : ""}`,
        actor,
        tx
      );
    }

    return { claim, reservations: createdReservations };
  });
}

export async function releaseClaimReservations(projectId: string, invoiceRequestId: string, reason: string, actor: any) {
  if (!hasPermission(actor?.role, "projects", "approve") && !hasPermission(actor?.role, "finance", "approve")) {
    throw projectFault("Approval authority required to release allocated claim quantities.", 403);
  }
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) throw projectFault("A release reason is required.", 400);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const claim = await tx.invoiceRequest.findFirst({
      where: { id: invoiceRequestId, projectId },
      include: { invoices: { where: { status: { not: "CANCELLED" } } } },
    });
    if (!claim) throw projectFault("Claim request not found on this project.", 404);
    if (claim.status === "INVOICED" || (claim.invoices && claim.invoices.length > 0)) {
      throw projectFault("Cannot release quantities from a claim that has already been invoiced.", 409);
    }
    if (claim.status === "APPROVED") {
      const actorId = actor?.id ? String(actor.id) : null;
      if (!actorId || actorId === claim.requestedById || actorId === claim.approvedById) {
        throw projectFault(
          "Segregation of Duties: an approved claim must be released by someone other than its requester and approver.",
          403
        );
      }
    }

    const active = await tx.claimQuantityReservation.findMany({
      where: { projectId, invoiceRequestId, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
    });
    if (!active.length) throw projectFault("No active quantity reservations found on this claim.", 404);

    await tx.claimQuantityReservation.updateMany({
      where: { projectId, invoiceRequestId, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
      data: {
        status: "RELEASED",
        releasedBy: actor?.name || actor?.email || actor?.role,
        releasedAt: new Date(),
      },
    });

    if (["PENDING", "APPROVED"].includes(claim.status)) {
      await tx.invoiceRequest.update({
        where: { id: claim.id },
        data: {
          status: "REJECTED",
          description: `${claim.description ? `${claim.description} | ` : ""}[Released: ${cleanReason}]`,
        },
      });
      // Cancels the invoice-ready record, unlinks BOQ measurements and releases reservations (shared with rejection).
      await releaseRejectedClaim(tx, claim, actor);
      // Reset the milestone/stage billing flags that approval set, unless another live claim still holds them.
      if (claim.status === "APPROVED") {
        const others = await tx.invoiceRequest.findMany({
          where: { projectId, id: { not: claim.id }, status: { in: ["APPROVED", "INVOICED"] } },
          select: { milestoneId: true, stageId: true },
        });
        if (claim.milestoneId && !others.some((o: any) => o.milestoneId === claim.milestoneId)) {
          await tx.milestone.updateMany({
            where: { id: claim.milestoneId, projectId, invoiceStatus: "INVOICE_READY" },
            data: { invoiceStatus: "UNINVOICED" },
          });
        }
        if (claim.stageId && !others.some((o: any) => o.stageId === claim.stageId)) {
          await tx.stage.updateMany({
            where: { id: claim.stageId, milestone: { projectId }, invoiceRequestStatus: "APPROVED" },
            data: { invoiceRequestStatus: "UNINVOICED" },
          });
        }
      }
    }

    await logAudit(
      "UPDATE",
      "ClaimQuantityReservation",
      invoiceRequestId,
      `Released ${active.length} quantity reservations on claim ${claim.code} (status -> REJECTED): ${cleanReason}`,
      actor,
      tx
    );
    return { releasedCount: active.length };
  });
}

export async function updateCloseoutChecklist(projectId: string, body: any, actor: any) {
  if (!hasPermission(actor?.role, "projects", "approve") && !hasPermission(actor?.role, "finance", "approve") && !hasPermission(actor?.role, "projects", "edit")) {
    throw projectFault("Permission required to update closeout gates.", 403);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const existing = await tx.projectCloseoutChecklist.findUnique({ where: { projectId } });

    const canApprove = hasPermission(actor?.role,"projects","approve") || hasPermission(actor?.role,"finance","approve");
    for (const key of ["contractVerified","punchListClosed","asBuiltDocsApproved"]) {
      if (body[key] !== undefined && typeof body[key] !== "boolean") throw projectFault(key+" must be true or false.");
    }
    const finalAcceptanceStatus = body.finalAcceptanceStatus === undefined ? existing?.finalAcceptanceStatus ?? "PENDING" : body.finalAcceptanceStatus;
    const retentionReleaseStatus = body.retentionReleaseStatus === undefined ? existing?.retentionReleaseStatus ?? "LOCKED" : body.retentionReleaseStatus;
    if (!["PENDING","APPROVED"].includes(finalAcceptanceStatus) || !["LOCKED","ELIGIBLE","APPROVED","COLLECTED"].includes(retentionReleaseStatus))
      throw projectFault("Invalid acceptance or retention status.");
    if (!canApprove) {
      for (const key of ["contractVerified","punchListClosed","asBuiltDocsApproved"] as const) {
        if (body[key] !== undefined && body[key] !== Boolean((existing as any)?.[key] ?? false))
          throw projectFault("Project or finance approval required to change "+key+".",403);
      }
    }
    if (!canApprove && (body.finalAcceptanceStatus !== undefined || body.finalAcceptanceDate !== undefined || body.retentionReleaseStatus !== undefined))
      throw projectFault("Project or finance approval required.",403);
    if (!canApprove && body.retentionPct !== undefined) {
      const nextRetention = finiteNumber(body.retentionPct, "retentionPct", 100);
      if (existing?.retentionPct === null || existing?.retentionPct === undefined || Math.abs(nextRetention - Number(existing.retentionPct)) > 1e-6) {
        throw projectFault("Project or finance approval required to change project retention rate.", 403, "RETENTION_OVERRIDE_FORBIDDEN");
      }
    }
    if (!canApprove && body.advancePaymentPct !== undefined) {
      const nextAdv = finiteNumber(body.advancePaymentPct, "advancePaymentPct", 100);
      if (existing?.advancePaymentPct === null || existing?.advancePaymentPct === undefined || Math.abs(nextAdv - Number(existing.advancePaymentPct)) > 1e-6) {
        throw projectFault("Project or finance approval required to change project advance payment rate.", 403);
      }
    }
    if (existing?.retentionReleaseStatus === "COLLECTED" && retentionReleaseStatus !== "COLLECTED")
      throw projectFault("Collected retention cannot be reopened from the checklist.",409);
    if (retentionReleaseStatus === "COLLECTED" && !["APPROVED","COLLECTED"].includes(existing?.retentionReleaseStatus ?? ""))
      throw projectFault("Approve retention before recording collection.",409);
    const punchListClosed = body.punchListClosed ?? existing?.punchListClosed ?? false;
    const asBuiltDocsApproved = body.asBuiltDocsApproved ?? existing?.asBuiltDocsApproved ?? false;
    const contractVerified = body.contractVerified ?? existing?.contractVerified ?? false;
    if ((punchListClosed || finalAcceptanceStatus === "APPROVED") &&
        await tx.projectSnagItem.count({where:{projectId,status:{not:"VERIFIED_CLOSED"}}}))
      throw projectFault("Verify and close all outstanding snags before final acceptance or punch-list closure.",409);
    if (body.retentionClaimId != null && (typeof body.retentionClaimId !== "string" ||
        !await tx.invoiceRequest.findFirst({where:{id:body.retentionClaimId,projectId,requestType:"RETENTION_RELEASE",status:{not:"REJECTED"}}})))
      throw projectFault("Select a valid retention release claim for this project.");

    if (["ELIGIBLE", "APPROVED", "COLLECTED"].includes(retentionReleaseStatus)) {
      if (!hasPermission(actor?.role, "finance", "approve") && !hasPermission(actor?.role, "projects", "approve")) {
        throw projectFault("Financial/Executive approval required to release retention.", 403);
      }
      if (!contractVerified || finalAcceptanceStatus !== "APPROVED" || !punchListClosed || !asBuiltDocsApproved) {
        throw projectFault(
          "Retention release requires: (1) Contract terms verified, (2) Final Acceptance approved, (3) Punch-list closed, and (4) As-built documents approved.",
          409,
          "RETENTION_PREREQUISITES_INCOMPLETE"
        );
      }
    }

    if (body.retentionReleaseAmount !== undefined) {
      const requestedRelease = finiteNumber(body.retentionReleaseAmount, "retentionReleaseAmount");
      const linkedClaimId = body.retentionClaimId !== undefined ? body.retentionClaimId : existing?.retentionClaimId;
      const retentionSummary = await getAvailableRetention(tx, {
        projectId,
        excludeClaimId: linkedClaimId || null,
      });
      if (requestedRelease > retentionSummary.available + 0.001) {
        throw projectFault(
          `Retention release (SAR ${requestedRelease.toFixed(2)}) exceeds retention actually held (SAR ${retentionSummary.available.toFixed(2)}).`,
          409,
          "RETENTION_RELEASE_EXCEEDS_HELD"
        );
      }
    }

    const data = {
      milestoneCode: body.milestoneCode !== undefined ? body.milestoneCode : existing?.milestoneCode || "A150",
      finalAcceptanceStatus,
      finalAcceptanceDate: body.finalAcceptanceDate !== undefined ? validDate(body.finalAcceptanceDate, "finalAcceptanceDate") : existing?.finalAcceptanceDate,
      punchListClosed,
      asBuiltDocsApproved,
      retentionReleaseStatus,
      retentionReleaseAmount: body.retentionReleaseAmount !== undefined ? finiteNumber(body.retentionReleaseAmount, "retentionReleaseAmount") : (existing?.retentionReleaseAmount || 0),
      retentionReleaseDate: body.retentionReleaseDate !== undefined ? validDate(body.retentionReleaseDate, "retentionReleaseDate") : existing?.retentionReleaseDate,
      retentionClaimId: body.retentionClaimId !== undefined ? body.retentionClaimId : existing?.retentionClaimId,
      contractVerified,
      advancePaymentPct: body.advancePaymentPct !== undefined ? finiteNumber(body.advancePaymentPct, "advancePaymentPct", 100) : existing?.advancePaymentPct,
      retentionPct: body.retentionPct !== undefined ? finiteNumber(body.retentionPct, "retentionPct", 100) : existing?.retentionPct,
      reviewNotes: body.reviewNotes !== undefined ? String(body.reviewNotes) : existing?.reviewNotes,
    };

    const saved = existing
      ? await tx.projectCloseoutChecklist.update({ where: { projectId }, data })
      : await tx.projectCloseoutChecklist.create({ data: { projectId, ...data } });

    await logAudit(
      "UPDATE",
      "ProjectCloseoutChecklist",
      saved.id,
      `Updated closeout checklist: FinalAcceptance=${saved.finalAcceptanceStatus}, PunchList=${saved.punchListClosed}, AsBuilts=${saved.asBuiltDocsApproved}, Retention=${saved.retentionReleaseStatus}`,
      actor,
      tx
    );
    return saved;
  });
}
