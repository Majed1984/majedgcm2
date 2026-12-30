import { format } from "date-fns";
import { generateCode, logAudit, escapeHtml, withSerializableTransaction, roundHalala } from "../../utils";
import { lockProject, projectFault, validDate } from "../../services/project-controls";
import { accountingToday } from "../../lib/accounting-date";

/** Today's calendar date (YYYY-MM-DD) in ACCOUNTING_TIMEZONE (default Asia/Riyadh). */
function saudiToday(): string {
  return accountingToday();
}

/** Add whole months to a YYYY-MM-DD date, clamping to the last day of the target month. */
function addMonthsClamped(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const targetIndex = m - 1 + months;
  const ty = y + Math.floor(targetIndex / 12);
  const tm = ((targetIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ty, tm, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/**
 * Wave P6: Field Execution (Daily Site Reports, Engineering RFIs, Quality Snag/Punch List)
 * & Defects Liability Period (DLP) + Provisional/Final Acceptance Certificates (PAC / FAC).
 */

export async function getProjectFieldOpsOverview(db: any, projectId: string) {
  const [dailyReports, rfis, snags, dlpRecord, openSnagCount, openBlockingSnagCount] = await Promise.all([
    db.dailySiteReport.findMany({ where: { projectId }, orderBy: { reportDate: "desc" }, take: 50 }),
    db.projectRfi.findMany({
      where: { projectId },
      include: { stage: { select: { id: true, code: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.projectSnagItem.findMany({
      where: { projectId },
      include: { stage: { select: { id: true, code: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    db.projectDlpRecord.findUnique({ where: { projectId } }),
    // Gate counts come from the database, not the (truncated) display lists above.
    db.projectSnagItem.count({ where: { projectId, status: { not: "VERIFIED_CLOSED" } } }),
    db.projectSnagItem.count({
      where: { projectId, severity: { in: ["CRITICAL", "MAJOR"] }, status: { not: "VERIFIED_CLOSED" } },
    }),
  ]);

  const openRfis = rfis.filter((r: any) => r.status === "OPEN").length;
  const openSnags = Number(openSnagCount || 0);
  const openBlockingSnags = Number(openBlockingSnagCount || 0);

  // Wave M6: Reconcile DailySiteReport.manpowerCount against live Attendance + ProjectTimeEntry headcount
  const enrichedDailyReports = await Promise.all(
    dailyReports.map(async (dsr: any) => {
      const dateStr = String(dsr.reportDate || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        return { ...dsr, systemAttendanceCount: 0, headcountVariance: Number(dsr.manpowerCount || 0) };
      }
      const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
      const dayEnd = new Date(`${dateStr}T23:59:59.999Z`);
      const [attRows, pteRows] = await Promise.all([
        db.attendance.findMany({
          where: {
            work_date: { gte: dayStart, lte: dayEnd },
            attendance_status: { in: ["PRESENT", "LATE", "HALF_DAY"] },
            deployment_group: { project_id: projectId },
          },
          select: { worker_id: true },
        }),
        db.projectTimeEntry.findMany({
          where: {
            projectId,
            workDate: { gte: dayStart, lte: dayEnd },
            status: { not: "REJECTED" },
          },
          select: { workerId: true },
        }),
      ]);
      const distinctWorkers = new Set<string>([
        ...attRows.map((a: any) => a.worker_id),
        ...pteRows.map((p: any) => p.workerId),
      ]);
      const systemAttendanceCount = distinctWorkers.size;
      const headcountVariance = Number(dsr.manpowerCount || 0) - systemAttendanceCount;
      return { ...dsr, systemAttendanceCount, headcountVariance };
    })
  );

  return {
    dailyReports: enrichedDailyReports,
    rfis,
    snags,
    dlpRecord,
    summary: {
      dailyReportCount: dailyReports.length,
      openRfis,
      openSnags,
      openBlockingSnags,
      pacEligible: openBlockingSnags === 0,
      facEligible: openSnags === 0 && dlpRecord?.status === "IN_DLP",
    },
  };
}

export async function createDailySiteReport(projectId: string, body: any, actor: any) {
  const reportDate = validDate(body.reportDate || saudiToday(), "reportDate")!;
  if (reportDate > saudiToday()) throw projectFault("reportDate cannot be in the future.", 400);
  const workSummary = String(body.workSummary || "").trim();
  if (!workSummary) throw projectFault("workSummary is required for Daily Site Report.", 400);

  const manpowerCount = Math.max(0, parseInt(String(body.manpowerCount ?? 0), 10) || 0);
  if (manpowerCount > 20000) throw projectFault("manpowerCount must be between 0 and 20000.", 400);
  const equipmentCount = Math.max(0, parseInt(String(body.equipmentCount ?? 0), 10) || 0);
  const tempHighC =
    body.tempHighC !== undefined && body.tempHighC !== "" && body.tempHighC !== null
      ? Number(body.tempHighC)
      : null;

  if (tempHighC !== null && (!Number.isFinite(tempHighC) || tempHighC < -30 || tempHighC > 70)) {
    throw projectFault("tempHighC must be a number between -30 and 70.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const dup = await tx.dailySiteReport.findUnique({
      where: { projectId_reportDate: { projectId, reportDate } },
    });
    if (dup) {
      throw projectFault(`A Daily Site Report already exists for ${reportDate} (${dup.code}).`, 409);
    }

    const code = await generateCode("DSR", "projects", undefined, tx);
    const created = await tx.dailySiteReport.create({
      data: {
        code,
        projectId,
        reportDate,
        weather: String(body.weather || "Clear / Sunny").trim(),
        tempHighC: tempHighC !== null && Number.isFinite(tempHighC) ? tempHighC : null,
        manpowerCount,
        equipmentCount,
        workSummary,
        safetyNotes: body.safetyNotes ? String(body.safetyNotes).trim() : null,
        delaysNotes: body.delaysNotes ? String(body.delaysNotes).trim() : null,
        preparedBy: actor?.name || actor?.email || actor?.role || "Site Engineer",
      },
    });
    await logAudit("CREATE", "DailySiteReport", created.id, `Logged Daily Site Report ${created.code} for ${reportDate}`, actor, tx);
    return created;
  });
}

export async function createProjectRfi(projectId: string, body: any, actor: any) {
  const subject = String(body.subject || "").trim();
  const question = String(body.question || "").trim();
  if (!subject || !question) throw projectFault("RFI subject and question are required.", 400);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    let stageId: string | null = null;
    if (body.stageId) {
      const stg = await tx.stage.findUnique({ where: { id: String(body.stageId) }, include: { milestone: true } });
      if (!stg || stg.milestone?.projectId !== projectId) throw projectFault("Target stage does not belong to this project.", 400);
      stageId = stg.id;
    }

    const code = await generateCode("RFI", "projects", undefined, tx);
    const created = await tx.projectRfi.create({
      data: {
        code,
        projectId,
        stageId,
        subject,
        question,
        discipline: String(body.discipline || "Civil").trim(),
        priority: ["LOW", "NORMAL", "HIGH", "CRITICAL"].includes(String(body.priority || "NORMAL").toUpperCase())
          ? String(body.priority || "NORMAL").toUpperCase()
          : "NORMAL",
        status: "OPEN",
        dueDate: body.dueDate ? validDate(body.dueDate, "dueDate") : null,
        raisedBy: actor?.name || actor?.email || actor?.role || "Engineer",
      },
      include: { stage: { select: { id: true, code: true, name: true } } },
    });
    await logAudit("CREATE", "ProjectRfi", created.id, `Raised RFI ${created.code}: ${subject}`, actor, tx);
    return created;
  });
}

export async function answerProjectRfi(projectId: string, rfiId: string, body: any, actor: any) {
  const response = String(body.response || "").trim();
  const nextStatus = String(body.status || "ANSWERED").trim().toUpperCase();
  if (!["ANSWERED", "CLOSED"].includes(nextStatus)) {
    throw projectFault("RFI decision status must be ANSWERED or CLOSED.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    const existing = await tx.projectRfi.findFirst({ where: { id: rfiId, projectId } });
    if (!existing) throw projectFault("RFI not found on this project.", 404);
    if (existing.status === "CLOSED") {
      throw projectFault(`RFI ${existing.code} is already CLOSED and cannot be modified.`, 409);
    }
    if (existing.status === "ANSWERED" && nextStatus === "ANSWERED") {
      throw projectFault(`RFI ${existing.code} has already been answered.`, 409);
    }
    if (existing.status === "OPEN" && !response) {
      throw projectFault("An engineering response is required to answer or close an open RFI.", 400);
    }

    const updated = await tx.projectRfi.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        ...(existing.status === "OPEN" ? {
          response, answeredBy: actor?.name || actor?.email || actor?.role || "Consultant", answeredAt: new Date()
        } : {}),
      },
    });
    await logAudit("UPDATE", "ProjectRfi", updated.id, `Updated RFI ${updated.code} to ${nextStatus}`, actor, tx);
    return updated;
  });
}

export async function createProjectSnag(projectId: string, body: any, actor: any) {
  const title = String(body.title || "").trim();
  if (!title) throw projectFault("Snag item title is required.", 400);
  const severity = String(body.severity || "MINOR").trim().toUpperCase();
  if (!["MINOR", "MAJOR", "CRITICAL"].includes(severity)) {
    throw projectFault("Snag severity must be MINOR, MAJOR, or CRITICAL.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId);
    let stageId: string | null = null;
    if (body.stageId) {
      const stg = await tx.stage.findUnique({ where: { id: String(body.stageId) }, include: { milestone: true } });
      if (!stg || stg.milestone?.projectId !== projectId) throw projectFault("Target stage does not belong to this project.", 400);
      stageId = stg.id;
    }

    const dlpForSnag = await tx.projectDlpRecord.findUnique({ where: { projectId } });
    if (dlpForSnag?.status === "FAC_ISSUED") {
      throw projectFault("Cannot log new snags after Final Acceptance (FAC) has been issued.", 409);
    }

    const code = await generateCode("SNG", "projects", undefined, tx);
    const created = await tx.projectSnagItem.create({
      data: {
        code,
        projectId,
        stageId,
        title,
        location: body.location ? String(body.location).trim() : null,
        discipline: String(body.discipline || "Civil").trim(),
        severity,
        status: "OPEN",
        assignedTo: body.assignedTo ? String(body.assignedTo).trim() : null,
        dueDate: body.dueDate ? validDate(body.dueDate, "dueDate") : null,
        createdBy: actor?.name || actor?.email || actor?.role || "QA/QC",
      },
      include: { stage: { select: { id: true, code: true, name: true } } },
    });
    await logAudit("CREATE", "ProjectSnagItem", created.id, `Logged ${severity} Snag ${created.code}: ${title}`, actor, tx);
    return created;
  });
}

export async function updateProjectSnagStatus(projectId: string, snagId: string, body: any, actor: any) {
  const nextStatus = String(body.status || "").trim().toUpperCase();
  if (!["OPEN", "IN_PROGRESS", "RECTIFIED", "VERIFIED_CLOSED"].includes(nextStatus)) {
    throw projectFault("Invalid snag status. Must be OPEN, IN_PROGRESS, RECTIFIED, or VERIFIED_CLOSED.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const existing = await tx.projectSnagItem.findFirst({ where: { id: snagId, projectId } });
    if (!existing) throw projectFault("Snag item not found on this project.", 404);
    const SNAG_TRANSITIONS: Record<string, string[]> = {
      OPEN: ["IN_PROGRESS", "RECTIFIED"],
      IN_PROGRESS: ["OPEN", "RECTIFIED"],
      RECTIFIED: ["OPEN", "IN_PROGRESS", "VERIFIED_CLOSED"],
      VERIFIED_CLOSED: [],
    };
    if (existing.status === "VERIFIED_CLOSED") {
      throw projectFault(`Snag ${existing.code} is VERIFIED_CLOSED and cannot be reopened or modified.`, 409);
    }
    if (nextStatus !== existing.status && !(SNAG_TRANSITIONS[existing.status] || []).includes(nextStatus)) {
      throw projectFault(`Invalid snag transition ${existing.status} -> ${nextStatus}.`, 409);
    }

    const updated = await tx.projectSnagItem.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        rectificationNotes:
          body.rectificationNotes !== undefined ? String(body.rectificationNotes).trim() : existing.rectificationNotes,
        ...(nextStatus === "VERIFIED_CLOSED"
          ? {
              verifiedBy: actor?.name || actor?.email || actor?.role || "QA/QC",
              verifiedAt: new Date(),
            }
          : { verifiedBy: null, verifiedAt: null }),
      },
    });
    await logAudit("UPDATE", "ProjectSnagItem", updated.id, `Updated Snag ${updated.code} -> ${nextStatus}`, actor, tx);
    return updated;
  });
}

/**
 * Issue Provisional Acceptance Certificate (PAC) — starts DLP & gates on 0 open CRITICAL/MAJOR snags
 */
export async function issuePacCertificate(projectId: string, body: any, actor: any) {
  const pacDate = validDate(body.pacDate || saudiToday(), "pacDate")!;
  if (pacDate > saudiToday()) throw projectFault("pacDate cannot be in the future.", 400);
  const blank = (v: any) => v === undefined || v === null || v === "";
  const dlpMonths = blank(body.dlpMonths) ? 12 : Number(body.dlpMonths);
  if (!Number.isInteger(dlpMonths) || dlpMonths < 1 || dlpMonths > 60) {
    throw projectFault("dlpMonths must be an integer between 1 and 60.", 400);
  }
  const pacRetentionPct = blank(body.pacRetentionPct) ? 50 : Number(body.pacRetentionPct);
  if (!Number.isFinite(pacRetentionPct) || pacRetentionPct < 0 || pacRetentionPct > 100) {
    throw projectFault("pacRetentionPct must be a number between 0 and 100.", 400);
  }
  const facRetentionPct = roundHalala(100 - pacRetentionPct);
  const dlpEndDate = addMonthsClamped(pacDate, dlpMonths);

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const blockingSnags = await tx.projectSnagItem.count({
      where: {
        projectId,
        severity: { in: ["CRITICAL", "MAJOR"] },
        status: { not: "VERIFIED_CLOSED" },
      },
    });
    if (blockingSnags > 0) {
      throw projectFault(
        `Cannot issue Provisional Acceptance Certificate (PAC): ${blockingSnags} open CRITICAL/MAJOR snag(s) must be verified closed first.`,
        409,
        "OPEN_SNAGS_BLOCKING_PAC"
      );
    }

    const existing = await tx.projectDlpRecord.findUnique({ where: { projectId } });
    if (existing && (existing.status === "IN_DLP" || existing.status === "FAC_ISSUED")) {
      throw projectFault(
        `Provisional Acceptance Certificate (PAC) has already been issued (${existing.status}) and cannot be overwritten or downgraded.`,
        409,
        "PAC_ALREADY_ISSUED"
      );
    }
    const code = existing?.code || (await generateCode("DLP", "projects", undefined, tx));
    const dlp = await tx.projectDlpRecord.upsert({
      where: { projectId },
      update: {
        pacDate,
        dlpMonths,
        dlpEndDate,
        pacRetentionPct,
        facRetentionPct,
        status: "IN_DLP",
        pacSignedBy: actor?.name || actor?.email || actor?.role || "Approver",
        notes: body.notes ? String(body.notes).trim() : existing?.notes || null,
      },
      create: {
        code,
        projectId,
        pacDate,
        dlpMonths,
        dlpEndDate,
        pacRetentionPct,
        facRetentionPct,
        status: "IN_DLP",
        pacSignedBy: actor?.name || actor?.email || actor?.role || "Approver",
        notes: body.notes ? String(body.notes).trim() : null,
      },
    });

    await logAudit(
      "APPROVE",
      "ProjectDlpRecord",
      dlp.id,
      `Issued PAC (${dlp.code}) effective ${pacDate}; DLP ends ${dlpEndDate} (${dlpMonths} months, PAC/FAC retention split ${pacRetentionPct}%/${facRetentionPct}%)`,
      actor,
      tx
    );
    return dlp;
  });
}

/**
 * Issue Final Acceptance Certificate (FAC) — requires PAC issued & 0 open snags of ANY severity
 */
export async function issueFacCertificate(projectId: string, body: any, actor: any) {
  const facDate = validDate(body.facDate || saudiToday(), "facDate")!;
  if (facDate > saudiToday()) throw projectFault("facDate cannot be in the future.", 400);
  const earlyReasonRaw = body.earlyAcceptanceReason;
  const earlyReason = typeof earlyReasonRaw === "string" ? earlyReasonRaw.trim() : "";
  if (earlyReasonRaw !== undefined && earlyReasonRaw !== null && earlyReasonRaw !== "" && earlyReason.length < 10) {
    throw projectFault("earlyAcceptanceReason must be a string of at least 10 characters.", 400);
  }

  return withSerializableTransaction(async (tx) => {
    await lockProject(tx, projectId, false);
    const existing = await tx.projectDlpRecord.findUnique({ where: { projectId } });
    if (!existing || existing.status === "PRE_PAC") {
      throw projectFault("Provisional Acceptance Certificate (PAC) must be issued before Final Acceptance (FAC).", 409);
    }
    if (existing.status === "FAC_ISSUED") {
      throw projectFault("Final Acceptance Certificate (FAC) has already been issued.", 409, "FAC_ALREADY_ISSUED");
    }
    if (existing.pacDate && facDate < existing.pacDate) {
      throw projectFault("FAC date cannot precede the PAC date.", 400);
    }
    const early = !!existing.dlpEndDate && facDate < existing.dlpEndDate;
    if (early && !earlyReason) {
      throw projectFault(
        `FAC date ${facDate} precedes the DLP end date ${existing.dlpEndDate}; supply earlyAcceptanceReason (min 10 chars) to accept early.`,
        400,
        "FAC_BEFORE_DLP_END"
      );
    }
    const openSnags = await tx.projectSnagItem.count({
      where: { projectId, status: { not: "VERIFIED_CLOSED" } },
    });
    if (openSnags > 0) {
      throw projectFault(
        `Cannot issue Final Acceptance Certificate (FAC): ${openSnags} open snag item(s) must be verified closed first.`,
        409,
        "OPEN_SNAGS_BLOCKING_FAC"
      );
    }

    const updated = await tx.projectDlpRecord.update({
      where: { projectId },
      data: {
        facDate,
        status: "FAC_ISSUED",
        facSignedBy: actor?.name || actor?.email || actor?.role || "Approver",
        notes: body.notes ? String(body.notes).trim() : existing.notes,
      },
    });

    await logAudit("APPROVE", "ProjectDlpRecord", updated.id, `Issued Final Acceptance Certificate (FAC) ${updated.code} effective ${facDate}${early ? ` (early acceptance before DLP end ${existing.dlpEndDate}: ${earlyReason})` : ""}`, actor, tx);
    return updated;
  });
}

export function renderHandoverCertificatePdfHtml(
  project: any,
  dlp: any,
  certType: "PAC" | "FAC",
  masked: boolean
): string {
  const isFac = certType === "FAC";
  const titleEn = isFac ? "FINAL ACCEPTANCE CERTIFICATE (FAC)" : "PROVISIONAL ACCEPTANCE CERTIFICATE (PAC)";
  const titleAr = isFac ? "شهادة الاستلام النهائي للمشروع (FAC)" : "شهادة الاستلام الابتدائي للمشروع (PAC)";
  const certDate = isFac ? dlp?.facDate || format(new Date(), "yyyy-MM-dd") : dlp?.pacDate || format(new Date(), "yyyy-MM-dd");
  const fmtMoney = (v: number) =>
    masked ? "Restricted" : `SAR ${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { font-family: Arial, Tahoma, sans-serif; color: #0f172a; margin: 28px; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #065f46; padding-bottom: 12px; margin-bottom: 18px; }
  .title-en { font-size: 17px; font-weight: 800; color: #065f46; }
  .title-ar { font-size: 16px; font-weight: 700; color: #334155; direction: rtl; }
  .grid { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  .grid th, .grid td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  .grid th { background: #f8fafc; font-weight: 700; color: #334155; width: 24%; }
  .box { background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 6px; padding: 12px; margin-bottom: 18px; line-height: 1.5; }
  .sigs { display: flex; justify-content: space-between; gap: 18px; margin-top: 40px; }
  .sig-box { flex: 1; border-top: 1px solid #475569; padding-top: 8px; text-align: center; font-size: 11px; color: #475569; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title-en">${titleEn}</div>
      <div style="margin-top:4px;">Certificate Ref: <strong>${escapeHtml(dlp?.code || project.code)}-${certType}</strong> · Date: ${escapeHtml(certDate)}</div>
    </div>
    <div style="text-align:right;">
      <div class="title-ar">${titleAr}</div>
      <div style="margin-top:4px;font-weight:700;color:#065f46;">Status: ${escapeHtml(dlp?.status || certType)}</div>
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
      <th>Contract Value / قيمة العقد</th>
      <td>${fmtMoney(Number(project.contractValue || 0))}</td>
      <th>Location / الموقع</th>
      <td>${escapeHtml(project.location || project.site || "KSA")}</td>
    </tr>
    <tr>
      <th>PAC Date / الاستلام الابتدائي</th>
      <td>${escapeHtml(dlp?.pacDate || "—")}</td>
      <th>DLP Period / فترة الضمان</th>
      <td>${dlp?.dlpMonths ?? 12} Months (Ends: ${escapeHtml(dlp?.dlpEndDate || "—")})</td>
    </tr>
    <tr>
      <th>FAC Date / الاستلام النهائي</th>
      <td>${escapeHtml(dlp?.facDate || "Pending DLP Completion")}</td>
      <th>Retention Tranche / دفعة الضمان</th>
      <td>${isFac ? `${dlp?.facRetentionPct ?? 50}% Final Release` : `${dlp?.pacRetentionPct ?? 50}% PAC Release`}</td>
    </tr>
  </table>

  <div class="box">
    <strong>Certification Statement / إقرار الاستلام:</strong><br/>
    ${
      isFac
        ? "It is hereby certified that the Defects Liability Period (DLP) has concluded, all recorded snags and defects have been rectified and verified closed, and the Works are formally accepted under Final Acceptance (FAC)."
        : "It is hereby certified that the Works have achieved Substantial Completion with zero blocking Critical/Major snags, and the Defects Liability Period (DLP) commences on the PAC Date stated above."
    }
  </div>

  <div class="sigs">
    <div class="sig-box">Project Manager / مدير المشروع<br/>${escapeHtml(project.projectManager || "")}</div>
    <div class="sig-box">QA/QC &amp; Technical Sign-Off / الجودة<br/>${escapeHtml(isFac ? dlp?.facSignedBy || "" : dlp?.pacSignedBy || "")}</div>
    <div class="sig-box">Client Representative / ممثل العميل</div>
  </div>
</body>
</html>`;
}
