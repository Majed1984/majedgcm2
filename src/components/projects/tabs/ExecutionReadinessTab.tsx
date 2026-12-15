import React, { useEffect, useState } from "react";
import axios from "axios";
import {
  Activity,
  ShieldAlert,
  CheckCircle2,
  Clock,
  Plus,
  Ruler,
  Package,
  RefreshCw,
} from "lucide-react";
import { ActionButton, StatusBadge } from "../../SharedComponents";
import { hasPermission } from "../../../lib/erp-engines";
import { useLanguage } from "../../../lib/i18n";

const getRole = () => localStorage.getItem("gcm_user_role") || "Viewer";

export default function ExecutionReadinessTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = getRole();
  const canEdit = hasPermission(role, "projects", "edit") || hasPermission(role, "projects", "submit_time");
  const canApprove = hasPermission(role, "projects", "approve");

  const [planning, setPlanning] = useState<any>(null);
  const [execData, setExecData] = useState<any>(null);
  const [readiness, setReadiness] = useState<any>(null);
  const [delays, setDelays] = useState<any[]>([]);
  const [statusDate, setStatusDate] = useState("2027-03-05");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [entryForm, setEntryForm] = useState({
    entryDate: "2027-02-15",
    activityId: "",
    boqItemId: "",
    locationId: "",
    sectorId: "",
    reportedQty: "",
    unit: "m3",
    labourHours: "0",
    equipmentHours: "0",
    evidenceUrl: "",
    blockers: "",
    status: "SUBMITTED",
  });

  const [gateForm, setGateForm] = useState({
    activityId: "",
    sectorId: "",
    gateType: "PROCUREMENT_RECEIPT",
    title: "",
    requiredQty: "",
    requiredUnit: "m",
    receivedQty: "0",
    acceptedQty: "0",
    status: "PENDING",
    responsibleParty: "",
    requestedDate: "",
    requiredDate: "",
    blockingReason: "",
  });

  const [delayForm, setDelayForm] = useState({
    eventType: "PERMIT",
    title: "",
    eventDate: "2027-01-10",
    durationDays: "3",
    forecastImpactDays: "3",
    sectorId: "",
    allegedResponsibleParty: "Client",
    evidenceUrl: "",
  });

  const loadAll = async () => {
    if (!project?.id) return;
    setLoading(true);
    try {
      const [planRes, execRes, readyRes, dlyRes] = await Promise.all([
        axios.get(`/api/projects/${project.id}/planning`),
        axios.get(`/api/projects/${project.id}/execution-progress`, { params: { statusDate } }),
        axios.get(`/api/projects/${project.id}/readiness`),
        axios.get(`/api/projects/${project.id}/delays`),
      ]);
      setPlanning(planRes.data);
      setExecData(execRes.data);
      setReadiness(readyRes.data);
      setDelays(dlyRes.data?.delays || []);
      setError(null);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load execution workspace.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [project?.id, statusDate]);

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/execution-progress`, {
        ...entryForm,
        reportedQty: parseFloat(entryForm.reportedQty),
        labourHours: parseFloat(entryForm.labourHours) || 0,
        equipmentHours: parseFloat(entryForm.equipmentHours) || 0,
      });
      setEntryForm({ ...entryForm, reportedQty: "", blockers: "", evidenceUrl: "" });
      setSuccess(tr("Daily progress recorded (pending approval; unapproved quantities do not enter approved progress).", "تم تسجيل التقدم اليومي (بانتظار الاعتماد؛ لا تُحتسب الكميات غير المعتمدة)."));
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record daily measurement.");
    }
  };

  const handleReviewEntry = async (entryId: string, decision: "APPROVED" | "RETURNED", reportedQty: number) => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/execution-progress/${entryId}/review`, {
        decision,
        ...(decision === "APPROVED" ? { approvedQty: reportedQty, eligibleForClaim: true } : { returnReason: "Returned for site verification" }),
      });
      setSuccess(decision === "APPROVED" ? tr("Quantity approved and rolled into progress.", "تم اعتماد الكمية وتحديث التقدم.") : tr("Returned for site correction.", "تمت إعادة الإدخال للتصحيح."));
      await loadAll();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to review progress entry.");
    }
  };

  const handleSaveGate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/readiness`, {
        ...gateForm,
        requiredQty: gateForm.requiredQty ? parseFloat(gateForm.requiredQty) : null,
        receivedQty: parseFloat(gateForm.receivedQty) || 0,
        acceptedQty: parseFloat(gateForm.acceptedQty) || 0,
      });
      setGateForm({ ...gateForm, title: "", blockingReason: "" });
      setSuccess(tr("Readiness gate saved.", "تم حفظ بوابة الجاهزية."));
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save readiness gate.");
    }
  };

  const handleSaveDelay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await axios.post(`/api/projects/${project.id}/delays`, {
        ...delayForm,
        durationDays: parseInt(delayForm.durationDays, 10) || 0,
        forecastImpactDays: parseInt(delayForm.forecastImpactDays, 10) || 0,
      });
      setDelayForm({ ...delayForm, title: "", evidenceUrl: "" });
      setSuccess(tr("Delay event recorded.", "تم تسجيل حدث التأخير."));
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record delay event.");
    }
  };

  if (loading && !execData) {
    return (
      <div className="bg-white rounded-xl border border-brand-border p-10 flex items-center justify-center text-xs text-slate-500 gap-2">
        <RefreshCw className="animate-spin text-brand-purple" size={16} />
        <span>{tr("Loading daily progress, readiness & delays...", "جاري تحميل التنفيذ والجاهزية والتأخيرات...")}</span>
      </div>
    );
  }

  const leafActivities = (planning?.activities || []).filter((a: any) => a.activityType !== "GROUP");

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="space-y-6 w-full animate-fade-in">
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs">{error}</div>
      )}
      {success && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-xs">{success}</div>
      )}

      {/* Weighted Progress & Substation Rollup Summary */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Activity size={18} className="text-brand-purple" />
              <span>{tr("Stage 2: Approved Progress, Quantitative Measurement & Basis", "المرحلة ٢: التقدم المعتمد والقياس الكمي وأساس الاحتساب")}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {tr(
                "Only APPROVED entries enter item and overall progress. Unapproved drafts stay segregated below.",
                "تُحتسب فقط الإدخالات المعتمدة؛ المسودات والكميات المعلقة لا تدخل في الإنجاز المعتمد."
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label className="font-semibold text-slate-600">{tr("Status Date:", "تاريخ الحالة:")}</label>
            <input type="date" value={statusDate} onChange={(e) => setStatusDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
            <p className="text-slate-500 font-semibold">{tr("Approved Weighted Progress", "الإنجاز الموزون المعتمد")}</p>
            <p className="text-lg font-bold text-brand-purple mt-0.5">
              {execData?.overallApprovedProgressPct !== null && execData?.overallApprovedProgressPct !== undefined
                ? `${execData.overallApprovedProgressPct}%`
                : tr("Deferred (Set Weights)", "مؤجل (بانتظار الأوزان)")}
            </p>
            <p className="text-[11px] text-slate-400">Basis: {execData?.weightSource}</p>
          </div>
          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
            <p className="text-slate-500 font-semibold">{tr("Planned Curve @ Status Date", "المخطط التراكمي حتى التاريخ")}</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{execData?.plannedPctThroughCutoff ?? 0}%</p>
            <p className="text-[11px] text-slate-400">
              Variance: {execData?.variancePctPoints !== null ? `${execData.variancePctPoints > 0 ? "+" : ""}${execData.variancePctPoints} pp` : "—"}
            </p>
          </div>
          <div className="bg-emerald-50 rounded-lg border border-emerald-200 p-3">
            <p className="text-emerald-800 font-semibold">{tr("Ready Activities", "أنشطة جاهزة للتنفيذ")}</p>
            <p className="text-lg font-bold text-emerald-900 mt-0.5">{readiness?.readyCount ?? 0}</p>
          </div>
          <div className="bg-rose-50 rounded-lg border border-rose-200 p-3">
            <p className="text-rose-800 font-semibold">{tr("Blocked by Gates / Supply", "موقوفة بانتظار تصريح / مواد")}</p>
            <p className="text-lg font-bold text-rose-900 mt-0.5">{readiness?.blockedCount ?? 0}</p>
          </div>
        </div>

        {/* Location / Substation Rollup Cards */}
        {(execData?.locationRollups || []).length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {execData.locationRollups.map((loc: any) => (
              <div key={loc.locationId} className="bg-slate-50 rounded-lg border border-slate-200 px-3.5 py-2.5 text-xs flex items-center justify-between gap-3">
                <div>
                  <span className="font-bold text-slate-900">{loc.code} — {loc.name}</span>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    Approved Qty Sum: <strong className="font-mono">{loc.approvedQtySum}</strong> · Pending: <strong className="font-mono">{loc.pendingQtySum}</strong>
                  </div>
                  {loc.deferReason && <div className="text-[11px] text-amber-700 mt-0.5">{loc.deferReason}</div>}
                </div>
                <StatusBadge
                  status={loc.overallLocationPct !== null ? `${loc.overallLocationPct}%` : "DEFERRED %"}
                  variant={loc.overallLocationPct !== null ? "info" : "warning"}
                />
              </div>
            ))}
          </div>
        )}

        {/* Quantitative BOQ Item Breakdown Table */}
        {(execData?.items || []).length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2 px-3 text-start">Item</th>
                  <th className="py-2 px-3 text-end">Contract Qty</th>
                  <th className="py-2 px-3 text-end">Approved Cum Qty</th>
                  <th className="py-2 px-3 text-end">Pending (Excluded)</th>
                  <th className="py-2 px-3 text-start">Item Progress & Formula</th>
                  <th className="py-2 px-3 text-end">Unallocated (Shared)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {execData.items.map((it: any) => (
                  <tr key={it.boqItemId}>
                    <td className="py-2 px-3 font-medium text-slate-800">{it.itemNo} — {it.description}</td>
                    <td className="py-2 px-3 text-end font-mono">{it.contractQty} {it.unit}</td>
                    <td className="py-2 px-3 text-end font-mono font-bold text-emerald-700">{it.approvedCumulativeQty} {it.unit}</td>
                    <td className="py-2 px-3 text-end font-mono text-amber-700">{it.pendingReportedQty} {it.unit}</td>
                    <td className="py-2 px-3 font-mono text-brand-purple font-semibold">{it.basis}</td>
                    <td className="py-2 px-3 text-end font-mono text-slate-500">{it.unallocatedSharedQty} {it.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Site Engineer Daily Measurement Submission + Approval Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {canEdit && (
          <form onSubmit={handleSubmitEntry} className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3 text-xs">
            <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
              <Ruler size={15} className="text-brand-purple" />
              <span>{tr("Record Daily Site Quantity & Evidence", "تسجيل الكميات الميدانية اليومية والمرفقات")}</span>
            </h4>
            <div className="grid grid-cols-2 gap-2.5">
              <input type="date" value={entryForm.entryDate} onChange={(e) => setEntryForm({ ...entryForm, entryDate: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
              <select required value={entryForm.activityId} onChange={(e) => setEntryForm({ ...entryForm, activityId: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300">
                <option value="">{tr("Select Activity...", "اختر النشاط...")}</option>
                {leafActivities.map((a: any) => (
                  <option key={a.id} value={a.id}>{a.sourceActivityId} — {a.name}</option>
                ))}
              </select>
              <select value={entryForm.boqItemId} onChange={(e) => setEntryForm({ ...entryForm, boqItemId: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300">
                <option value="">{tr("BOQ Item (Optional)...", "بند الكميات (اختياري)...")}</option>
                {(project.boqItems || []).map((b: any) => (
                  <option key={b.id} value={b.id}>{b.itemNo} — {b.description} ({b.unit})</option>
                ))}
              </select>
              <select value={entryForm.locationId} onChange={(e) => setEntryForm({ ...entryForm, locationId: e.target.value })} className="px-2.5 py-1.5 rounded-lg border border-slate-300">
                <option value="">{tr("Shared scope / Substation...", "نطاق مشترك / محطة...")}</option>
                {(planning?.locations || []).map((l: any) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </select>
              <input required type="number" step="0.01" min="0.01" value={entryForm.reportedQty} onChange={(e) => setEntryForm({ ...entryForm, reportedQty: e.target.value })} placeholder="Quantity (e.g. 1030)" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
              <input value={entryForm.unit} onChange={(e) => setEntryForm({ ...entryForm, unit: e.target.value })} placeholder="Unit (m3, m, LS)" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
              <input type="number" step="0.5" value={entryForm.labourHours} onChange={(e) => setEntryForm({ ...entryForm, labourHours: e.target.value })} placeholder="Labour hrs" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
              <input type="number" step="0.5" value={entryForm.equipmentHours} onChange={(e) => setEntryForm({ ...entryForm, equipmentHours: e.target.value })} placeholder="Equipment hrs" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <input value={entryForm.evidenceUrl} onChange={(e) => setEntryForm({ ...entryForm, evidenceUrl: e.target.value })} placeholder="Inspection / photo / survey evidence link" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            <input value={entryForm.blockers} onChange={(e) => setEntryForm({ ...entryForm, blockers: e.target.value })} placeholder="Blockers (optional)" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
            <div className="flex gap-2">
              <ActionButton type="submit" icon={Plus} variant="primary">{tr("Submit Daily Entry", "إرسال التقرير اليومي")}</ActionButton>
            </div>
          </form>
        )}

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3 text-xs">
          <h4 className="font-bold text-slate-800">{tr("Daily Quantity Log & Approval Queue", "سجل الكميات اليومية وطابور الاعتماد")}</h4>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {(execData?.entries || []).length === 0 ? (
              <p className="text-slate-400">{tr("No daily quantity entries logged yet.", "لا توجد إدخالات كمية يومية بعد.")}</p>
            ) : (
              execData.entries.map((e: any) => (
                <div key={e.id} className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">
                      <span className="font-mono text-brand-purple me-1.5">{e.code}</span>
                      {e.activity?.sourceActivityId} · {e.reportedQty} {e.unit}
                      {e.status === "APPROVED" && e.approvedQty !== null && (
                        <span className="text-emerald-700 ms-1.5">(Approved: {e.approvedQty} {e.unit})</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {e.entryDate} · {e.location?.code || "Shared scope"} · By {e.submittedByName || "Engineer"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge
                      status={e.status}
                      variant={e.status === "APPROVED" ? "success" : e.status === "RETURNED" ? "error" : "warning"}
                    />
                    {canApprove && ["DRAFT", "SUBMITTED"].includes(e.status) && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleReviewEntry(e.id, "APPROVED", e.reportedQty)}
                          className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
                        >
                          {tr("Approve", "اعتماد")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewEntry(e.id, "RETURNED", 0)}
                          className="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold border border-rose-200 cursor-pointer"
                        >
                          {tr("Return", "إرجاع")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Readiness Gates & Delay Events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3 text-xs">
          <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
            <Package size={15} className="text-brand-purple" />
            <span>{tr("Sector Readiness, Permits & Supply Gates", "جاهزية القطاعات والتصاريح واستلام المواد")}</span>
          </h4>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {(readiness?.items || []).filter((i: any) => i.gates.length > 0 || !i.isReady).map((item: any) => (
              <div key={item.activityId} className="border border-slate-200 rounded-lg p-2.5 bg-slate-50 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{item.sourceActivityId} — {item.name} ({item.sector})</span>
                  <StatusBadge status={item.status} variant={item.isReady ? "success" : "error"} />
                </div>
                {item.reasons.map((r: any, idx: number) => (
                  <p key={idx} className="text-[11px] text-rose-700 font-medium">• {r.message}</p>
                ))}
              </div>
            ))}
          </div>
          {canEdit && (
            <form onSubmit={handleSaveGate} className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
              <select required value={gateForm.activityId} onChange={(e) => setGateForm({ ...gateForm, activityId: e.target.value })} className="px-2 py-1 rounded border border-slate-300">
                <option value="">Activity...</option>
                {leafActivities.map((a: any) => <option key={a.id} value={a.id}>{a.sourceActivityId} — {a.name}</option>)}
              </select>
              <select value={gateForm.gateType} onChange={(e) => setGateForm({ ...gateForm, gateType: e.target.value })} className="px-2 py-1 rounded border border-slate-300">
                <option value="PERMIT">Permit / Gate Pass</option>
                <option value="SITE_HANDOVER">Site Handover</option>
                <option value="MATERIAL_APPROVAL">Material Approval</option>
                <option value="PROCUREMENT_RECEIPT">Procurement Receipt (Qty)</option>
                <option value="INSPECTION">Workfront Inspection</option>
              </select>
              <input required value={gateForm.title} onChange={(e) => setGateForm({ ...gateForm, title: e.target.value })} placeholder="150mm PVC Pipe Supply Batch" className="col-span-2 px-2 py-1 rounded border border-slate-300" />
              <input type="number" step="0.01" value={gateForm.requiredQty} onChange={(e) => setGateForm({ ...gateForm, requiredQty: e.target.value })} placeholder="Required Qty (e.g. 310)" className="px-2 py-1 rounded border border-slate-300" />
              <input type="number" step="0.01" value={gateForm.acceptedQty} onChange={(e) => setGateForm({ ...gateForm, acceptedQty: e.target.value })} placeholder="Accepted Qty (e.g. 0)" className="px-2 py-1 rounded border border-slate-300" />
              <ActionButton type="submit" variant="outline">{tr("Save Gate", "حفظ البوابة")}</ActionButton>
            </form>
          )}
        </div>

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3 text-xs">
          <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
            <Clock size={15} className="text-brand-purple" />
            <span>{tr("Delay Events & Forecast vs EOT Claims", "سجل أحداث التأخير وتأثير التوقع مقابل التمديد المعتمد")}</span>
          </h4>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {delays.length === 0 ? (
              <p className="text-slate-400">{tr("No delay events logged.", "لا توجد أحداث تأخير مسجلة.")}</p>
            ) : (
              delays.map((d: any) => (
                <div key={d.id} className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-800">{d.code}: {d.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {d.eventDate} · {d.eventType} · Forecast +{d.forecastImpactDays}d · Approved EOT +{d.approvedExtensionDays}d ({d.allegedResponsibleParty || "TBD"})
                    </div>
                  </div>
                  <StatusBadge status={d.reviewStatus} variant={d.reviewStatus === "EOT_APPROVED" ? "success" : "warning"} />
                </div>
              ))
            )}
          </div>
          {canEdit && (
            <form onSubmit={handleSaveDelay} className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
              <select value={delayForm.eventType} onChange={(e) => setDelayForm({ ...delayForm, eventType: e.target.value })} className="px-2 py-1 rounded border border-slate-300">
                <option value="PERMIT">Permit Delay</option>
                <option value="APPROVAL">Material Approval Delay</option>
                <option value="HANDOVER">Site Handover Delay</option>
                <option value="WEATHER">Weather</option>
                <option value="SUPPLY">Supply / Delivery</option>
              </select>
              <input type="date" value={delayForm.eventDate} onChange={(e) => setDelayForm({ ...delayForm, eventDate: e.target.value })} className="px-2 py-1 rounded border border-slate-300" />
              <input required value={delayForm.title} onChange={(e) => setDelayForm({ ...delayForm, title: e.target.value })} placeholder="Delay description" className="col-span-2 px-2 py-1 rounded border border-slate-300" />
              <input type="number" value={delayForm.durationDays} onChange={(e) => setDelayForm({ ...delayForm, durationDays: e.target.value, forecastImpactDays: e.target.value })} placeholder="Duration days" className="px-2 py-1 rounded border border-slate-300" />
              <input value={delayForm.allegedResponsibleParty} onChange={(e) => setDelayForm({ ...delayForm, allegedResponsibleParty: e.target.value })} placeholder="Alleged party" className="px-2 py-1 rounded border border-slate-300" />
              <ActionButton type="submit" variant="outline">{tr("Record Delay", "تسجيل التأخير")}</ActionButton>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
