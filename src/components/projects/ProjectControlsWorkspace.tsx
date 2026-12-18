import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import axios from "axios";
import { ShieldCheck, AlertTriangle, CheckCircle2, FileCheck2, Lock, Compass, BookOpen, Users } from "lucide-react";
import { hasPermission, shouldMask } from "../../lib/erp-engines";
import { useLanguage } from "../../lib/i18n";
import { formatSar } from "../../lib/money";
import { ActionButton, FormError, StatusBadge } from "../SharedComponents";

const budgetFields = [
  "estMaterials",
  "estManpower",
  "estEquipment",
  "estSubcontractor",
  "estTransportation",
  "estOverhead",
  "estOtherCosts",
];

const budgetNames: [string, string][] = [
  ["Materials", "المواد"],
  ["Manpower", "العمالة"],
  ["Equipment", "المعدات"],
  ["Subcontractor", "مقاول الباطن"],
  ["Transport", "النقل"],
  ["Overhead", "التكاليف الإدارية"],
  ["Other", "أخرى"],
];

const names: Record<string, [string, string]> = {
  CHARTER: ["Project charter & objectives", "ميثاق المشروع والأهداف"],
  STAKEHOLDER: ["Stakeholder governance matrix", "سجل أصحاب المصلحة"],
  BASELINE: ["Budget baseline / revision", "خط الأساس للميزانية / تعديل"],
  FORECAST: ["Cost forecast", "توقع التكلفة"],
  PROGRESS_REPORT: ["Progress certification", "اعتماد تقدم العمل"],
  RISK: ["Risk register", "سجل المخاطر"],
  QUALITY_ISSUE: ["Quality issue", "ملاحظة الجودة"],
  DEPENDENCY: ["Schedule dependency", "اعتماديات الجدول"],
  HANDOVER: ["Handover acceptance", "اعتماد التسليم"],
  FINANCIAL_CLOSE: ["Financial closeout", "الإقفال المالي"],
  SETTLEMENT: ["Settlement follow-up", "متابعة التسويات"],
  LESSONS_LEARNED: ["Lessons learned & closeout review", "الدروس المستفادة ومراجعة الإقفال"],
};

const approvalKinds = ["BASELINE", "PROGRESS_REPORT", "HANDOVER", "FINANCIAL_CLOSE"];

const READINESS_TABS: Record<string, string> = {
  requests: "requisitions",
  time: "personnel",
  claims: "billing",
  changes: "costs",
  equipment: "requisitions",
  assignments: "personnel",
  issues: "controls",
};

const READINESS_LABELS_AR: Record<string, string> = {
  requests: "طلبات الموارد المفتوحة",
  time: "ساعات العمل بانتظار المراجعة",
  claims: "مطالبات الفوترة المعلقة",
  changes: "التعديلات المعلقة",
  equipment: "المعدات بانتظار الإرجاع",
  assignments: "الأفراد بانتظار إنهاء التكليف",
  issues: "المخاطر أو ملاحظات الجودة المفتوحة",
};

const FINANCIAL_LABELS_AR: Record<string, string> = {
  retention: "أرصدة الضمان بانتظار التحرير والتسوية",
  advance: "أرصدة الدفعات المقدمة بانتظار التسوية",
  unissuedSources: "مصادر فوترة بانتظار إصدار الفواتير",
  purchaseOrders: "أوامر شراء بانتظار الاستلام أو مطابقة الفواتير",
  supplierBills: "فواتير الموردين بانتظار السداد",
  payroll: "مصادر رواتب المشروع بانتظار الدفع",
  financialRequests: "موارد بانتظار الإقفال المالي",
  unbilled: "مطالبات معتمدة بانتظار الفوترة",
  invoices: "فواتير العملاء بانتظار التحصيل",
};

const payloadCache = new WeakMap<object, any>();

/** Parse a record payload once per record object; returns null when the payload is not valid JSON. */
function recordPayload(record: any): any {
  if (!record || typeof record !== "object") return null;
  if (payloadCache.has(record)) return payloadCache.get(record);
  let parsed: any = null;
  try {
    parsed = JSON.parse(record.payload || "{}");
  } catch {
    parsed = null;
  }
  payloadCache.set(record, parsed);
  return parsed;
}

const buildAllocations = (project: any) =>
  (project.milestones || [])
    .flatMap((m: any) => m.stages || [])
    .map((s: any) => ({
      stageId: s.id,
      ...Object.fromEntries(budgetFields.map((k) => [k, Number(s[k] || 0)])),
    }));

const buildScopePlan = (project: any) =>
  (project.scopes || []).map((s: any) => ({
    id: s.id,
    title: s.title,
    description: s.description,
    quantity: s.quantity,
    unit: s.unit,
    contractValue: s.contractValue,
    notes: s.notes,
  }));

export default function ProjectControlsWorkspace({
  project,
  role,
  onUpdate,
}: {
  project: any;
  role: string;
  onUpdate: () => void;
}) {
  const { language, isRtl } = useLanguage();
  const tr = (en: string, ar: string) => (language === "ar" ? ar : en);
  const location = useLocation();
  const money = (value: any) =>
    value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
      ? formatSar(value, language)
      : String(value ?? "—");
  const confirmAction = (en: string, ar: string) => window.confirm(tr(en, ar));

  const [ready, setReady] = useState<any>(null);
  const [records, setRecords] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  const [kind, setKind] = useState(hasPermission(role, "projects", "edit") ? (!shouldMask(role,"projects") && ["DRAFT","PLANNED","NOT_STARTED"].includes(project.status) ? "BASELINE" : "RISK") : "FINANCIAL_CLOSE");
  const [filter, setFilter] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [stageId, setStageId] = useState("");
  const [predecessorId, setPredecessorId] = useState("");
  const [progress, setProgress] = useState("");
  const [closeoutPolicy, setCloseoutPolicy] = useState("KEEP_OPEN");
  const [ownerId, setOwnerId] = useState("");
  const [owners, setOwners] = useState<any[]>([]);

  const [correctionNote, setCorrectionNote] = useState("");
  const [correctionReference, setCorrectionReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState("");

  const [allocations, setAllocations] = useState<any[]>(() => buildAllocations(project));

  const [scopePlan, setScopePlan] = useState<any[]>(() => buildScopePlan(project));

  const syncedVersion = useRef(`${project.id}|${project.updatedAt}`);
  useEffect(() => {
    const version = `${project.id}|${project.updatedAt}`;
    if (syncedVersion.current === version) return;
    syncedVersion.current = version;
    setAllocations(buildAllocations(project));
    setScopePlan(buildScopePlan(project));
  }, [project.id, project.updatedAt]);

  const key = useRef(crypto.randomUUID());
  const canEdit = hasPermission(role, "projects", "edit");
  const canFinance = hasPermission(role, "finance", "approve");
  const canApprove = hasPermission(role, "projects", "approve");
  const masked = shouldMask(role, "projects");

  useEffect(() => {
    if (canFinance) {
      axios
        .get(`/api/projects/${project.id}/settlement-owners`)
        .then((r) => setOwners(r.data))
        .catch(() => setOwners([]));
    }
  }, [project.id, canFinance]);

  const stages = (project.milestones || []).flatMap((m: any) => m.stages || []);

  const load = async () => {
    const [a, b] = await Promise.all([
      axios.get(`/api/projects/${project.id}/workflow`),
      axios.get(`/api/projects/${project.id}/controls`, {
        params: { page, kind: filter || undefined },
      }),
    ]);
    setReady(a.data);
    setRecords(b.data.items);
    setTotal(b.data.total);
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      axios.get(`/api/projects/${project.id}/workflow`),
      axios.get(`/api/projects/${project.id}/controls`, {
        params: { page, kind: filter || undefined },
      }),
    ])
      .then(([a, b]) => {
        if (active) {
          setReady(a.data);
          setRecords(b.data.items);
          setTotal(b.data.total);
        }
      })
      .catch((e) => {
        if (active) {
          setError(
            e.response?.data?.error ||
              tr("Unable to load workflow controls.", "تعذر تحميل ضوابط سير العمل.")
          );
        }
      });
    return () => {
      active = false;
    };
  }, [project.id, page, filter]);

  useEffect(() => {
    key.current = crypto.randomUUID();
  }, [
    project.id,
    kind,
    title,
    description,
    reference,
    amount,
    targetDate,
    stageId,
    predecessorId,
    progress,
    allocations,
    scopePlan,
    closeoutPolicy,
    ownerId,
  ]);

  const run = async (action: () => Promise<any>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let actionSucceeded = false;
    try {
      try {
        await action();
        actionSucceeded = true;
      } catch (e: any) {
        setError(
          e.response?.data?.error ||
            tr(
              "Unable to confirm this action. Refresh and retry.",
              "تعذر تأكيد الإجراء. يرجى التحديث والمحاولة."
            )
        );
        if (e.response?.status === 409) {
          // A stale record version: refresh so the next attempt uses the latest version.
          try {
            await load();
          } catch {
            /* the action error above is already shown */
          }
        }
      }
      if (actionSucceeded) {
        try {
          await load();
        } catch {
          setError(
            tr(
              "Saved, but the list could not be refreshed. Reload to see the latest data.",
              "تم الحفظ، لكن تعذر تحديث القائمة. أعد تحميل الصفحة لعرض أحدث البيانات."
            )
          );
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const review = (record: any, decision: string) => {
    if (
      !confirmAction(
        decision === "APPROVED" ? "Approve this record? This cannot be undone." : "Reject this record? This cannot be undone.",
        decision === "APPROVED" ? "اعتماد هذا السجل؟ لا يمكن التراجع عن ذلك." : "رفض هذا السجل؟ لا يمكن التراجع عن ذلك."
      )
    )
      return;
    return run(async () => {
      await axios.post(`/api/projects/${project.id}/controls/${record.id}/review`, {
        decision,
        note,
        version: record.version,
      });
      setSelected("");
      setNote("");
      onUpdate();
    });
  };

  const handleSubmitRecord = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      await axios.post(
        `/api/projects/${project.id}/controls`,
        {
          kind,
          title,
          description,
          reference,
          ...(kind === "FINANCIAL_CLOSE"
            ? {
                closeoutPolicy,
                ownerId: closeoutPolicy === "TRANSFER_TO_SETTLEMENT" ? ownerId : undefined,
              }
            : {}),
          amount: amount === "" ? undefined : Number(amount),
          targetDate: targetDate || undefined,
          stageId: stageId || undefined,
          predecessorId: predecessorId || undefined,
          progress: progress === "" ? undefined : Number(progress),
          ...(kind === "BASELINE" ? { allocations, scopePlan } : {}),
        },
        { headers: { "Idempotency-Key": key.current } }
      );
      setTitle("");
      setDescription("");
      setReference("");
      key.current = crypto.randomUUID();
      onUpdate();
    });
  };

  const kindIcon = (k: string) => {
    if (k === "CHARTER") return <Compass size={14} className="text-brand-purple shrink-0" />;
    if (k === "STAKEHOLDER") return <Users size={14} className="text-indigo-600 shrink-0" />;
    if (k === "LESSONS_LEARNED") return <BookOpen size={14} className="text-emerald-600 shrink-0" />;
    if (k === "BASELINE") return <Lock size={14} className="text-brand-purple shrink-0" />;
    return <FileCheck2 size={14} className="text-slate-500 shrink-0" />;
  };

  return (
    <section
      dir={isRtl ? "rtl" : "ltr"}
      className="space-y-6 min-w-0 max-w-full"
      data-testid="project-controls-workspace"
    >
      {/* Header Banner */}
      <header className="bg-white rounded-xl border border-brand-border p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck size={18} className="text-brand-purple shrink-0" />
            <h2 className="text-base sm:text-lg font-semibold text-slate-900">
              {tr("Project Actions & Governance", "مهام المشروع والحوكمة")}
            </h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-brand-purple border border-indigo-100">
              {tr("Dual-Control Stage Gates", "رقابة البوابات المزدوجة")}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {tr(
              "Plan, certify, resolve issues and close the project with traceable evidence. Navigation does not imply approval.",
              "التخطيط واعتماد التقدم ومعالجة الملاحظات وإقفال المشروع بأدلة موثقة. التنقل بين الصفحات لا يعني الاعتماد."
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {canEdit && ["DRAFT", "PLANNED", "NOT_STARTED"].includes(project.status) && (
            <ActionButton
              disabled={busy || !ready?.hasBaseline}
              onClick={() =>
                confirmAction("Activate the approved plan?", "تفعيل الخطة المعتمدة؟") &&
                run(async () => {
                  await axios.put(`/api/projects/${project.id}`, { status: "ACTIVE" });
                  onUpdate();
                })
              }
            >
              {tr("Activate approved plan", "تفعيل الخطة المعتمدة")}
            </ActionButton>
          )}
          {canApprove && ["ACTIVE", "IN_PROGRESS", "CLOSING"].includes(project.status) && (
            <ActionButton
              disabled={busy || !ready?.canComplete}
              onClick={() =>
                confirmAction("Approve physical completion? This cannot be undone.", "اعتماد الإكمال الميداني؟ لا يمكن التراجع عن ذلك.") &&
                run(async () => {
                  await axios.put(`/api/projects/${project.id}`, { status: "COMPLETED" });
                  onUpdate();
                })
              }
            >
              {tr("Approve physical completion", "اعتماد الإكمال الميداني")}
            </ActionButton>
          )}
          {canFinance && ["COMPLETED", "CANCELLED"].includes(project.status) && (
            <ActionButton
              disabled={busy}
              onClick={() =>
                confirmAction("Archive this project? This cannot be undone.", "أرشفة هذا المشروع؟ لا يمكن التراجع عن ذلك.") &&
                run(async () => {
                  await axios.put(`/api/projects/${project.id}`, { status: "ARCHIVED" });
                  onUpdate();
                })
              }
            >
              {tr("Archive after financial close", "الأرشفة بعد الإقفال المالي")}
            </ActionButton>
          )}
        </div>
      </header>

      {error && <FormError message={error} />}

      {/* Gate Readiness Matrix */}
      {ready && (
        <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              {tr("Readiness & next actions", "الجاهزية والإجراءات التالية")}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold border ${
                  ready.hasBaseline
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-600 border-slate-200"
                }`}
              >
                {tr("Approved baseline", "خط الأساس المعتمد")}: {ready.hasBaseline ? "✓" : "—"}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-semibold border ${
                  ready.hasHandover
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-600 border-slate-200"
                }`}
              >
                {tr("Approved handover", "التسليم المعتمد")}: {ready.hasHandover ? "✓" : "—"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {ready.items.map((i: any) => {
              const clear = Number(i.count || 0) === 0;
              return (
                <Link
                  key={i.key}
                  to={{ search: `?tab=${READINESS_TABS[i.key] || "controls"}` }}
                  state={location.state}
                  className={`border rounded-xl p-3 text-xs transition-colors flex items-center justify-between gap-2 focus-visible:outline-indigo-600 ${
                    clear
                      ? "border-slate-200 bg-slate-50/40 text-slate-600 hover:border-slate-300"
                      : "border-amber-200 bg-amber-50/50 text-amber-950 hover:border-amber-300"
                  }`}
                >
                  <span className="font-medium leading-snug">
                    {tr(i.label, READINESS_LABELS_AR[i.key] || i.label)}
                  </span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded-full text-xs shrink-0 ${
                      clear ? "bg-emerald-100 text-emerald-800" : "bg-amber-200/80 text-amber-900"
                    }`}
                  >
                    {i.count}
                  </span>
                </Link>
              );
            })}
          </div>

          {Array.isArray(ready.financialItems) && ready.financialItems.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {tr("Financial Closeout Gates", "بوابات الإقفال المالي")}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {ready.financialItems.map((i: any) => {
                  const clear = Number(i.count || 0) === 0;
                  return (
                    <div
                      key={i.key}
                      className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                        clear
                          ? "bg-slate-50/60 border-slate-200 text-slate-600"
                          : "bg-rose-50/50 border-rose-200 text-rose-900"
                      }`}
                    >
                      <span className="truncate">
                        {tr(i.label, FINANCIAL_LABELS_AR[i.key] || i.label)}
                      </span>
                      <span className="font-mono font-bold shrink-0">{i.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div
            className={`flex items-center gap-2 p-3 rounded-lg text-xs font-medium border ${
              ready.canComplete
                ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                : "bg-slate-50 border-slate-200 text-slate-700"
            }`}
          >
            {ready.canComplete ? (
              <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle size={15} className="text-amber-600 shrink-0" />
            )}
            <span>
              {ready.canComplete
                ? tr("Ready for an authorized completion decision.", "جاهز لقرار الإكمال من المخول.")
                : tr(
                    "Resolve the outstanding actions, certify work and approve handover before completing.",
                    "استكمال المهام المعلقة واعتماد العمل والتسليم قبل الإكمال."
                  )}
            </span>
          </div>
        </div>
      )}

      {/* Controlled Correction Banner (after physical completion) */}
      {canApprove && project.status === "COMPLETED" && (
        <form
          className="border border-amber-200 rounded-xl p-5 bg-amber-50/70 shadow-xs space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await axios.post(`/api/projects/${project.id}/reopen`, {
                note: correctionNote,
                reference: correctionReference,
              });
              onUpdate();
            });
          }}
        >
          <h3 className="text-sm font-semibold text-amber-950">
            {tr("Authorized correction", "تصحيح مصرح")}
          </h3>
          <p className="text-xs sm:text-sm text-amber-900">
            {tr(
              "Reopening supersedes handover and financial-close approvals. Reapproval is required; posted source transactions remain protected.",
              "إعادة الفتح تلغي سريان اعتماد التسليم والإقفال المالي وتستلزم إعادة الاعتماد، مع حماية المعاملات المرحلة."
            )}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">
              {tr("Authorization reference", "مرجع التصريح")}
              <input
                required
                value={correctionReference}
                onChange={(e) => setCorrectionReference(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {tr("Correction reason", "سبب التصحيح")}
              <textarea
                required
                rows={2}
                value={correctionNote}
                onChange={(e) => setCorrectionNote(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              />
            </label>
          </div>
          <ActionButton type="submit" disabled={busy}>
            {tr("Reopen for correction", "إعادة الفتح للتصحيح")}
          </ActionButton>
        </form>
      )}

      {/* Create Planning, Governance, Charter or Closeout Record */}
      {(canEdit || canFinance) && (
        <form
          className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4"
          onSubmit={handleSubmitRecord}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              {tr("Create a planning or control record", "إنشاء سجل تخطيط أو رقابة")}
            </h3>
            <span className="text-[11px] font-medium text-slate-500">
              {tr("ISO 21502 · PMI · FIDIC Register", "سجل ISO 21502 · PMI · FIDIC")}
            </span>
          </div>

          <fieldset disabled={busy} className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
            <label className="block text-xs font-semibold text-slate-700 min-w-0">
              {tr("Record type", "نوع السجل")}
              <select
                data-testid="project-control-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              >
                {Object.entries(names)
                  .filter(
                    ([k]) =>
                      k !== "SETTLEMENT" &&
                      (canEdit || k === "FINANCIAL_CLOSE") &&
                      (!["BASELINE", "FORECAST", "FINANCIAL_CLOSE"].includes(k) || !masked)
                  )
                  .map(([k, n]) => (
                    <option key={k} value={k}>
                      {n[language === "ar" ? 1 : 0]}
                    </option>
                  ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-slate-700 min-w-0">
              {tr("Title", "العنوان")}
              <input
                data-testid="project-control-title"
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 md:col-span-2 min-w-0">
              {tr("Supporting evidence / description", "الأدلة / الوصف")}
              <textarea
                data-testid="project-control-description"
                required
                rows={3}
                maxLength={8000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              />
            </label>

            {["BASELINE", "FORECAST"].includes(kind) && (
              <label className="block text-xs font-semibold text-slate-700 min-w-0">
                {tr("Total cost amount (SAR)", "إجمالي التكلفة (ريال)")}
                <input
                  data-testid="project-control-amount"
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white font-mono w-full"
                />
              </label>
            )}

            {kind === "BASELINE" && (
              <div className="md:col-span-2 space-y-4 min-w-0">
                <p className="text-xs sm:text-sm text-slate-600">
                  {tr(
                    "These are proposed allocations. Existing budgets and scope change only after a different authorized reviewer approves this version.",
                    "هذه تخصيصات مقترحة. لا تتغير الميزانية أو النطاق إلا بعد اعتماد النسخة من مراجع مخول آخر."
                  )}
                </p>
                {allocations.map((a, index) => (
                  <details
                    key={a.stageId}
                    className="border border-brand-border rounded-lg p-3 bg-slate-50/60"
                  >
                    <summary className="cursor-pointer text-xs sm:text-sm font-semibold text-slate-900">
                      {stages.find((s: any) => s.id === a.stageId)?.name}
                    </summary>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
                      {budgetFields.map((f, i) => (
                        <label key={f} className="block text-xs font-medium text-slate-700 min-w-0">
                          {budgetNames[i][language === "ar" ? 1 : 0]}
                          <input
                            required
                            type="number"
                            min="0"
                            step="0.01"
                            value={a[f]}
                            onChange={(e) =>
                              setAllocations((rows) =>
                                rows.map((r, n) =>
                                  n === index ? { ...r, [f]: Number(e.target.value) } : r
                                )
                              )
                            }
                            className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white font-mono w-full"
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                ))}

                <h4 className="text-xs sm:text-sm font-semibold text-slate-900">
                  {tr("Proposed commercial scope", "النطاق التجاري المقترح")}
                </h4>
                {scopePlan.map((s, index) => (
                  <div
                    key={s.id || index}
                    className="grid grid-cols-1 sm:grid-cols-2 gap-3 border border-brand-border p-3 rounded-lg bg-slate-50/50"
                  >
                    <label className="block text-xs font-medium text-slate-700 min-w-0">
                      {tr("Scope title", "عنوان النطاق")}
                      <input
                        required
                        value={s.title}
                        onChange={(e) =>
                          setScopePlan((rows) =>
                            rows.map((r, n) =>
                              n === index ? { ...r, title: e.target.value } : r
                            )
                          )
                        }
                        className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white w-full"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700 min-w-0">
                      {tr("Quantity", "الكمية")}
                      <input
                        required
                        type="number"
                        min="0.000001"
                        step="any"
                        value={s.quantity}
                        onChange={(e) =>
                          setScopePlan((rows) =>
                            rows.map((r, n) =>
                              n === index ? { ...r, quantity: Number(e.target.value) } : r
                            )
                          )
                        }
                        className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white font-mono w-full"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700 min-w-0">
                      {tr("Value (SAR)", "القيمة (ريال)")}
                      <input
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        value={s.contractValue}
                        onChange={(e) =>
                          setScopePlan((rows) =>
                            rows.map((r, n) =>
                              n === index ? { ...r, contractValue: Number(e.target.value) } : r
                            )
                          )
                        }
                        className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white font-mono w-full"
                      />
                    </label>
                    <div className="flex items-end">
                      <ActionButton
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setScopePlan((rows) => rows.filter((_, n) => n !== index))
                        }
                      >
                        {tr("Remove proposed line", "حذف البند المقترح")}
                      </ActionButton>
                    </div>
                  </div>
                ))}
                <ActionButton
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setScopePlan((rows) => [
                      ...rows,
                      { title: "", quantity: 1, contractValue: 0, unit: "unit" },
                    ])
                  }
                >
                  {tr("Add proposed scope", "إضافة بند نطاق مقترح")}
                </ActionButton>
              </div>
            )}

            {["PROGRESS_REPORT", "DEPENDENCY"].includes(kind) && (
              <label className="block text-xs font-semibold text-slate-700 min-w-0">
                {tr("Stage", "المرحلة")}
                <select
                  required
                  value={stageId}
                  onChange={(e) => setStageId(e.target.value)}
                  className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
                >
                  <option value="">{tr("Choose stage", "اختر المرحلة")}</option>
                  {stages.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {kind === "DEPENDENCY" && (
              <label className="block text-xs font-semibold text-slate-700 min-w-0">
                {tr("Predecessor stage", "المرحلة السابقة")}
                <select
                  required
                  value={predecessorId}
                  onChange={(e) => setPredecessorId(e.target.value)}
                  className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
                >
                  <option value="">{tr("Choose predecessor", "اختر المرحلة السابقة")}</option>
                  {stages
                    .filter((s: any) => s.id !== stageId)
                    .map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                </select>
              </label>
            )}

            {kind === "PROGRESS_REPORT" && (
              <label className="block text-xs font-semibold text-slate-700 min-w-0">
                {tr("Reported completion (%)", "نسبة الإنجاز المبلغ عنها")}
                <input
                  required
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={progress}
                  onChange={(e) => setProgress(e.target.value)}
                  className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white font-mono w-full"
                />
              </label>
            )}

            {kind === "FINANCIAL_CLOSE" && (
              <div className="md:col-span-2 space-y-3 min-w-0">
                <label className="block text-xs font-semibold text-slate-700 min-w-0">
                  {tr("Closeout policy", "سياسة الإقفال")}
                  <select
                    data-testid="project-closeout-policy"
                    value={closeoutPolicy}
                    onChange={(e) => setCloseoutPolicy(e.target.value)}
                    className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
                  >
                    <option value="KEEP_OPEN">
                      {tr(
                        "Keep financially open until balances are settled",
                        "إبقاء الإقفال المالي مفتوحاً حتى تسوية الأرصدة"
                      )}
                    </option>
                    {canFinance && (
                      <option value="TRANSFER_TO_SETTLEMENT">
                        {tr(
                          "Finance-approved transfer to settlement register",
                          "ترحيل معتمد من المالية إلى سجل التسويات"
                        )}
                      </option>
                    )}
                  </select>
                </label>

                {closeoutPolicy === "TRANSFER_TO_SETTLEMENT" && (
                  <>
                    <p className="text-xs sm:text-sm text-slate-600">
                      {tr(
                        "Only receivables, retention and advances may transfer. Source balances remain intact. Supplier, payroll and unissued billing blockers must be resolved.",
                        "يشمل الترحيل المستحقات والضمان والدفعات المقدمة فقط مع الحفاظ على الأرصدة الأصلية. يجب معالجة الموردين والرواتب والفوترة غير المصدرة."
                      )}
                    </p>
                    <label className="block text-xs font-semibold text-slate-700 min-w-0">
                      {tr("Responsible Finance owner", "مسؤول المتابعة المالية")}
                      <select
                        required
                        value={ownerId}
                        onChange={(e) => setOwnerId(e.target.value)}
                        className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
                      >
                        <option value="">{tr("Choose owner", "اختر المسؤول")}</option>
                        {owners.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </div>
            )}

            <label className="block text-xs font-semibold text-slate-700 min-w-0">
              {tr("Due / effective date", "تاريخ الاستحقاق / النفاذ")}
              <input
                required={kind === "FINANCIAL_CLOSE" && closeoutPolicy === "TRANSFER_TO_SETTLEMENT"}
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700 min-w-0">
              {kind === "STAKEHOLDER"
                ? tr("Role / Influence level", "الدور / مستوى التأثير")
                : tr("Evidence reference", "مرجع الإثبات")}
              <input
                required={["HANDOVER", "FINANCIAL_CLOSE"].includes(kind)}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
              />
            </label>

            <div className="md:col-span-2 flex justify-start">
              <ActionButton type="submit" variant="primary" disabled={busy}>
                {tr("Save for the responsible review", "الحفظ للمراجعة المسؤولة")}
              </ActionButton>
            </div>
          </fieldset>
        </form>
      )}

      {/* Control Registers List */}
      <div className="space-y-3 min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block text-xs font-semibold text-slate-700 min-w-0">
            {tr("Register", "السجل")}
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
              className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white max-w-full"
            >
              <option value="">{tr("All records", "جميع السجلات")}</option>
              {Object.entries(names).map(([k, n]) => (
                <option key={k} value={k}>
                  {n[language === "ar" ? 1 : 0]}
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-slate-500 font-medium">
            {total} {tr("total record(s)", "إجمالي السجلات")}
          </span>
        </div>

        {!records.length && (
          <p className="bg-white border border-brand-border rounded-xl p-5 text-xs sm:text-sm text-slate-500 shadow-xs">
            {tr("No records in this register yet.", "لا توجد سجلات بعد.")}
          </p>
        )}

        {records.map((r) => (
          <article
            data-control-id={r.id}
            key={r.id}
            className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-3 break-words"
          >
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {kindIcon(r.kind)}
                <h3 className="text-sm font-semibold text-slate-900">{r.title}</h3>
              </div>
              <StatusBadge status={r.status} />
            </div>

            <p className="text-xs text-slate-500">
              {names[r.kind]?.[language === "ar" ? 1 : 0]} ·{" "}
              {new Date(r.createdAt).toLocaleDateString(language === "ar" ? "ar-SA" : "en-GB")}
            </p>

            <p className="text-xs sm:text-sm text-slate-700">
              {tr("Responsible owner", "المسؤول")}: {r.ownerName}
              {r.reviewerName ? ` · ${tr("Reviewer", "المراجع")}: ${r.reviewerName}` : ""}
            </p>

            <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap">{r.description}</p>

            {(r.estimatedCost ?? r.amount) !== null && (r.estimatedCost ?? r.amount) !== undefined && (
              <p className="text-xs sm:text-sm font-mono font-semibold text-slate-900">
                {Number.isFinite(Number(r.estimatedCost ?? r.amount))
                  ? formatSar(r.estimatedCost ?? r.amount, language)
                  : tr("Restricted", "محظور")}
              </p>
            )}

            {r.reference && (
              <p className="text-xs text-slate-600">
                {tr("Reference", "المرجع")}: {r.reference}
              </p>
            )}

            {r.kind === "FINANCIAL_CLOSE" &&
              (() => {
                const data = recordPayload(r);
                if (!data) return null;
                const f = data.financialSummary;
                return f ? (
                  <div className="border border-brand-border rounded-lg p-3 bg-slate-50/70 text-xs sm:text-sm">
                    <strong className="font-semibold text-slate-900">
                      {tr("Captured financial reconciliation", "التسوية المالية المحفوظة")}
                    </strong>
                    <p className="text-slate-700 mt-1">
                      {tr("Budget", "الميزانية")}: {money(f.estimatedCost)} ·{" "}
                      {tr("Actual cost", "التكلفة الفعلية")}: {money(f.actualCost)} ·{" "}
                      {tr("Project value", "قيمة المشروع")}: {money(f.contractValue)}
                    </p>
                  </div>
                ) : null;
              })()}

            {["FINANCIAL_CLOSE", "SETTLEMENT"].includes(r.kind) &&
              (() => {
                const d = recordPayload(r);
                if (!d) return null;
                const snapshot = d.settlement || d.snapshot;
                return snapshot ? (
                  <div className="border border-brand-border rounded-lg p-3 bg-slate-50/70 text-xs sm:text-sm">
                    <strong className="font-semibold text-slate-900">
                      {d.closeoutPolicy === "TRANSFER_TO_SETTLEMENT" || r.kind === "SETTLEMENT"
                        ? tr("Transfer to settlement register", "ترحيل إلى سجل التسويات")
                        : tr("Settle before financial close", "التسوية قبل الإقفال المالي")}
                    </strong>
                    <p className="text-slate-700 mt-1">
                      {tr("Due date", "تاريخ الاستحقاق")}: {r.targetDate || "—"}
                    </p>
                    <p className="text-slate-700">
                      {tr("Retained balance", "رصيد الضمان")}: {money(snapshot.retainedBalance)} ·{" "}
                      {tr("Advance balance", "رصيد الدفعات المقدمة")}: {money(snapshot.advanceBalance)}
                    </p>
                    {snapshot.invoices?.map((i: any) => (
                      <p key={i.id} className="text-slate-700">
                        {i.code} · {tr("Remaining", "المتبقي")}:{" "}
                        {money(i.remainingAmount ?? i.grossAmount ?? i.amount)} · {i.status}
                      </p>
                    ))}
                  </div>
                ) : null;
              })()}

            {r.kind === "BASELINE" &&
              (() => {
                const snapshot = recordPayload(r);
                if (!snapshot?.project) return null;
                const scopes = snapshot.scopePlan ?? snapshot.scopes ?? [];
                return (
                  <details className="border border-brand-border rounded-lg p-3 bg-slate-50/60">
                    <summary className="cursor-pointer text-xs sm:text-sm font-semibold text-slate-900">
                      {tr(
                        "Review captured scope, schedule and allocations",
                        "مراجعة النطاق والجدول والتخصيصات المحفوظة"
                      )}
                    </summary>
                    <div className="space-y-3 mt-3 text-xs sm:text-sm text-slate-700">
                      <p>
                        {tr("Planned dates", "التواريخ المخططة")}: {snapshot.project.startDate || "—"}{" "}
                        → {snapshot.project.targetEndDate || "—"}
                      </p>
                      {scopes.map((s: any, i: number) => (
                        <p key={s.id || i}>
                          {s.title} · {s.quantity} {s.unit} · {tr("Value", "القيمة")}:{" "}
                          {s.contractValue}
                        </p>
                      ))}
                      {(snapshot.milestones || []).map((m: any) => (
                        <div key={m.id} className="border border-brand-border rounded-lg p-3 bg-white">
                          <strong className="font-semibold text-slate-900">
                            {m.name} · {m.weight}%
                          </strong>
                          {(m.stages || []).map((stage: any) => {
                            const a =
                              (snapshot.allocations || []).find(
                                (item: any) => item.stageId === stage.id
                              ) || stage;
                            return (
                              <div key={stage.id} className="mt-2 text-xs">
                                <p className="font-medium text-slate-800">
                                  {stage.name} · {stage.weight}% · {stage.plannedStartDate || "—"} →{" "}
                                  {stage.plannedEndDate || "—"}
                                </p>
                                <p className="text-slate-600">
                                  {budgetFields
                                    .map(
                                      (f, i) =>
                                        `${budgetNames[i][language === "ar" ? 1 : 0]}: ${
                                          a[f] ?? stage[f] ?? 0
                                        }`
                                    )
                                    .join(" · ")}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </details>
                );
              })()}

            {r.canReview && (
              <>
                <ActionButton
                  variant="outline"
                  onClick={() => setSelected(selected === r.id ? "" : r.id)}
                >
                  {tr("Review / resolve", "مراجعة / معالجة")}
                </ActionButton>
                {selected === r.id && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100">
                    <label className="block text-xs font-semibold text-slate-700">
                      {tr("Review note", "ملاحظة المراجعة")}
                      <textarea
                        required
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs sm:text-sm bg-white w-full"
                      />
                    </label>
                    {approvalKinds.includes(r.kind) ? (
                      <div className="flex flex-wrap gap-2">
                        <ActionButton
                          disabled={busy || !note.trim()}
                          onClick={() => review(r, "APPROVED")}
                        >
                          {tr("Approve", "اعتماد")}
                        </ActionButton>
                        <ActionButton
                          disabled={busy || !note.trim()}
                          variant="outline"
                          onClick={() => review(r, "REJECTED")}
                        >
                          {tr("Reject", "رفض")}
                        </ActionButton>
                      </div>
                    ) : (
                      <ActionButton
                        disabled={busy || !note.trim()}
                        onClick={() => review(r, "RESOLVED")}
                      >
                        {tr("Resolve with evidence", "معالجة موثقة")}
                      </ActionButton>
                    )}
                  </div>
                )}
              </>
            )}
          </article>
        ))}

        <nav
          aria-label={tr("Control record pages", "صفحات سجلات الرقابة")}
          className="flex flex-wrap gap-3 items-center"
        >
          <ActionButton
            disabled={page === 1 || busy}
            onClick={() => setPage((p) => p - 1)}
          >
            {tr("Previous", "السابق")}
          </ActionButton>
          <span className="text-xs font-medium text-slate-600">
            {page} / {Math.max(1, Math.ceil(total / 25))}
          </span>
          <ActionButton
            disabled={page * 25 >= total || busy}
            onClick={() => setPage((p) => p + 1)}
          >
            {tr("Next", "التالي")}
          </ActionButton>
        </nav>
      </div>
    </section>
  );
}
