import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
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

const getRole = () => sessionRoleValue() || "Viewer";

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

export default function ClaimsQueueCloseoutPanel({ project, onUpdate, role = getRole() }: { project: any; role?:string; onUpdate: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const openTab = (tab:string)=>navigate(`/projects/${project.id}?tab=${tab}`,{state:location.state});
  const pendingKeys = useRef(new Map<string,string>());
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const readOnly = ["ARCHIVED","CLOSED","CANCELLED"].includes(project.status);
  const isMasked = shouldMask(role, "projects");
  const canEdit = !readOnly && hasPermission(role, "projects", "edit");
  const canCreate = (canEdit || hasPermission(role, "finance", "create")) && !isMasked && !["COMPLETED","CANCELLED","ARCHIVED","CLOSED"].includes(project.status);
  const canApproveProjects = hasPermission(role, "projects", "approve");
  const canApproveClaims = !readOnly && (canApproveProjects || hasPermission(role, "finance", "approve"));

  const [queueData, setQueueData] = useState<any>(null);
  const [selectedQty, setSelectedQty] = useState<Record<string, string>>({});
  const [releasingReq, setReleasingReq] = useState<{ id: string; code: string; reason: string } | null>(null);
  const submitting = useRef(false);
  const [saving,setSaving] = useState(false);
  const loadVersion = useRef(0);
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
    const version = ++loadVersion.current;
    setLoading(true);
    try {
      const res = await axios.get(`/api/projects/${project.id}/claims-queue`);
      if (version !== loadVersion.current) return;
      setQueueData(res.data);
      setError(null);
    } catch (err: any) {
      if (version !== loadVersion.current) return;
      setQueueData(null);
      setError(err.response?.data?.error || tr("Could not load claims. Please retry.","تعذر تحميل المطالبات. يرجى إعادة المحاولة."));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
    return () => { loadVersion.current++; };
  }, [project?.id]);

  const handleReserveClaim = async (item: any) => {
    if (item.claimStatus !== "READY_TO_CLAIM" || !item.boqItemId) {
      setError(tr("Item is held and cannot be reserved until BOQ pricing, eligibility, and readiness gates pass.", "البند موقوف ولا يمكن حجزه حتى استيفاء التسعير والجاهزية."));
      return;
    }
    const qty = Number(selectedQty[item.measurementEntryId] ?? item.availableQty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > item.availableQty || Number(qty.toFixed(2)) !== qty) {
      setError(tr("Enter a positive quantity up to the available balance, with at most two decimals.","أدخل كمية موجبة لا تتجاوز المتاح وبمنزلتين عشريتين كحد أقصى."));
      return;
    }
    if (submitting.current || loading) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    setSuccess(null);
    const intent = JSON.stringify([item.measurementEntryId, qty, queueData.closeoutChecklist?.retentionPct ?? 10]);
    try {
      const submissionKey = pendingKeys.current.get(intent) ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
      pendingKeys.current.set(intent,submissionKey);
      await axios.post(`/api/projects/${project.id}/claims-queue/reserve`, {
        submissionKey,
        allocations: [{ measurementEntryId: item.measurementEntryId, claimQty: qty }],
        retentionRate: queueData?.closeoutChecklist?.retentionPct ?? 10,
        description: `Claim draft for ${item.code} (${qty} ${item.unit})`,
      });
      pendingKeys.current.delete(intent);
      setSelectedQty({});
      setSuccess(tr(`Reserved ${qty} ${item.unit} in a new claim draft.`, `تم حجز ${qty} ${item.unit} في مسودة مطالبة جديدة.`));
      await loadQueue();
      onUpdate();
    } catch (err: any) {
      if ([400, 403, 404, 409].includes(err?.response?.status)) {
        pendingKeys.current.delete(intent);
      }
      setError(err.response?.data?.error || "Failed to reserve claim quantity.");
    } finally {
      submitting.current = false;
      setSaving(false);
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
    if (submitting.current || loading) return;
    submitting.current = true;
    setSaving(true);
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
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const handleUpdateCloseout = async (patch: any) => {
    if (submitting.current || loading) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await axios.put(`/api/projects/${project.id}/closeout-checklist`, patch);
      setSuccess(tr("Closeout & retention gate updated cleanly.", "تم تحديث قائمة الإغلاق وضمان الاحتجاز."));
      await loadQueue();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to update closeout gates.");
    } finally {
      submitting.current = false;
      setSaving(false);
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

  if (!queueData) return (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
      {error}
      <button type="button" className="ms-3 font-semibold underline" onClick={loadQueue}>{tr("Retry","إعادة المحاولة")}</button>
    </div>
  );
  const openSnags = queueData.openSnags ?? 0;
  const readyCount = queueData.queueItems.filter((item:any)=>item.claimStatus==="READY_TO_CLAIM").length;
  const checklist = queueData?.closeoutChecklist || {
    finalAcceptanceStatus: "PENDING",
    punchListClosed: false,
    asBuiltDocsApproved: false,
    contractVerified: false,
    retentionReleaseStatus: "LOCKED",
  };

  const allRetentionPrereqsComplete = Boolean(
    !openSnags && checklist.contractVerified &&
      checklist.finalAcceptanceStatus === "APPROVED" &&
      checklist.punchListClosed &&
      checklist.asBuiltDocsApproved
  );

  return (
    <fieldset dir={isRtl ? "rtl" : "ltr"} disabled={saving || loading} aria-busy={saving || loading} className="space-y-5 min-w-0 w-full animate-fade-in">
      <legend className="sr-only">{tr("Claims and closeout","المطالبات والإغلاق")}</legend>
      <div className="grid gap-3 sm:grid-cols-3 text-sm">
        {[[tr("Ready to claim","جاهزة للمطالبة"),readyCount],
          [tr("Active reservations","الحجوزات النشطة"),activeReservationsByReq.size],
          [tr("Open defects","الملاحظات المفتوحة"),openSnags]].map(([label,count])=>(
          <div key={label} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <span className="text-slate-600">{label}</span><strong className="text-xl tabular-nums">{count}</strong>
          </div>
        ))}
      </div>
      {openSnags > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        {tr("Verify and close all defects before final acceptance.","تحقق من جميع الملاحظات وأغلقها قبل الاستلام النهائي.")}
        <button type="button" className="font-semibold underline" onClick={()=>openTab("field")}>{tr("Review defects","مراجعة الملاحظات")}</button>
      </div>}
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
            onClick={() => openTab("scope")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-slate-700 hover:text-brand-purple font-semibold transition-colors cursor-pointer"
          >
            <ExternalLink size={12} />
            <span>{tr("BOQ Allocation", "توزيع جدول الكميات")}</span>
          </button>
          <button
            type="button"
            onClick={() => openTab("billing")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-slate-700 hover:text-brand-purple font-semibold transition-colors cursor-pointer"
          >
            <ExternalLink size={12} />
            <span>{tr("FIDIC IPC Billing", "مستخلصات FIDIC")}</span>
          </button>
          <button
            type="button"
            onClick={() => openTab("approval")}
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
          <span>{tr("Approved quantities", "الكميات المعتمدة")}</span>
        </h3>

        {(queueData?.queueItems || []).length === 0 ? (
          <p className="text-xs text-slate-400">{tr("No approved site quantity entries eligible yet.", "لا توجد كميات معتمدة جاهزة للمطالبة بعد.")}</p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2 px-3 text-start">{tr("Entry / Activity","السجل والنشاط")}</th>
                  <th className="py-2 px-3 text-start">{tr("Location / Sector","الموقع والقطاع")}</th>
                  <th className="py-2 px-3 text-end">{tr("Approved","المعتمد")}</th>
                  <th className="py-2 px-3 text-end">{tr("Reserved","المحجوز")}</th>
                  <th className="py-2 px-3 text-end">{tr("Available","المتاح")}</th>
                  <th className="py-2 px-3 text-start">{tr("Status / Hold Reasons","الحالة وأسباب التعليق")}</th>
                  <th className="py-2 px-3 text-end">{tr("Reserve to Claim","حجز للمطالبة")}</th>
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
                              aria-label={tr("Reserve quantity for ","كمية الحجز للبند ")+it.code}
                              min="0.01"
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
                  <th className="py-2 px-3 text-start">{tr("Claim Code / Type","رمز المطالبة ونوعها")}</th>
                  <th className="py-2 px-3 text-start">{tr("Description & Reservations","الوصف والحجوزات")}</th>
                  <th className="py-2 px-3 text-end">{tr("Qty","الكمية")}</th>
                  <th className="py-2 px-3 text-end">{tr("Amount","المبلغ")}</th>
                  <th className="py-2 px-3 text-center">{tr("Status","الحالة")}</th>
                  <th className="py-2 px-3 text-end">{tr("Action","الإجراء")}</th>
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
            {(canEdit || canApproveClaims) && !checklist.contractVerified && (
              <button type="button" onClick={() => handleUpdateCloseout({ contractVerified: true })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
                {tr("Mark Contract Verified", "تأكيد مطابقة العقد")}
              </button>
            )}
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-semibold text-slate-800">{tr("2. Final Acceptance (A150)", "٢. الاستلام النهائي (A150)")}</div>
            <StatusBadge status={checklist.finalAcceptanceStatus} variant={checklist.finalAcceptanceStatus === "APPROVED" ? "success" : "warning"} />
            {canApproveClaims && !openSnags && checklist.finalAcceptanceStatus !== "APPROVED" && (
              <button type="button" onClick={() => handleUpdateCloseout({ finalAcceptanceStatus: "APPROVED", finalAcceptanceDate: new Date(Date.now()+3*3600000).toISOString().slice(0, 10) })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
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
            {(canEdit || canApproveClaims) && !openSnags && (!checklist.punchListClosed || !checklist.asBuiltDocsApproved) && (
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
            {canApproveClaims && checklist.retentionReleaseStatus !== "APPROVED" && checklist.retentionReleaseStatus !== "COLLECTED" && (
              <button
                type="button"
                disabled={!allRetentionPrereqsComplete}
                onClick={() => handleUpdateCloseout({ retentionReleaseStatus: "APPROVED", retentionReleaseDate: new Date(Date.now()+3*3600000).toISOString().slice(0, 10) })}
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
    </fieldset>
  );
}
