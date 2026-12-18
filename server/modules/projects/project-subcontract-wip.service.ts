import {
  generateCode,
  roundHalala,
  logAudit,
  getSystemSettings,
  withSerializableTransaction,
  shouldMask,
} from "../../utils";
import { lockProject, projectFault, finiteNumber, recalculateCosts, validDate } from "../../services/project-controls";
import { projectOperation } from "../../services/project-operation";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { computeProjectCostControlLedger } from "./project-cost-control.service";

/**
 * Wave P5: Subcontractor Management (Agreements, IPCs, Sub-Retention 2160, Backcharges)
 * & Monthly IFRS 15 / Percentage-of-Completion (PoC) WIP Revenue Recognition (1270 / 2155).
 */

/** Current moment shifted to Saudi time (UTC+3); read it with the UTC getters / toISOString. */
function saudiNow(): Date {
  return new Date(Date.now() + 3 * 60 * 60 * 1000);
}

async function getOrCreateGlAccount(
  tx: any,
  def: { code: string; name: string; nameAr: string; type: string; category: string }
) {
  let acc = await tx.account.findUnique({ where: { code: def.code } });
  if (!acc) {
    acc = await tx.account.create({
      data: {
        code: def.code,
        name: def.name,
        nameAr: def.nameAr,
        type: def.type,
        category: def.category,
        balance: 0,
      },
    });
  }
  return acc;
}

export async function listProjectSubcontracts(db: any, projectId: string) {
  const rows = await db.subcontract.findMany({
    where: { projectId },
    include: {
      vendor: { select: { id: true, code: true, name: true, type: true } },
      stage: { select: { id: true, code: true, name: true } },
      ipcs: { orderBy: { createdAt: "desc" } },
      backcharges: { orderBy: { createdAt: "desc" } },
    },
    orderBy: { createdAt: "desc" },
  });

  const enriched = rows.map((sub: any) => {
    const approvedIpcs = (sub.ipcs || []).filter((i: any) => ["APPROVED", "PAID"].includes(i.status));
    const certifiedToDate = roundHalala(
      approvedIpcs.reduce((s: number, i: any) => s + Number(i.currentWorkVal || 0), 0)
    );
    const retentionHeld = roundHalala(
      approvedIpcs.reduce((s: number, i: any) => s + Number(i.retentionDeducted || 0), 0)
    );
    const openBackcharges = roundHalala(
      (sub.backcharges || [])
        .filter((b: any) => b.status === "OPEN")
        .reduce((s: number, b: any) => s + Number(b.amount || 0), 0)
    );
    const remainingCommitment = roundHalala(Math.max(0, Number(sub.contractValue || 0) - certifiedToDate));
    return {
      ...sub,
      certifiedToDate,
      retentionHeld,
      openBackcharges,
      remainingCommitment,
    };
  });

  return {
    subcontracts: enriched,
    summary: {
      count: enriched.length,
      totalContractValue: roundHalala(enriched.reduce((s: number, r: any) => s + Number(r.contractValue || 0), 0)),
      totalCertified: roundHalala(enriched.reduce((s: number, r: any) => s + r.certifiedToDate, 0)),
      totalRemainingCommitment: roundHalala(enriched.reduce((s: number, r: any) => s + r.remainingCommitment, 0)),
      totalRetentionHeld: roundHalala(enriched.reduce((s: number, r: any) => s + r.retentionHeld, 0)),
    },
  };
}

export async function createSubcontract(projectId: string, body: any, actor: any) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Project financial subcontract management is restricted for this role.", 403);
  }
  const title = String(body.title || "").trim();
  const vendorId = String(body.vendorId || "").trim();
  if (!title || !vendorId) {
    throw projectFault("Subcontract title and vendorId are required.", 400);
  }
  const contractValue = finiteNumber(body.contractValue ?? 0, "contractValue");
  if (contractValue <= 0) throw projectFault("Subcontract contractValue must be greater than zero.", 400);
  const retentionPct = finiteNumber(body.retentionPct ?? 10, "retentionPct", 50);
  const advanceAmount = finiteNumber(body.advanceAmount ?? 0, "advanceAmount");
  const advanceRecoveryPct = finiteNumber(body.advanceRecoveryPct ?? 0, "advanceRecoveryPct", 100);
  const startDate = body.startDate ? validDate(body.startDate, "startDate") : null;
  const endDate = body.endDate ? validDate(body.endDate, "endDate") : null;
  if (startDate && endDate && startDate > endDate) {
    throw projectFault("Subcontract endDate cannot precede startDate.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const vendor = await tx.client.findUnique({ where: { id: vendorId }, select: { id: true, name: true } });
    if (!vendor) throw projectFault("Selected subcontractor vendor not found.", 404);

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

    const code = await generateCode("SUB", "projects", undefined, tx);
    const created = await tx.subcontract.create({
      data: {
        code,
        projectId,
        stageId,
        vendorId: vendor.id,
        title,
        trade: String(body.trade || "Civil").trim() || "Civil",
        contractValue: roundHalala(contractValue),
        retentionPct,
        advanceAmount: roundHalala(advanceAmount),
        advanceRecoveryPct,
        startDate,
        endDate,
        status: "ACTIVE",
        notes: body.notes ? String(body.notes).trim() : null,
      },
      include: {
        vendor: { select: { id: true, code: true, name: true } },
        stage: { select: { id: true, code: true, name: true } },
      },
    });

    await logAudit(
      "CREATE",
      "Subcontract",
      created.id,
      `Awarded Subcontract ${created.code} to ${vendor.name} (${created.trade}) for SAR ${created.contractValue.toFixed(2)}`,
      actor,
      tx
    );
    return created;
  });
}

export async function createSubcontractBackcharge(
  projectId: string,
  subcontractId: string,
  body: any,
  actor: any
) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Backcharge entry is restricted for this role.", 403);
  }
  const description = String(body.description || "").trim();
  if (!description) throw projectFault("Backcharge description is required.", 400);
  const amount = finiteNumber(body.amount ?? 0, "amount");
  if (amount <= 0) throw projectFault("Backcharge amount must be greater than zero.", 400);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const sub = await tx.subcontract.findFirst({ where: { id: subcontractId, projectId } });
    if (!sub) throw projectFault("Subcontract not found on this project.", 404);

    const code = await generateCode("SBC", "projects", undefined, tx);
    const created = await tx.subcontractBackcharge.create({
      data: {
        code,
        subcontractId: sub.id,
        projectId,
        description,
        amount: roundHalala(amount),
        status: "OPEN",
        createdBy: actor?.name || actor?.email || actor?.role || "PM",
      },
    });
    await logAudit(
      "CREATE",
      "SubcontractBackcharge",
      created.id,
      `Logged backcharge ${created.code} on ${sub.code} for SAR ${created.amount.toFixed(2)}: ${description}`,
      actor,
      tx
    );
    return created;
  });
}

export async function createSubcontractIpc(
  projectId: string,
  subcontractId: string,
  body: any,
  actor: any
) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Subcontractor IPC submission is restricted for this role.", 403);
  }
  const periodLabel = String(body.periodLabel || new Date().toISOString().slice(0, 7)).trim();
  const cumulativeWorkVal = finiteNumber(body.cumulativeWorkVal ?? 0, "cumulativeWorkVal");
  if (cumulativeWorkVal <= 0) throw projectFault("cumulativeWorkVal must be greater than zero.", 400);
  const advanceDeducted = finiteNumber(body.advanceDeducted ?? 0, "advanceDeducted");
  const applyOpenBackcharges = body.applyOpenBackcharges !== false;

  // Fetch VAT rate BEFORE opening serializable SQLite tx to prevent lock contention
  const settings = await getSystemSettings();
  const vatRate = body.applyVat === false ? 0 : Number(settings.vatRate ?? 0.15);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const sub = await tx.subcontract.findFirst({
      where: { id: subcontractId, projectId },
      include: {
        ipcs: { where: { status: { not: "REJECTED" } } },
        backcharges: { where: { status: "OPEN" } },
      },
    });
    if (!sub) throw projectFault("Subcontract not found on this project.", 404);
    if (sub.status !== "ACTIVE") {
      throw projectFault(`Cannot submit IPC on subcontract ${sub.code} in '${sub.status}' status.`, 409);
    }
    if (sub.ipcs.some((i: any) => i.status === "PENDING")) {
      throw projectFault("An existing PENDING Subcontractor IPC must be reviewed before submitting another.", 409);
    }

    const previousWorkVal = roundHalala(
      sub.ipcs.reduce((max: number, i: any) => Math.max(max, Number(i.cumulativeWorkVal || 0)), 0)
    );
    if (cumulativeWorkVal <= previousWorkVal) {
      throw projectFault(
        `Cumulative work value (SAR ${cumulativeWorkVal}) must exceed previous certified cumulative (SAR ${previousWorkVal}).`,
        400
      );
    }
    if (cumulativeWorkVal > Number(sub.contractValue || 0) + 0.001) {
      throw projectFault(
        `Cumulative work value (SAR ${cumulativeWorkVal}) exceeds subcontract ceiling (SAR ${sub.contractValue}).`,
        409
      );
    }

    const advanceIssued = roundHalala(Number(sub.advanceAmount || 0));
    const advanceAlreadyRecovered = roundHalala(
      sub.ipcs.reduce((s: number, i: any) => s + Number(i.advanceDeducted || 0), 0)
    );
    const remainingAdvance = roundHalala(Math.max(0, advanceIssued - advanceAlreadyRecovered));
    if (advanceDeducted > remainingAdvance + 0.001) {
      throw projectFault(
        `advanceDeducted (SAR ${advanceDeducted}) exceeds the remaining unrecovered advance (SAR ${remainingAdvance}) on subcontract ${sub.code}.`,
        400
      );
    }

    const currentWorkVal = roundHalala(cumulativeWorkVal - previousWorkVal);
    const retentionDeducted = roundHalala((currentWorkVal * Number(sub.retentionPct || 0)) / 100);
    const backchargesDeducted = applyOpenBackcharges
      ? roundHalala(sub.backcharges.reduce((s: number, b: any) => s + Number(b.amount || 0), 0))
      : 0;

    const netPayable = roundHalala(currentWorkVal - retentionDeducted - advanceDeducted - backchargesDeducted);
    if (netPayable < 0) {
      throw projectFault(
        `Deductions (retention ${retentionDeducted} + advance ${advanceDeducted} + backcharges ${backchargesDeducted}) exceed current work value (${currentWorkVal}).`,
        400
      );
    }
    const vatAmount = roundHalala(netPayable * vatRate);
    const grossPayable = roundHalala(netPayable + vatAmount);

    const code = await generateCode("SIPC", "projects", undefined, tx);
    const created = await tx.subcontractIpc.create({
      data: {
        code,
        subcontractId: sub.id,
        projectId,
        periodLabel,
        cumulativeWorkVal: roundHalala(cumulativeWorkVal),
        previousWorkVal,
        currentWorkVal,
        retentionDeducted,
        advanceDeducted: roundHalala(advanceDeducted),
        backchargesDeducted,
        netPayable,
        vatAmount,
        grossPayable,
        status: "PENDING",
        submittedById: actor?.id || null,
        notes: body.notes ? String(body.notes).trim() : null,
      },
    });

    await logAudit(
      "CREATE",
      "SubcontractIpc",
      created.id,
      `Submitted Subcontractor IPC ${created.code} on ${sub.code}: Current SAR ${currentWorkVal.toFixed(2)}, Net Payable SAR ${netPayable.toFixed(2)}`,
      actor,
      tx
    );
    return created;
  });
}

export async function approveSubcontractIpc(projectId: string, ipcId: string, actor: any) {
  return withSerializableTransaction(async (tx) => {
    const project = await lockProject(tx, projectId);
    const ipc = await tx.subcontractIpc.findFirst({
      where: { id: ipcId, projectId },
      include: { subcontract: { include: { vendor: true } } },
    });
    if (!ipc) throw projectFault("Subcontractor IPC not found on this project.", 404);
    if (ipc.status !== "PENDING") {
      throw projectFault(`Subcontractor IPC ${ipc.code} is already ${ipc.status}.`, 400);
    }
    if (ipc.submittedById && actor?.id && ipc.submittedById === actor.id) {
      throw projectFault(
        "Segregation of Duties violation: The submitter of a Subcontractor IPC cannot self-approve it.",
        403
      );
    }

    const entryDate = new Date();
    await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    // 1. Mark ONLY the OPEN backcharges that existed at submission time as deducted
    if (ipc.backchargesDeducted > 0) {
      const eligibleBackcharges = await tx.subcontractBackcharge.findMany({
        where: { subcontractId: ipc.subcontractId, status: "OPEN", createdAt: { lte: ipc.createdAt } },
        select: { id: true, amount: true },
      });
      const eligibleSum = roundHalala(eligibleBackcharges.reduce((s: number, b: any) => s + Number(b.amount || 0), 0));
      if (Math.abs(eligibleSum - Number(ipc.backchargesDeducted || 0)) > 0.01) {
        throw projectFault("Open backcharges changed since submission; reject and resubmit this IPC.", 409);
      }
      await tx.subcontractBackcharge.updateMany({
        where: { id: { in: eligibleBackcharges.map((b: any) => b.id) }, status: "OPEN" },
        data: { status: "DEDUCTED", deductedInIpcId: ipc.id },
      });
    }

    // 2. Post ProjectCost (Subcontractor) & recalculateCosts
    const netDirectCost = roundHalala(ipc.currentWorkVal - ipc.backchargesDeducted);
    const pcCode = await generateCode("PC", "projects", undefined, tx);
    const pc = await projectOperation(tx, "projectCost", "create", {
      data: {
        code: pcCode,
        projectId,
        stageId: ipc.subcontract.stageId || null,
        category: "Subcontractor",
        description: `Subcontractor IPC ${ipc.code} (${ipc.subcontract.code} — ${ipc.subcontract.vendor?.name || "Vendor"}) [${ipc.periodLabel}]`,
        quantity: 1,
        unit: "IPC",
        unitCost: netDirectCost,
        estimatedCost: 0,
        actualCost: netDirectCost,
        supplier: ipc.subcontract.vendor?.name || "Subcontractor",
        reference: ipc.code,
        sourceModule: "SUBCONTRACT",
        sourceKey: `SUB-IPC-${ipc.id}`,
        notes: ipc.notes || null,
      },
    });
    await recalculateCosts(tx, projectId);

    // 3. Post Balanced SOCPA GL Journal:
    //    Dr 5010 Direct Project Costs (netDirectCost)
    //    Dr 1050 Input VAT Recoverable (vatAmount)
    //    Cr 2010 Accounts Payable (grossPayable)
    //    Cr 2160 Subcontractor Retention Payable (retentionDeducted)
    //    Cr 1255 Subcontractor Advances Receivable (advanceDeducted)
    const cogsAcc = await getOrCreateGlAccount(tx, {
      code: "5010",
      name: "Direct Project Costs (Materials & Subcontractors)",
      nameAr: "التكاليف المباشرة للمشاريع (مواد ومقاولي باطن)",
      type: "EXPENSE",
      category: "DIRECT_COSTS",
    });
    const inputVatAcc =
      ipc.vatAmount > 0
        ? await getOrCreateGlAccount(tx, {
            code: "1050",
            name: "VAT Input Tax Recoverable (ZATCA)",
            nameAr: "ضريبة القيمة المضافة المدخلات المستردة",
            type: "ASSET",
            category: "CURRENT_ASSETS",
          })
        : null;
    const apAcc = await getOrCreateGlAccount(tx, {
      code: "2010",
      name: "Accounts Payable / GRNI Clearing",
      nameAr: "الموردون والذمم الدائنة / حساب وسيط استلام البضائع",
      type: "LIABILITY",
      category: "CURRENT_LIABILITIES",
    });
    const subRetAcc =
      ipc.retentionDeducted > 0
        ? await getOrCreateGlAccount(tx, {
            code: "2160",
            name: "Subcontractor Retention Payable",
            nameAr: "محتجزات ضمان مقاولي الباطن المستحقة",
            type: "LIABILITY",
            category: "CURRENT_LIABILITIES",
          })
        : null;
    const subAdvAcc =
      ipc.advanceDeducted > 0
        ? await getOrCreateGlAccount(tx, {
            code: "1255",
            name: "Subcontractor Advances Receivable",
            nameAr: "دفعات مقدمة لمقاولي الباطن",
            type: "ASSET",
            category: "CURRENT_ASSETS",
          })
        : null;

    const lines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [
      {
        accountId: cogsAcc.id,
        debit: netDirectCost,
        credit: 0,
        description: `Dr 5010 Subcontractor Direct Cost: ${ipc.code} (${project.code})`,
      },
    ];
    const deltas: Array<{ accountId: string; delta: number }> = [{ accountId: cogsAcc.id, delta: netDirectCost }];

    if (ipc.vatAmount > 0 && inputVatAcc) {
      lines.push({
        accountId: inputVatAcc.id,
        debit: ipc.vatAmount,
        credit: 0,
        description: `Dr 1050 Input VAT Recoverable: ${ipc.code}`,
      });
      deltas.push({ accountId: inputVatAcc.id, delta: ipc.vatAmount });
    }
    if (ipc.grossPayable > 0) {
      lines.push({
        accountId: apAcc.id,
        debit: 0,
        credit: ipc.grossPayable,
        description: `Cr 2010 Accounts Payable (${ipc.subcontract.vendor?.name || "Subcontractor"}): ${ipc.code}`,
      });
      deltas.push({ accountId: apAcc.id, delta: ipc.grossPayable });
    }
    if (ipc.retentionDeducted > 0 && subRetAcc) {
      lines.push({
        accountId: subRetAcc.id,
        debit: 0,
        credit: ipc.retentionDeducted,
        description: `Cr 2160 Subcontractor Retention Payable (${ipc.subcontract.retentionPct}%): ${ipc.code}`,
      });
      deltas.push({ accountId: subRetAcc.id, delta: ipc.retentionDeducted });
    }
    if (ipc.advanceDeducted > 0 && subAdvAcc) {
      lines.push({
        accountId: subAdvAcc.id,
        debit: 0,
        credit: ipc.advanceDeducted,
        description: `Cr 1255 Subcontractor Advance Recovery: ${ipc.code}`,
      });
      deltas.push({ accountId: subAdvAcc.id, delta: -ipc.advanceDeducted });
    }

    const totalDebit = roundHalala(lines.reduce((s, l) => s + l.debit, 0));
    const totalCredit = roundHalala(lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(totalDebit - totalCredit) >= 0.01) {
      throw new Error(`Unbalanced Subcontractor IPC GL entry: Dr ${totalDebit} !== Cr ${totalCredit}`);
    }

    const jvCode = await AccountingAutomationService.generateJvCode("JV-SUB", tx);
    const jv = await tx.journalEntry.create({
      data: {
        code: jvCode,
        entryDate,
        description: `Subcontractor IPC ${ipc.code} (${ipc.subcontract.code}) for Project ${project.code}`,
        referenceType: "SUBCONTRACT_IPC",
        referenceId: ipc.id,
        status: "POSTED",
        totalDebit,
        totalCredit,
        lines: { create: lines },
      },
      include: { lines: { include: { account: true } } },
    });

    for (const d of deltas) {
      if (Math.abs(d.delta) < 0.0001) continue;
      await tx.account.update({
        where: { id: d.accountId },
        data: { balance: { increment: roundHalala(d.delta) } },
      });
    }

    const approvedIpc = await tx.subcontractIpc.update({
      where: { id: ipc.id },
      data: {
        status: "APPROVED",
        approvedBy: actor?.name || actor?.email || actor?.role || "Approver",
        journalEntryId: jv.id,
        projectCostId: pc.id,
      },
    });

    await logAudit(
      "APPROVE",
      "SubcontractIpc",
      ipc.id,
      `Approved Subcontractor IPC ${ipc.code}: ProjectCost SAR ${netDirectCost.toFixed(2)}, GL ${jv.code} (AP SAR ${ipc.grossPayable.toFixed(2)}, Ret 2160 SAR ${ipc.retentionDeducted.toFixed(2)})`,
      actor,
      tx
    );

    return { ipc: approvedIpc, projectCost: pc, journalEntry: jv };
  });
}

export async function rejectSubcontractIpc(projectId: string, ipcId: string, reason: any, actor: any) {
  const cleanReason = String(reason ?? "").trim();
  if (cleanReason.length < 5) {
    throw projectFault("A rejection reason of at least 5 characters is required.", 400);
  }
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const ipc = await tx.subcontractIpc.findFirst({ where: { id: ipcId, projectId } });
    if (!ipc) throw projectFault("Subcontractor IPC not found on this project.", 404);
    if (ipc.status !== "PENDING") {
      throw projectFault(`Subcontractor IPC ${ipc.code} is already ${ipc.status} and cannot be rejected.`, 409);
    }
    const rejectedBy = actor?.name || actor?.email || actor?.role || "Approver";
    const rejected = await tx.subcontractIpc.update({
      where: { id: ipc.id },
      data: {
        status: "REJECTED",
        notes: [ipc.notes, `[REJECTED by ${rejectedBy}] ${cleanReason}`].filter(Boolean).join("\n"),
      },
    });
    await logAudit(
      "REJECT",
      "SubcontractIpc",
      ipc.id,
      `Rejected Subcontractor IPC ${ipc.code}: ${cleanReason}`,
      actor,
      tx
    );
    return rejected;
  });
}

export async function waiveSubcontractBackcharge(
  projectId: string,
  subcontractId: string,
  backchargeId: string,
  reason: any,
  actor: any
) {
  if (shouldMask(actor?.role, "projects")) {
    throw projectFault("Backcharge waiver is restricted for this role.", 403);
  }
  const cleanReason = String(reason ?? "").trim();
  if (cleanReason.length < 10) {
    throw projectFault("A waiver reason of at least 10 characters is required.", 400);
  }
  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const bc = await tx.subcontractBackcharge.findFirst({
      where: { id: backchargeId, subcontractId, projectId },
    });
    if (!bc) throw projectFault("Backcharge not found on this subcontract.", 404);
    if (bc.status !== "OPEN") {
      throw projectFault(`Backcharge ${bc.code} is ${bc.status} and cannot be waived.`, 409);
    }
    const pendingIpc = await tx.subcontractIpc.findFirst({
      where: { subcontractId, status: "PENDING", backchargesDeducted: { gt: 0 }, createdAt: { gte: bc.createdAt } },
    });
    if (pendingIpc) {
      throw projectFault(
        `Backcharge ${bc.code} is included in PENDING IPC ${pendingIpc.code}; approve or reject that IPC first.`,
        409
      );
    }
    const waived = await tx.subcontractBackcharge.update({
      where: { id: bc.id },
      data: { status: "WAIVED" },
    });
    await logAudit(
      "UPDATE",
      "SubcontractBackcharge",
      bc.id,
      `Waived backcharge ${bc.code} (SAR ${Number(bc.amount).toFixed(2)}): ${cleanReason}`,
      actor,
      tx
    );
    return waived;
  });
}

/**
 * Wave P5: Monthly IFRS 15 / Percentage-of-Completion (PoC) WIP Revenue Recognition
 */
export async function runProjectWipRecognition(projectId: string, body: any, actor: any) {
  const periodMonth = String(body.periodMonth || saudiNow().toISOString().slice(0, 7)).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) {
    throw projectFault("periodMonth must be in YYYY-MM format.", 400);
  }
  if (periodMonth > saudiNow().toISOString().slice(0, 7)) {
    throw projectFault("periodMonth cannot be later than the current month.", 400);
  }
  const overrideUsed = body.overrideProgressPct !== undefined && body.overrideProgressPct !== "";
  const overrideReason = String(body.overrideReason ?? "").trim();
  if (overrideUsed && (typeof body.overrideReason !== "string" || overrideReason.length < 10)) {
    throw projectFault("overrideReason (at least 10 characters) is required when overrideProgressPct is used.", 400);
  }
  const entryDate = new Date(`${periodMonth}-28T12:00:00Z`);

  return withSerializableTransaction(async (tx) => {
    const project = await lockProject(tx, projectId, false);
    const existing = await tx.projectWipRun.findUnique({
      where: { projectId_periodMonth: { projectId, periodMonth } },
    });
    if (existing) {
      throw projectFault(
        `IFRS 15 WIP recognition has already been posted for ${project.code} in period ${periodMonth} (${existing.code}).`,
        409,
        "WIP_ALREADY_POSTED"
      );
    }

    const laterRun = await tx.projectWipRun.findFirst({
      where: { projectId, periodMonth: { gt: periodMonth } },
      select: { periodMonth: true },
    });
    if (laterRun) {
      throw projectFault("Post WIP runs in chronological order.", 409);
    }

    // Respect Locked Accounting Periods (throws 423 if period is closed!)
    await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    const ledger = await computeProjectCostControlLedger(tx, projectId);
    if (!ledger) throw projectFault("Project not found.", 404);

    const contractValue = ledger.currentContractValue;
    const certifiedProgressPct =
      overrideUsed
        ? finiteNumber(body.overrideProgressPct, "overrideProgressPct", 100)
        : ledger.evm.certifiedProgress > 0
          ? ledger.evm.certifiedProgress
          : ledger.evm.physicalProgress;

    const earnedRevenueToDate = roundHalala((contractValue * certifiedProgressPct) / 100);
    const billedRevenueToDate = ledger.billingPosition.totalProgressCertified;
    const rawDelta = roundHalala(earnedRevenueToDate - billedRevenueToDate);

    // Compute prior posted cumulative WIP net balance so monthly runs post ONLY the incremental IFRS 15 delta
    const latestPriorRun = await tx.projectWipRun.findFirst({
      where: { projectId, periodMonth: { lt: periodMonth } },
      orderBy: { periodMonth: "desc" },
    });
    const priorSignedWip = latestPriorRun
      ? latestPriorRun.wipPositionType === "UNBILLED_ASSET"
        ? roundHalala(Number(latestPriorRun.wipAmount || 0))
        : latestPriorRun.wipPositionType === "OVERBILLING_LIABILITY"
          ? -roundHalala(Number(latestPriorRun.wipAmount || 0))
          : 0
      : 0;
    const incrementalDelta = roundHalala(rawDelta - priorSignedWip);

    const wipPositionType: "UNBILLED_ASSET" | "OVERBILLING_LIABILITY" | "BALANCED" =
      rawDelta > 0.01 ? "UNBILLED_ASSET" : rawDelta < -0.01 ? "OVERBILLING_LIABILITY" : "BALANCED";
    const wipAmount = roundHalala(Math.abs(rawDelta));
    let journalEntry: any = null;

    if (Math.abs(incrementalDelta) > 0.01) {
      const unbilledAcc = await getOrCreateGlAccount(tx, {
        code: "1270",
        name: "Unbilled Contract Revenue (WIP Contract Asset)",
        nameAr: "إيرادات عقود غير مفوترة (أصول عقود قيد التنفيذ)",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      });
      const overbillAcc = await getOrCreateGlAccount(tx, {
        code: "2155",
        name: "Billings in Excess of Earned Value (Contract Liability)",
        nameAr: "فوترة زائدة عن القيمة المكتسبة (التزامات عقود)",
        type: "LIABILITY",
        category: "CURRENT_LIABILITIES",
      });
      const revAcc = await getOrCreateGlAccount(tx, {
        code: "4010",
        name: "Contracting Revenue",
        nameAr: "إيرادات عقود المقاولات وتوريد القوى العاملة",
        type: "REVENUE",
        category: "REVENUE",
      });

      const targetAsset = rawDelta > 0.01 ? roundHalala(rawDelta) : 0;
      const priorAsset = priorSignedWip > 0.01 ? roundHalala(priorSignedWip) : 0;
      const assetChange = roundHalala(targetAsset - priorAsset); // +Dr 1270, -Cr 1270

      const targetLiab = rawDelta < -0.01 ? roundHalala(Math.abs(rawDelta)) : 0;
      const priorLiab = priorSignedWip < -0.01 ? roundHalala(Math.abs(priorSignedWip)) : 0;
      const liabChange = roundHalala(targetLiab - priorLiab); // +Cr 2155, -Dr 2155

      const jvLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [];
      if (assetChange > 0.01) {
        jvLines.push({
          accountId: unbilledAcc.id,
          debit: assetChange,
          credit: 0,
          description: `Dr 1270 Unbilled Revenue Asset delta (${project.code} ${periodMonth})`,
        });
      } else if (assetChange < -0.01) {
        jvLines.push({
          accountId: unbilledAcc.id,
          debit: 0,
          credit: roundHalala(Math.abs(assetChange)),
          description: `Cr 1270 Reverse prior Unbilled Revenue Asset (${project.code} ${periodMonth})`,
        });
      }
      if (liabChange > 0.01) {
        jvLines.push({
          accountId: overbillAcc.id,
          debit: 0,
          credit: liabChange,
          description: `Cr 2155 Billings in Excess of Cost & Earnings delta (${project.code} ${periodMonth})`,
        });
      } else if (liabChange < -0.01) {
        jvLines.push({
          accountId: overbillAcc.id,
          debit: roundHalala(Math.abs(liabChange)),
          credit: 0,
          description: `Dr 2155 Reverse prior Over-Billing Contract Liability (${project.code} ${periodMonth})`,
        });
      }
      if (incrementalDelta > 0.01) {
        jvLines.push({
          accountId: revAcc.id,
          debit: 0,
          credit: incrementalDelta,
          description: `Cr 4010 IFRS 15 PoC Incremental Revenue Recognition (${certifiedProgressPct}%)`,
        });
      } else if (incrementalDelta < -0.01) {
        jvLines.push({
          accountId: revAcc.id,
          debit: roundHalala(Math.abs(incrementalDelta)),
          credit: 0,
          description: `Dr 4010 IFRS 15 PoC Revenue Deferral / Reversal (${project.code} ${periodMonth})`,
        });
      }

      const totalDebit = roundHalala(jvLines.reduce((s, l) => s + l.debit, 0));
      const totalCredit = roundHalala(jvLines.reduce((s, l) => s + l.credit, 0));
      if (Math.abs(totalDebit - totalCredit) >= 0.01) {
        throw new Error(`Unbalanced WIP GL entry: Dr ${totalDebit} !== Cr ${totalCredit}`);
      }
      const jvCode = await AccountingAutomationService.generateJvCode("JV-WIP", tx);
      journalEntry = await tx.journalEntry.create({
        data: {
          code: jvCode,
          entryDate,
          description: `IFRS 15 PoC WIP Incremental Adjustment (${periodMonth}) for ${project.code} [Cumul: ${rawDelta.toFixed(2)}, Prior: ${priorSignedWip.toFixed(2)}]`,
          referenceType: "PROJECT_WIP",
          referenceId: `${projectId}-${periodMonth}`,
          status: "POSTED",
          totalDebit,
          totalCredit,
          lines: { create: jvLines },
        },
        include: { lines: { include: { account: true } } },
      });

      if (assetChange !== 0) {
        await tx.account.update({ where: { id: unbilledAcc.id }, data: { balance: { increment: assetChange } } });
      }
      if (liabChange !== 0) {
        await tx.account.update({ where: { id: overbillAcc.id }, data: { balance: { increment: liabChange } } });
      }
      if (incrementalDelta !== 0) {
        await tx.account.update({ where: { id: revAcc.id }, data: { balance: { increment: incrementalDelta } } });
      }
    }

    const runCode = await generateCode("WIP", "projects", undefined, tx);
    const run = await tx.projectWipRun.create({
      data: {
        code: runCode,
        projectId,
        periodMonth,
        contractValue,
        certifiedProgressPct,
        earnedRevenueToDate,
        billedRevenueToDate,
        wipPositionType,
        wipAmount,
        journalEntryId: journalEntry?.id || null,
        postedBy: actor?.name || actor?.email || actor?.role || "Finance",
      },
    });

    await logAudit(
      "CREATE",
      "ProjectWipRun",
      run.id,
      `Posted IFRS 15 WIP Run ${run.code} (${periodMonth}): ${wipPositionType} SAR ${wipAmount.toFixed(2)}${overrideUsed ? ` [override progress ${certifiedProgressPct}%: ${overrideReason}]` : ""}`,
      actor,
      tx
    );
    return { run, journalEntry };
  });
}
