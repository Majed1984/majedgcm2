import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Activity,
  CheckCircle2,
  Clock,
  Plus,
  Ruler,
  Package,
  RefreshCw,
  Search,
  Edit2,
  X,
  AlertTriangle,
} from "lucide-react";
import { ActionButton, StatusBadge } from "../../SharedComponents";
import { hasPermission } from "../../../lib/erp-engines";
import { useLanguage } from "../../../lib/i18n";

const getRole = () => sessionRoleValue() || "Viewer";

export default function ExecutionReadinessTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const role = getRole();
  const canEdit = hasPermission(role, "projects", "edit") || hasPermission(role, "projects", "submit_time");
  const canEditReadiness = hasPermission(role, "projects", "edit") || hasPermission(role, "procurement", "edit");
  const canApprove = hasPermission(role, "projects", "approve");

  const todayIso = new Date().toISOString().slice(0, 10);
  const defaultDate = project?.startDate ? String(project.startDate).slice(0, 10) : todayIso;

  const [planning, setPlanning] = useState<any>(null);
  const [execData, setExecData] = useState<any>(null);
  const [readiness, setReadiness] = useState<any>(null);
  const [delays, setDelays] = useState<any[]>([]);
  const [statusDate, setStatusDate] = useState(todayIso);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Filters
  const [entrySearch, setEntrySearch] = useState("");
  const [entryStatusFilter, setEntryStatusFilter] = useState("ALL");
  const [gateSearch, setGateSearch] = useState("");
  const [gateStatusFilter, setGateStatusFilter] = useState<"ALL" | "BLOCKED" | "READY">("ALL");

  // Review / Adjustment / Delay Review states
  const [reviewingEntry, setReviewingEntry] = useState<{
    entry: any;
    decision: "APPROVED" | "RETURNED";
    approvedQty: string;
    eligibleForClaim: boolean;
    returnReason: string;
  } | null>(null);

  const [adjustingEntry, setAdjustingEntry] = useState<{
    entry: any;
    deltaQty: string;
    reason: string;
  } | null>(null);

  const [reviewingDelay, setReviewingDelay] = useState<{
    delay: any;
    reviewStatus: "UNDER_REVIEW" | "REJECTED" | "EOT_APPROVED";
    approvedExtensionDays: string;
    notes: string;
  } | null>(null);

  const [entryForm, setEntryForm] = useState({
    entryDate: todayIso,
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

  const emptyGateForm = {
    id: "",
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
    purchaseOrderId: "",
    documentId: "",
    blockingReason: "",
  };
  const [gateForm, setGateForm] = useState(emptyGateForm);

  const [delayForm, setDelayForm] = useState({
    eventType: "PERMIT",
    title: "",
    eventDate: defaultDate,
    durationDays: "3",
    forecastImpactDays: "3",
    sectorId: "",
    allegedResponsibleParty: "Client",
    evidenceUrl: "",
  });

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(null), 5000);
    return () => clearTimeout(timer);
  }, [success]);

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

  const mergedBoqOptions = useMemo(() => {
    const map = new Map<string, { id: string; itemNo: string; description: string; unit: string }>();
    for (const b of project?.boqItems || []) {
      if (b?.id) {
        map.set(b.id, { id: b.id, itemNo: b.itemNo || "", description: b.description || "", unit: b.unit || "" });
      }
    }
    for (const it of execData?.items || []) {
      const id = it?.boqItemId;
      if (id && !map.has(id)) {
        map.set(id, { id, itemNo: it.itemNo || "", description: it.description || "", unit: it.unit || "" });
      }
    }
    return Array.from(map.values());
  }, [project?.boqItems, execData?.items]);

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

  const handleConfirmEntryReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingEntry) return;
    setError(null);
    setSuccess(null);
    const { entry, decision, approvedQty, eligibleForClaim, returnReason } = reviewingEntry;
    try {
      const payload =
        decision === "APPROVED"
          ? { decision, approvedQty: parseFloat(approvedQty), eligibleForClaim }
          : { decision, returnReason: returnReason.trim() };
      await axios.post(`/api/projects/${project.id}/execution-progress/${entry.id}/review`, payload);
      setReviewingEntry(null);
      setSuccess(
        decision === "APPROVED"
          ? tr("Quantity approved and rolled into progress.", "تم اعتماد الكمية وتحديث التقدم.")
          : tr("Returned for site correction.", "تمت إعادة الإدخال للتصحيح.")
      );
      await loadAll();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to review progress entry.");
    }
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingEntry) return;
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/execution-progress/${adjustingEntry.entry.id}/adjust`, {
        deltaQty: parseFloat(adjustingEntry.deltaQty),
        reason: adjustingEntry.reason.trim(),
      });
      setAdjustingEntry(null);
      setSuccess(tr("Post-approval quantity adjustment recorded.", "تم تسجيل تعديل الكمية بعد الاعتماد."));
      await loadAll();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record quantity adjustment.");
    }
  };

  const handleSaveGate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/readiness`, {
        ...gateForm,
        id: gateForm.id || undefined,
        requiredQty: gateForm.requiredQty ? parseFloat(gateForm.requiredQty) : null,
        receivedQty: parseFloat(gateForm.receivedQty) || 0,
        acceptedQty: parseFloat(gateForm.acceptedQty) || 0,
        purchaseOrderId: gateForm.purchaseOrderId.trim() || null,
        documentId: gateForm.documentId.trim() || null,
      });
      setGateForm(emptyGateForm);
      setSuccess(gateForm.id ? tr("Readiness gate updated.", "تم تحديث بوابة الجاهزية.") : tr("Readiness gate saved.", "تم حفظ بوابة الجاهزية."));
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to save readiness gate.");
    }
  };

  const handleLoadGateForEdit = (item: any, g: any) => {
    setGateForm({
      id: g.id,
      activityId: g.activityId || item.activityId || "",
      sectorId: g.sectorId || "",
      gateType: g.gateType || "PROCUREMENT_RECEIPT",
      title: g.title || "",
      requiredQty: g.requiredQty !== null && g.requiredQty !== undefined ? String(g.requiredQty) : "",
      requiredUnit: g.requiredUnit || "m",
      receivedQty: String(g.receivedQty ?? 0),
      acceptedQty: String(g.acceptedQty ?? 0),
      status: g.status || "PENDING",
      responsibleParty: g.responsibleParty || "",
      requestedDate: g.requestedDate || "",
      requiredDate: g.requiredDate || "",
      purchaseOrderId: g.purchaseOrderId || "",
      documentId: g.documentId || "",
      blockingReason: g.blockingReason || "",
    });
  };

  const handleSaveDelay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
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

  const handleConfirmDelayReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingDelay) return;
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/delays/${reviewingDelay.delay.id}/review`, {
        reviewStatus: reviewingDelay.reviewStatus,
        approvedExtensionDays: parseInt(reviewingDelay.approvedExtensionDays, 10) || 0,
        notes: reviewingDelay.notes.trim() || undefined,
      });
      setReviewingDelay(null);
      setSuccess(tr("Delay event review & EOT determination saved.", "تم حفظ مراجعة التأخير وتحديد التمديد."));
      await loadAll();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to review delay event.");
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

  const filteredEntries = (execData?.entries || []).filter((e: any) => {
    if (entryStatusFilter !== "ALL" && e.status !== entryStatusFilter) return false;
    if (entrySearch.trim()) {
      const q = entrySearch.trim().toLowerCase();
      const hay = `${e.code || ""} ${e.activity?.sourceActivityId || ""} ${e.activity?.name || ""} ${e.location?.code || ""} ${e.submittedByName || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredGateItems = (readiness?.items || [])
    .filter((i: any) => i.gates.length > 0 || !i.isReady)
    .filter((i: any) => {
      if (gateStatusFilter === "BLOCKED" && i.isReady) return false;
      if (gateStatusFilter === "READY" && !i.isReady) return false;
      if (gateSearch.trim()) {
        const q = gateSearch.trim().toLowerCase();
        const gatesText = (i.gates || []).map((g: any) => `${g.title || ""} ${g.gateType || ""} ${g.purchaseOrderId || ""} ${g.documentId || ""}`).join(" ");
        const hay = `${i.sourceActivityId || ""} ${i.name || ""} ${i.sector || ""} ${gatesText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="space-y-6 w-full animate-fade-in">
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
              <select
                value={entryForm.boqItemId}
                onChange={(e) => {
                  const chosen = mergedBoqOptions.find((b) => b.id === e.target.value);
                  setEntryForm({ ...entryForm, boqItemId: e.target.value, unit: chosen?.unit || entryForm.unit });
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300"
              >
                <option value="">{tr("BOQ Item (Optional)...", "بند الكميات (اختياري)...")}</option>
                {mergedBoqOptions.map((b) => (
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

        <div className={`bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3 text-xs ${!canEdit ? "lg:col-span-2" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-slate-800">{tr("Daily Quantity Log & Approval Queue", "سجل الكميات اليومية وطابور الاعتماد")}</h4>
            <div className="flex items-center gap-1.5">
              <div className="relative">
                <Search size={12} className="text-slate-400 absolute top-1/2 -translate-y-1/2 start-2 pointer-events-none" />
                <input
                  type="text"
                  value={entrySearch}
                  onChange={(e) => setEntrySearch(e.target.value)}
                  placeholder={tr("Search entries...", "بحث...")}
                  className="ps-6 pe-2 py-1 rounded border border-slate-300 text-[11px] w-32"
                />
              </div>
              <select value={entryStatusFilter} onChange={(e) => setEntryStatusFilter(e.target.value)} className="px-2 py-1 rounded border border-slate-300 text-[11px] bg-white">
                <option value="ALL">{tr("All", "الكل")}</option>
                <option value="SUBMITTED">{tr("Pending", "معلق")}</option>
                <option value="APPROVED">{tr("Approved", "معتمد")}</option>
                <option value="RETURNED">{tr("Returned", "مرتجع")}</option>
              </select>
            </div>
          </div>

          {reviewingEntry && (
            <form onSubmit={handleConfirmEntryReview} className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {reviewingEntry.decision === "APPROVED" ? tr("Approve Entry", "اعتماد الإدخال") : tr("Return Entry for Correction", "إرجاع الإدخال للتصحيح")}:{" "}
                  <span className="font-mono text-brand-purple">{reviewingEntry.entry.code}</span>
                </span>
                <button type="button" onClick={() => setReviewingEntry(null)} className="text-slate-500 hover:text-slate-800 cursor-pointer"><X size={14} /></button>
              </div>
              {reviewingEntry.decision === "APPROVED" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">{tr("Approved Qty", "الكمية المعتمدة")} ({reviewingEntry.entry.unit})</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={reviewingEntry.approvedQty}
                      onChange={(e) => setReviewingEntry({ ...reviewingEntry, approvedQty: e.target.value })}
                      className="w-28 px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 mt-4 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reviewingEntry.eligibleForClaim}
                      onChange={(e) => setReviewingEntry({ ...reviewingEntry, eligibleForClaim: e.target.checked })}
                    />
                    <span>{tr("Eligible for Claim", "مؤهل للمطالبة")}</span>
                  </label>
                  <div className="ms-auto mt-4">
                    <ActionButton type="submit" size="sm" variant="primary">{tr("Confirm Approval", "تأكيد الاعتماد")}</ActionButton>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    required
                    value={reviewingEntry.returnReason}
                    onChange={(e) => setReviewingEntry({ ...reviewingEntry, returnReason: e.target.value })}
                    placeholder={tr("Required return reason (e.g. Survey sheet missing)", "سبب الإرجاع المطلوب...")}
                    className="flex-1 min-w-[200px] px-2.5 py-1 rounded border border-slate-300 bg-white"
                  />
                  <ActionButton type="submit" size="sm" variant="danger">{tr("Confirm Return", "تأكيد الإرجاع")}</ActionButton>
                </div>
              )}
            </form>
          )}

          {adjustingEntry && (
            <form onSubmit={handleSubmitAdjustment} className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {tr("Post-Approval Adjustment for", "تعديل بعد الاعتماد لـ")}{" "}
                  <span className="font-mono text-brand-purple">{adjustingEntry.entry.code}</span>
                </span>
                <button type="button" onClick={() => setAdjustingEntry(null)} className="text-slate-500 hover:text-slate-800 cursor-pointer"><X size={14} /></button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  step="0.01"
                  required
                  value={adjustingEntry.deltaQty}
                  onChange={(e) => setAdjustingEntry({ ...adjustingEntry, deltaQty: e.target.value })}
                  placeholder={`Delta Qty (+/- ${adjustingEntry.entry.unit})`}
                  className="w-32 px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                />
                <input
                  type="text"
                  required
                  value={adjustingEntry.reason}
                  onChange={(e) => setAdjustingEntry({ ...adjustingEntry, reason: e.target.value })}
                  placeholder={tr("Adjustment reason (required)", "سبب التعديل (إلزامي)")}
                  className="flex-1 min-w-[180px] px-2 py-1 rounded border border-slate-300 bg-white"
                />
                <ActionButton type="submit" size="sm" variant="primary">{tr("Save Adjustment", "حفظ التعديل")}</ActionButton>
              </div>
            </form>
          )}

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {filteredEntries.length === 0 ? (
              <p className="text-slate-400">{tr("No daily quantity entries match.", "لا توجد إدخالات كمية مطابقة.")}</p>
            ) : (
              filteredEntries.map((e: any) => (
                <div key={e.id} className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">
                      <span className="font-mono text-brand-purple me-1.5">{e.code}</span>
                      {e.activity?.sourceActivityId} · {e.reportedQty} {e.unit}
                      {e.status === "APPROVED" && e.approvedQty !== null && (
                        <span className="text-emerald-700 ms-1.5">(Approved: {e.approvedQty} {e.unit})</span>
                      )}
                      {e.isAdjustment && <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded ms-1.5">ADJ</span>}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {e.entryDate} · {e.location?.code || "Shared scope"} · By {e.submittedByName || "Engineer"}
                      {e.returnReason && <span className="text-rose-700 ms-1.5">· Reason: {e.returnReason}</span>}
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
                          onClick={() =>
                            setReviewingEntry({
                              entry: e,
                              decision: "APPROVED",
                              approvedQty: String(e.reportedQty ?? 0),
                              eligibleForClaim: true,
                              returnReason: "",
                            })
                          }
                          className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
                        >
                          {tr("Approve", "اعتماد")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setReviewingEntry({
                              entry: e,
                              decision: "RETURNED",
                              approvedQty: "0",
                              eligibleForClaim: false,
                              returnReason: "",
                            })
                          }
                          className="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold border border-rose-200 cursor-pointer"
                        >
                          {tr("Return", "إرجاع")}
                        </button>
                      </>
                    )}
                    {canApprove && e.status === "APPROVED" && !e.isAdjustment && (
                      <button
                        type="button"
                        onClick={() => setAdjustingEntry({ entry: e, deltaQty: "", reason: "" })}
                        className="px-2 py-1 rounded bg-amber-50 text-amber-800 font-semibold border border-amber-200 hover:bg-amber-100 cursor-pointer"
                      >
                        {tr("Adjust", "تعديل")}
                      </button>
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
              <Package size={15} className="text-brand-purple" />
              <span>{tr("Sector Readiness, Permits & Supply Gates", "جاهزية القطاعات والتصاريح واستلام المواد")}</span>
            </h4>
            <div className="flex items-center gap-1.5">
              <div className="relative">
                <Search size={12} className="text-slate-400 absolute top-1/2 -translate-y-1/2 start-2 pointer-events-none" />
                <input
                  type="text"
                  value={gateSearch}
                  onChange={(e) => setGateSearch(e.target.value)}
                  placeholder={tr("Search gates...", "بحث...")}
                  className="ps-6 pe-2 py-1 rounded border border-slate-300 text-[11px] w-28"
                />
              </div>
              <select value={gateStatusFilter} onChange={(e) => setGateStatusFilter(e.target.value as any)} className="px-2 py-1 rounded border border-slate-300 text-[11px] bg-white">
                <option value="ALL">{tr("All", "الكل")}</option>
                <option value="BLOCKED">{tr("Blocked", "موقوفة")}</option>
                <option value="READY">{tr("Ready", "جاهزة")}</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto">
            {filteredGateItems.length === 0 ? (
              <p className="text-slate-400">{tr("No readiness gates match.", "لا توجد بوابات جاهزية مطابقة.")}</p>
            ) : (
              filteredGateItems.map((item: any) => (
                <div key={item.activityId} className="border border-slate-200 rounded-lg p-2.5 bg-slate-50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">{item.sourceActivityId} — {item.name} ({item.sector})</span>
                    <StatusBadge status={item.status} variant={item.isReady ? "success" : "error"} />
                  </div>
                  {(item.gates || []).map((g: any) => (
                    <div key={g.id} className="bg-white border border-slate-200 rounded px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800">{g.title} <span className="text-[10px] text-slate-400">({g.gateType})</span></div>
                        <div className="text-[11px] text-slate-500">
                          {g.requiredQty !== null && g.requiredQty !== undefined
                            ? `Rec: ${g.receivedQty ?? 0} · Acc: ${g.acceptedQty ?? 0} / ${g.requiredQty} ${g.requiredUnit || ""}`
                            : `Status: ${g.status}`}
                          {g.purchaseOrderId ? ` · PO: ${g.purchaseOrderId}` : ""}
                          {g.documentId ? ` · Doc: ${g.documentId}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge
                          status={g.status}
                          variant={["APPROVED", "RECEIVED", "ACCEPTED", "RELEASED"].includes(g.status) ? "success" : "warning"}
                        />
                        {canEditReadiness && (
                          <button
                            type="button"
                            onClick={() => handleLoadGateForEdit(item, g)}
                            className="px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-brand-purple font-semibold hover:bg-indigo-100 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit2 size={11} />
                            <span>{tr("Update", "تحديث")}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {item.reasons.map((r: any, idx: number) => (
                    <p key={idx} className="text-[11px] text-rose-700 font-medium">• {r.message}</p>
                  ))}
                </div>
              ))
            )}
          </div>
          {canEditReadiness && (
            <form onSubmit={handleSaveGate} className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2">
              {gateForm.id && (
                <div className="col-span-2 flex items-center justify-between bg-indigo-50 text-brand-purple px-2.5 py-1 rounded text-[11px] font-semibold">
                  <span>{tr("Updating existing gate:", "تحديث بوابة حالية:")} {gateForm.title}</span>
                  <button type="button" onClick={() => setGateForm(emptyGateForm)} className="hover:underline cursor-pointer">{tr("Cancel Edit", "إلغاء التعديل")}</button>
                </div>
              )}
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
                <option value="DOCUMENT">Document Submittal</option>
              </select>
              <input required value={gateForm.title} onChange={(e) => setGateForm({ ...gateForm, title: e.target.value })} placeholder="150mm PVC Pipe Supply Batch" className="px-2 py-1 rounded border border-slate-300" />
              <select value={gateForm.status} onChange={(e) => setGateForm({ ...gateForm, status: e.target.value })} className="px-2 py-1 rounded border border-slate-300">
                <option value="PENDING">PENDING</option>
                <option value="RECEIVED">RECEIVED</option>
                <option value="ACCEPTED">ACCEPTED</option>
                <option value="APPROVED">APPROVED</option>
                <option value="RELEASED">RELEASED</option>
                <option value="BLOCKED">BLOCKED</option>
              </select>
              <input type="number" step="0.01" value={gateForm.requiredQty} onChange={(e) => setGateForm({ ...gateForm, requiredQty: e.target.value })} placeholder="Required Qty (e.g. 310)" className="px-2 py-1 rounded border border-slate-300" />
              <input type="number" step="0.01" value={gateForm.receivedQty} onChange={(e) => setGateForm({ ...gateForm, receivedQty: e.target.value })} placeholder="Received Qty" className="px-2 py-1 rounded border border-slate-300" />
              <input type="number" step="0.01" value={gateForm.acceptedQty} onChange={(e) => setGateForm({ ...gateForm, acceptedQty: e.target.value })} placeholder="Accepted Qty" className="px-2 py-1 rounded border border-slate-300" />
              <input value={gateForm.purchaseOrderId} onChange={(e) => setGateForm({ ...gateForm, purchaseOrderId: e.target.value })} placeholder="PO Ref (optional)" className="px-2 py-1 rounded border border-slate-300" />
              <input value={gateForm.documentId} onChange={(e) => setGateForm({ ...gateForm, documentId: e.target.value })} placeholder="Document Ref (optional)" className="col-span-2 px-2 py-1 rounded border border-slate-300" />
              <ActionButton type="submit" variant="outline">{gateForm.id ? tr("Update Gate", "تحديث البوابة") : tr("Save Gate", "حفظ البوابة")}</ActionButton>
            </form>
          )}
        </div>

        <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3 text-xs">
          <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
            <Clock size={15} className="text-brand-purple" />
            <span>{tr("Delay Events & Forecast vs EOT Claims", "سجل أحداث التأخير وتأثير التوقع مقابل التمديد المعتمد")}</span>
          </h4>

          {reviewingDelay && (
            <form onSubmit={handleConfirmDelayReview} className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {tr("Review Delay / EOT:", "مراجعة التأخير / التمديد:")} <span className="font-mono text-brand-purple">{reviewingDelay.delay.code}</span>
                </span>
                <button type="button" onClick={() => setReviewingDelay(null)} className="text-slate-500 hover:text-slate-800 cursor-pointer"><X size={14} /></button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={reviewingDelay.reviewStatus}
                  onChange={(e) => setReviewingDelay({ ...reviewingDelay, reviewStatus: e.target.value as any })}
                  className="px-2 py-1 rounded border border-slate-300 bg-white"
                >
                  <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                  <option value="EOT_APPROVED">EOT_APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
                <input
                  type="number"
                  min="0"
                  disabled={reviewingDelay.reviewStatus !== "EOT_APPROVED"}
                  value={reviewingDelay.approvedExtensionDays}
                  onChange={(e) => setReviewingDelay({ ...reviewingDelay, approvedExtensionDays: e.target.value })}
                  placeholder="Approved EOT days"
                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono disabled:opacity-50"
                />
                <input
                  type="text"
                  value={reviewingDelay.notes}
                  onChange={(e) => setReviewingDelay({ ...reviewingDelay, notes: e.target.value })}
                  placeholder="Determination notes"
                  className="px-2 py-1 rounded border border-slate-300 bg-white"
                />
              </div>
              <div className="flex justify-end">
                <ActionButton type="submit" size="sm" variant="primary">{tr("Save Determination", "حفظ القرار")}</ActionButton>
              </div>
            </form>
          )}

          <div className="space-y-2 max-h-60 overflow-y-auto">
            {delays.length === 0 ? (
              <p className="text-slate-400">{tr("No delay events logged.", "لا توجد أحداث تأخير مسجلة.")}</p>
            ) : (
              delays.map((d: any) => (
                <div key={d.id} className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">{d.code}: {d.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {d.eventDate} · {d.eventType} · Forecast +{d.forecastImpactDays}d · Approved EOT +{d.approvedExtensionDays}d ({d.allegedResponsibleParty || "TBD"})
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={d.reviewStatus} variant={d.reviewStatus === "EOT_APPROVED" ? "success" : d.reviewStatus === "REJECTED" ? "error" : "warning"} />
                    {canApprove && (
                      <button
                        type="button"
                        onClick={() =>
                          setReviewingDelay({
                            delay: d,
                            reviewStatus: d.reviewStatus || "UNDER_REVIEW",
                            approvedExtensionDays: String(d.approvedExtensionDays || d.forecastImpactDays || 0),
                            notes: d.notes || "",
                          })
                        }
                        className="px-2 py-0.5 rounded bg-indigo-50 text-brand-purple border border-indigo-200 font-semibold hover:bg-indigo-100 cursor-pointer"
                      >
                        {tr("Review / EOT", "مراجعة / تمديد")}
                      </button>
                    )}
                  </div>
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
