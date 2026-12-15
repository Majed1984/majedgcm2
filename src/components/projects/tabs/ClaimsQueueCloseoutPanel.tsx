import React, { useEffect, useState } from "react";
import axios from "axios";
import { ShieldCheck, AlertTriangle, Receipt, Lock, Unlock, CheckCircle2, RefreshCw } from "lucide-react";
import { ActionButton, StatusBadge } from "../../SharedComponents";
import { hasPermission, shouldMask } from "../../../lib/erp-engines";
import { useLanguage } from "../../../lib/i18n";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

export default function ClaimsQueueCloseoutPanel({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = getRole();
  const canCreate = (hasPermission(role, "projects", "edit") || hasPermission(role, "finance", "create")) && !shouldMask(role, "projects");
  const canApprove = hasPermission(role, "projects", "approve") || hasPermission(role, "finance", "approve");

  const [queueData, setQueueData] = useState<any>(null);
  const [selectedQty, setSelectedQty] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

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
        allowUnpricedDraft: item.unitRate === 0,
        description: `Claim draft for ${item.code} (${qty} ${item.unit})`,
      });
      setSuccess(tr(`Reserved ${qty} ${item.unit} in a new claim draft.`, `تم حجز ${qty} ${item.unit} في مسودة مطالبة جديدة.`));
      await loadQueue();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to reserve claim quantity.");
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

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="space-y-5 w-full animate-fade-in">
      {error && <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs">{error}</div>}
      {success && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs">{success}</div>}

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
                {queueData.queueItems.map((it: any) => (
                  <tr key={it.measurementEntryId}>
                    <td className="py-2 px-3">
                      <div className="font-bold text-slate-900">{it.code} · {it.sourceActivityId}</div>
                      <div className="text-[11px] text-slate-500">{it.boqItemNo || "Unlinked BOQ"} {it.entryDate}</div>
                    </td>
                    <td className="py-2 px-3 text-slate-700">{it.location || "Shared"} / {it.sector}</td>
                    <td className="py-2 px-3 text-end font-mono">{it.approvedQty} {it.unit}</td>
                    <td className="py-2 px-3 text-end font-mono text-amber-700">{it.reservedQty} {it.unit}</td>
                    <td className="py-2 px-3 text-end font-mono font-bold text-emerald-700">{it.availableQty} {it.unit}</td>
                    <td className="py-2 px-3">
                      <StatusBadge status={it.claimStatus} variant={it.claimStatus === "READY_TO_CLAIM" ? "success" : "warning"} />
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
                            value={selectedQty[it.measurementEntryId] ?? String(it.availableQty)}
                            onChange={(e) => setSelectedQty({ ...selectedQty, [it.measurementEntryId]: e.target.value })}
                            className="w-20 px-2 py-1 rounded border border-slate-300 text-end font-mono"
                          />
                          <ActionButton variant="primary" onClick={() => handleReserveClaim(it)}>
                            {tr("Reserve", "حجز")}
                          </ActionButton>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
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
            {canApprove && !checklist.contractVerified && (
              <button type="button" onClick={() => handleUpdateCloseout({ contractVerified: true })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
                {tr("Mark Contract Verified", "تأكيد مطابقة العقد")}
              </button>
            )}
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="font-semibold text-slate-800">{tr("2. Final Acceptance (A150)", "٢. الاستلام النهائي (A150)")}</div>
            <StatusBadge status={checklist.finalAcceptanceStatus} variant={checklist.finalAcceptanceStatus === "APPROVED" ? "success" : "warning"} />
            {canApprove && checklist.finalAcceptanceStatus !== "APPROVED" && (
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
            {canApprove && (!checklist.punchListClosed || !checklist.asBuiltDocsApproved) && (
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
            {canApprove && checklist.retentionReleaseStatus !== "APPROVED" && checklist.retentionReleaseStatus !== "COLLECTED" && (
              <button type="button" onClick={() => handleUpdateCloseout({ retentionReleaseStatus: "APPROVED", retentionReleaseDate: new Date().toISOString().slice(0, 10) })} className="block text-[11px] font-semibold text-brand-purple hover:underline cursor-pointer">
                {tr("Approve Retention Release", "اعتماد فك الاحتجاز")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
