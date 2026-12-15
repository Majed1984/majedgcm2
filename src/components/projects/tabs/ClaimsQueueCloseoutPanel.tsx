import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import {
  ShieldCheck,
  AlertTriangle,
  Receipt,
  Lock,
  Unlock,
  CheckCircle2,
  RefreshCw,
  ExternalLink,
  X,
  RotateCcw,
} from "lucide-react";
import { ActionButton, StatusBadge } from "../../SharedComponents";
import { hasPermission, shouldMask } from "../../../lib/erp-engines";
import { useLanguage } from "../../../lib/i18n";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

function deriveHoldCodes(item: any): Array<"UNPRICED_BOQ" | "BLOCKED_GATE" | "NOT_ELIGIBLE"> {
  const codes = new Set<"UNPRICED_BOQ" | "BLOCKED_GATE" | "NOT_ELIGIBLE">();
  const reasons: string[] = item?.holdReasons || [];
  if (!item?.boqItemId || (item?.unitRate !== "Restricted" && Number(item?.unitRate || 0) <= 0)) {
    codes.add("UNPRICED_BOQ");
  }
  for (const r of reasons) {
    if (/rate|boq/i.test(r)) codes.add("UNPRICED_BOQ");
    if (/readiness|gate|blocked/i.test(r)) codes.add("BLOCKED_GATE");
    if (/eligible|allocated/i.test(r)) codes.add("NOT_ELIGIBLE");
  }
  if (item?.claimStatus !== "READY_TO_CLAIM" && codes.size === 0) {
    codes.add("NOT_ELIGIBLE");
  }
  return Array.from(codes);
}

export default function ClaimsQueueCloseoutPanel({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const navigate = useNavigate();
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = getRole();
  const isMasked = shouldMask(role, "projects");
  const canEdit = hasPermission(role, "projects", "edit");
  const canCreate = (canEdit || hasPermission(role, "finance", "create")) && !isMasked;
  const canApproveProjects = hasPermission(role, "projects", "approve");
  const canApproveClaims = canApproveProjects || hasPermission(role, "finance", "approve");

  const [queueData, setQueueData] = useState<any>(null);
  const [selectedQty, setSelectedQty] = useState<Record<string, string>>({});
  const [releasingReq, setReleasingReq] = useState<{ id: string; code: string; reason: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(null), 5000);
    return () => clearTimeout(timer);
  }, [success]);

  const loadQueue = async () => {
    if (!project?.id) return;
    setLoading(true);
    try {
      const res = await axios.get(`/api/projects/${project.id}/claims-queue`);
      setQueueData(res.data);
      setError(null);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load Invoice-Ready Queue.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
  }, [project?.id]);

  const handleReserveClaim = async (item: any) => {
    if (item.claimStatus !== "READY_TO_CLAIM" || !item.boqItemId) {
      setError(tr("Item is held and cannot be reserved until BOQ pricing, eligibility, and readiness gates pass.", "البند موقوف ولا يمكن حجزه حتى استيفاء التسعير والجاهزية."));
      return;
    }
    const qty = parseFloat(selectedQty[item.measurementEntryId] || String(item.availableQty || 0));
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Enter a positive quantity to reserve.");
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/claims-queue/reserve`, {
        allocations: [{ measurementEntryId: item.measurementEntryId, claimQty: qty }],
        retentionRate: queueData?.closeoutChecklist?.retentionPct ?? 10,
        allowUnpricedDraft: false,
        description: `Claim draft for ${item.code} (${qty} ${item.unit})`,
      });
      setSuccess(tr(`Reserved ${qty} ${item.unit} in a new claim draft.`, `تم حجز ${qty} ${item.unit} في مسودة مطالبة جديدة.`));
      await loadQueue();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to reserve claim quantity.");
    }
  };

  const handleReleaseReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!releasingReq) return;
    const reason = releasingReq.reason.trim();
    if (!reason) {
      setError(tr("A release reason is required.", "سبب فك الحجز مطلوب."));
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/claims-queue/${releasingReq.id}/release`, { reason });
      setSuccess(tr(`Released reserved quantities on ${releasingReq.code}.`, `تم فك حجز الكميات للمطالبة ${releasingReq.code}.`));
      setReleasingReq(null);
      await loadQueue();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to release claim reservations.");
    }
  };

  const handleUpdateCloseout = async (patch: any) => {
    setError(null);
    setSuccess(null);
    try {
      await axios.put(`/api/projects/${project.id}/closeout-checklist`, patch);
      setSuccess(tr("Closeout & retention gate updated cleanly.", "تم تحديث قائمة الإغلاق وضمان الاحتجاز."));
      await loadQueue();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to update closeout gates.");
    }
  };

  const activeReservationsByReq = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const item of queueData?.queueItems || []) {
      for (const resRow of item.activeReservations || []) {
        const reqId = resRow.invoiceRequestId;
        if (!reqId) continue;
        map.set(reqId, [...(map.get(reqId) || []), { ...resRow, entryCode: item.code, unit: item.unit }]);
      }
    }
    return map;
  }, [queueData?.queueItems]);

  if (loading && !queueData) {
    return (
      <div className="bg-white rounded-xl border border-brand-border p-8 flex items-center justify-center text-xs text-slate-500 gap-2">
        <RefreshCw className="animate-spin text-brand-purple" size={16} />
        <span>{tr("Loading Invoice-Ready Queue & Closeout Gates...", "جاري تحميل طابور الفوترة وبوابات الإغلاق...")}</span>
      </div>
    );
  }

  const checklist = queueData?.closeoutChecklist || {
    finalAcceptanceStatus: "PENDING",
    punchListClosed: false,
    asBuiltDocsApproved: false,
    contractVerified: false,
    retentionReleaseStatus: "LOCKED",
  };

  const allRetentionPrereqsComplete = Boolean(
    checklist.contractVerified &&
      checklist.finalAcceptanceStatus === "APPROVED" &&
      checklist.punchListClosed &&
      checklist.asBuiltDocsApproved
  );

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="space-y-5 w-full animate-fade-in">
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="text-rose-600 hover:text-rose-900 p-0.5 cursor-pointer" aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}
      {success && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{success}</span>
          </div>
          <button type="button" onClick={() => setSuccess(null)} className="text-emerald-700 hover:text-emerald-950 p-0.5 cursor-pointer" aria-label="Dismiss message">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Cross-Module Quick Navigation Bar */}
      <div className="bg-white rounded-xl border border-brand-border px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-slate-700">{tr("Related Commercial & Gate Workflows:", "مسارات العمل التجارية والاعتمادات المرتبطة:")}</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate(`/projects/${project.id}?tab=scope`)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-slate-700 hover:text-brand-purple font-semibold transition-colors cursor-pointer"
          >
            <ExternalLink size={12} />
            <span>{tr("BOQ Allocation", "توزيع جدول الكميات")}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate(`/projects/${project.id}?tab=billing`)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-slate-700 hover:text-brand-purple font-semibold transition-colors cursor-pointer"
          >
            <ExternalLink size={12} />
            <span>{tr("FIDIC IPC Billing", "مستخلصات FIDIC")}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate(`/projects/${project.id}?tab=approval`)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-slate-700 hover:text-brand-purple font-semibold transition-colors cursor-pointer"
          >
            <ExternalLink size={12} />
            <span>{tr("Gate Sign-Off Queue", "طابور اعتماد البوابات")}</span>
          </button>
        </div>
      </div>

      {/* Contract Payment & Omitted Pricing Review Banner */}
      {(queueData?.unresolvedContractItems || []).length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs space-y-1.5">
          <div className="font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle size={14} />
            <span>{tr("Contract Terms & Priced BOQ Review Required", "بنود تعاقدية وأسعار تتطلب المراجعة قبل التفعيل")}</span>
          </div>
          {queueData.unresolvedContractItems.map((msg: string, idx: number) => (
            <p key={idx} className="text-amber-800">• {msg}</p>
          ))}
        </div>
      )}

      {/* Invoice-Ready Quantity Queue */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Receipt size={16} className="text-brand-purple" />
          <span>{tr("Invoice-Ready Approved Quantities & Atomic Reservation", "طابور الكميات المعتمدة الجاهزة للفوترة والحجز الذري")}</span>
        </h3>

        {(queueData?.queueItems || []).length === 0 ? (
          <p className="text-xs text-slate-400">{tr("No approved site quantity entries eligible yet.", "لا توجد كميات معتمدة جاهزة للمطالبة بعد.")}</p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2 px-3 text-start">Entry / Activity</th>
                  <th className="py-2 px-3 text-start">Location / Sector</th>
                  <th className="py-2 px-3 text-end">Approved</th>
                  <th className="py-2 px-3 text-end">Reserved</th>
                  <th className="py-2 px-3 text-end">Available</th>
                  <th className="py-2 px-3 text-start">Status / Hold Reasons</th>
                  <th className="py-2 px-3 text-end">Reserve to Claim</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queueData.queueItems.map((it: any) => {
                  const holdCodes = deriveHoldCodes(it);
                  const canReserveItem = it.claimStatus === "READY_TO_CLAIM" && Boolean(it.boqItemId) && it.availableQty > 0;
                  return (
                    <tr key={it.measurementEntryId}>
                      <td className="py-2 px-3">
                        <div className="font-bold text-slate-900">{it.code} · {it.sourceActivityId}</div>
                        <div className="text-[11px] text-slate-500">{it.boqItemNo || "Unlinked BOQ"} · {it.entryDate}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-700">{it.location || "Shared"} / {it.sector}</td>
                      <td className="py-2 px-3 text-end font-mono">{it.approvedQty} {it.unit}</td>
                      <td className="py-2 px-3 text-end font-mono text-amber-700">{it.reservedQty} {it.unit}</td>
                      <td className="py-2 px-3 text-end font-mono font-bold text-emerald-700">{it.availableQty} {it.unit}</td>
                      <td className="py-2 px-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge status={it.claimStatus} variant={it.claimStatus === "READY_TO_CLAIM" ? "success" : "warning"} />
                          {holdCodes.map((code) => (
                            <span key={code} className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-mono text-[10px] font-bold">
                              {code}
                            </span>
                          ))}
                        </div>
                        {it.holdReasons?.length > 0 && (
                          <div className="text-[11px] text-amber-700 mt-0.5">{it.holdReasons.join(" · ")}</div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-end">
                        {canCreate && it.availableQty > 0 && (
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.01"
                              max={it.availableQty}
                              disabled={!canReserveItem}
                              value={selectedQty[it.measurementEntryId] ?? String(it.availableQty)}
                              onChange={(e) => setSelectedQty({ ...selectedQty, [it.measurementEntryId]: e.target.value })}
                              className="w-20 px-2 py-1 rounded border border-slate-300 text-end font-mono disabled:bg-slate-100 disabled:text-slate-400"
                            />
                            <ActionButton
                              variant="primary"
                              size="sm"
                              disabled={!canReserveItem}
                              title={!canReserveItem ? holdCodes.join(", ") : undefined}
                              onClick={() => handleReserveClaim(it)}
                            >
                              {tr("Reserve", "حجز")}
                            </ActionButton>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invoice Requests & Active Reservations Table */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Receipt size={16} className="text-brand-purple" />
            <span>{tr("Claim Requests & Active Quantity Reservations", "طلبات المطالبات والحجوزات النشطة")}</span>
          </h4>
          <span className="text-xs text-slate-500">
            {(queueData?.invoiceRequests || []).length} {tr("requests", "طلبات")}
          </span>
        </div>

        {releasingReq && (
          <form onSubmit={handleReleaseReservation} className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-amber-900">
              {tr("Release reservation for", "فك حجز الكميات للمطالبة")} <span className="font-mono">{releasingReq.code}</span>:
            </span>
            <input
              type="text"
              required
              value={releasingReq.reason}
              onChange={(e) => setReleasingReq({ ...releasingReq, reason: e.target.value })}
              placeholder={tr("Release reason (required)", "سبب فك الحجز (إلزامي)")}
              className="flex-1 min-w-[200px] px-2.5 py-1 rounded border border-slate-300 bg-white"
            />
            <ActionButton type="submit" size="sm" variant="danger">{tr("Confirm Release", "تأكيد الفك")}</ActionButton>
            <ActionButton type="button" size="sm" variant="outline" onClick={() => setReleasingReq(null)}>{tr("Cancel", "إلغاء")}</ActionButton>
          </form>
        )}

        {(queueData?.invoiceRequests || []).length === 0 ? (
          <p className="text-xs text-slate-400">{tr("No claim requests or active quantity reservations yet.", "لا توجد طلبات مطالبات أو حجوزات نشطة بعد.")}</p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2 px-3 text-start">Claim Code / Type</th>
                  <th className="py-2 px-3 text-start">Description & Reservations</th>
                  <th className="py-2 px-3 text-end">Qty</th>
                  <th className="py-2 px-3 text-end">Amount</th>
                  <th className="py-2 px-3 text-center">Status</th>
                  <th className="py-2 px-3 text-end">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queueData.invoiceRequests.map((req: any) => {
                  const reqReservations = activeReservationsByReq.get(req.id) || [];
                  const isInvoiced = String(req.status || "").toUpperCase() === "INVOICED" || (req.invoices || []).length > 0;
                  const canReleaseThis = canApproveClaims && reqReservations.length > 0 && !isInvoiced;
                  return (
                    <tr key={req.id}>
                      <td className="py-2 px-3">
                        <div className="font-mono font-bold text-brand-purple">{req.code}</div>
                        <div className="text-[11px] text-slate-500">{req.requestType || "MILESTONE"}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-700">
                        <div>{req.description || "—"}</div>
                        {reqReservations.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1">
                            {reqReservations.map((r: any) => (
                              <span key={r.id} className="px-1.5 py-0.5 rounded bg-indigo-50 text-brand-purple border border-indigo-200 font-mono text-[10px]">
                                {r.entryCode}: {r.reservedQty} {r.unit} ({r.status})
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-end font-mono">{req.quantity ?? "—"}</td>
                      <td className="py-2 px-3 text-end font-mono font-bold text-slate-900">
                        {isMasked || req.amount === "Restricted" ? "***" : `SAR ${Number(req.amount || 0).toLocaleString()}`}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <StatusBadge
                          status={req.status}
                          variant={isInvoiced ? "success" : req.status === "REJECTED" ? "error" : "warning"}
                        />
                      </td>
                      <td className="py-2 px-3 text-end">
                        {canApproveClaims && reqReservations.length > 0 && (
                          <ActionButton
                            type="button"
                            size="sm"
                            variant="outline"
                            icon={RotateCcw}
                            disabled={!canReleaseThis}
                            title={isInvoiced ? tr("Cannot release reservation after invoicing", "لا يمكن فك الحجز بعد الفوترة") : undefined}
                            onClick={() => setReleasingReq({ id: req.id, code: req.code, reason: "" })}
                          >
                            {tr("Release Reservation", "فك الحجز")}
                          </ActionButton>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Separate Closeout, Handover & Retention Release Gates (A150 split) */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck size={16} className="text-brand-purple" />
            <span>{tr("Close-Out, Acceptance & Separate Retention Release Events", "أحداث الاستلام النهائي وإغلاق الملاحظات وفك الاحتجاز")}</span>
          </h4>
          <StatusBadge
            status={`Retention: ${checklist.retentionReleaseStatus}`}
            variant={checklist.retentionReleaseStatus === "APPROVED" || checklist.retentionReleaseStatus === "COLLECTED" ? "success" : "warning"}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-semibold text-slate-800">{tr("1. Contract Terms Verified", "١. التحقق من شروط العقد")}</div>
            <StatusBadge status={checklist.contractVerified ? "VERIFIED" : "UNVERIFIED"} variant={checklist.contractVerified ? "success" : "warning"} />
            {canEdit && !checklist.contractVerified && (
              <button type="button" onClick={() => handleUpdateCloseout({ contractVerified: true })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
                {tr("Mark Contract Verified", "تأكيد مطابقة العقد")}
              </button>
            )}
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-semibold text-slate-800">{tr("2. Final Acceptance (A150)", "٢. الاستلام النهائي (A150)")}</div>
            <StatusBadge status={checklist.finalAcceptanceStatus} variant={checklist.finalAcceptanceStatus === "APPROVED" ? "success" : "warning"} />
            {canEdit && checklist.finalAcceptanceStatus !== "APPROVED" && (
              <button type="button" onClick={() => handleUpdateCloseout({ finalAcceptanceStatus: "APPROVED", finalAcceptanceDate: new Date().toISOString().slice(0, 10) })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
                {tr("Approve Final Acceptance", "اعتماد الاستلام النهائي")}
              </button>
            )}
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-semibold text-slate-800">{tr("3. Punch-List & As-Builts", "٣. الملاحظات والمخططات التنفيذية")}</div>
            <div className="flex flex-wrap gap-1.5">
              <StatusBadge status={checklist.punchListClosed ? "Punch Closed" : "Punch Open"} variant={checklist.punchListClosed ? "success" : "warning"} />
              <StatusBadge status={checklist.asBuiltDocsApproved ? "As-Builts OK" : "As-Builts Pending"} variant={checklist.asBuiltDocsApproved ? "success" : "warning"} />
            </div>
            {canEdit && (!checklist.punchListClosed || !checklist.asBuiltDocsApproved) && (
              <button type="button" onClick={() => handleUpdateCloseout({ punchListClosed: true, asBuiltDocsApproved: true })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
                {tr("Verify Punch-List & As-Builts", "اعتماد الإغلاق والمخططات")}
              </button>
            )}
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-semibold text-slate-800">{tr("4. Retention Release Event", "٤. فك وتحصيل الاحتجاز")}</div>
            <div className="flex items-center gap-1.5">
              {checklist.retentionReleaseStatus === "APPROVED" || checklist.retentionReleaseStatus === "COLLECTED" ? <Unlock size={13} className="text-emerald-600" /> : <Lock size={13} className="text-amber-600" />}
              <span className="font-mono font-bold">{checklist.retentionReleaseStatus}</span>
            </div>
            {canApproveProjects && checklist.retentionReleaseStatus !== "APPROVED" && checklist.retentionReleaseStatus !== "COLLECTED" && (
              <button
                type="button"
                disabled={!allRetentionPrereqsComplete}
                onClick={() => handleUpdateCloseout({ retentionReleaseStatus: "APPROVED", retentionReleaseDate: new Date().toISOString().slice(0, 10) })}
                className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
              >
                {tr("Approve Retention Release", "اعتماد فك الاحتجاز")}
              </button>
            )}
            {!allRetentionPrereqsComplete && checklist.retentionReleaseStatus !== "APPROVED" && checklist.retentionReleaseStatus !== "COLLECTED" && (
              <p className="text-[10px] text-amber-700">{tr("Complete steps 1–3 before releasing retention.", "أكمل الخطوات ١–٣ قبل فك الاحتجاز.")}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
