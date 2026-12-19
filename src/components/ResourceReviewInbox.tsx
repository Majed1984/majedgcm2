import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import { useLanguage } from "../lib/i18n";
import { resolveResourceReviewRule } from "../lib/approvalRouting";
import { ActionButton, ApprovalAuthorityBanner, FormError, StatusBadge } from "./SharedComponents";

type Review = {
  id: string; projectId: string; code: string; title: string; destination: string; fulfilmentMode: string; status: string;
  project?: { code: string; title: string };
  details: {
    pendingChange?: { id: string; action: string; note: string; title?: string; startDate?: string; endDate?: string };
    siteIssues?: { key: string; decision: string; reference: string; note: string }[];
  };
};

export default function ResourceReviewInbox() {
  const currentRole = sessionRoleValue() || "Viewer";
  const { isRtl } = useLanguage();
  const t = (en: string, ar: string) => isRtl ? ar : en;
  const [rows, setRows] = useState<Review[]>([]);
  const [cursor, setCursor] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const submitting = useRef(false);
  const generation = useRef(0);

  async function load(next?: string) {
    const version = ++generation.current;
    setBusy(true);
    setError(null);
    setSaved("");
    try {
      const response = await axios.get<Review[]>("/api/projects/resource-reviews", { params: { cursor: next } });
      if (generation.current !== version) return;
      if (!Array.isArray(response.data)) throw Error();
      setRows(previous => Array.from(new Map([...(next ? previous : []), ...response.data].map(r => [r.id, r])).values()));
      setCursor(response.headers["x-next-cursor"] || "");
    } catch (e: any) {
      if (generation.current === version) setError(e.response?.data?.error || t("Unable to load resource reviews.", "تعذر تحميل الطلبات."));
    } finally {
      if (generation.current === version) setBusy(false);
    }
  }
  useEffect(() => { void load(); return () => { generation.current++; }; }, []);

  async function decide(row: Review, path: string, body: Record<string, string>) {
    if (busy || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    setSaved("");
    try {
      const { data } = await axios.post<Review>(`/api/projects/${row.projectId}/requisitions/${row.id}/${path}`, body);
      setRows(previous => previous.flatMap(r => r.id !== row.id ? [r] :
        data.details.pendingChange || data.details.siteIssues?.length ? [data] : []));
      setSaved(t("Review saved for ", "تم حفظ المراجعة للطلب ") + row.code);
    } catch (e: any) {
      setError(e.response?.data?.error || t("Review failed. Refresh to check the latest status.", "تعذر حفظ المراجعة. حدّث القائمة للتحقق من الحالة."));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const visible = rows.filter(r => [r.code, r.title, r.project?.code, r.project?.title, r.destination]
    .join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const field = "mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm focus:ring-2 focus:ring-blue-600";
  return <section dir={isRtl ? "rtl" : "ltr"} aria-busy={busy} className="mx-auto max-w-5xl space-y-5 text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{t("Resource request reviews", "مراجعة طلبات الموارد")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("Review proposed changes and resolve site issues for your projects or department.", "راجع التغييرات المقترحة وعالج مشكلات الموقع لمشاريعك أو إدارتك.")}</p>
      </div>
      <ActionButton variant="outline" disabled={busy} onClick={() => load()}>{t("Refresh reviews", "تحديث الطلبات")}</ActionButton>
    </header>
    <label className="block text-sm font-medium">{t("Search loaded requests by project, request or department", "ابحث ضمن الطلبات المحمّلة بالمشروع أو الطلب أو الإدارة")}
      <input type="search" className={field} value={search} onChange={e => setSearch(e.target.value)} />
    </label>
    <FormError message={error} />
    <p role="status" className="text-sm font-medium text-slate-600">{busy ? t("Updating…", "جارٍ التحديث…") : saved ||
      (rows.length ? t(`Showing ${visible.length} of ${rows.length} loaded requests`, `عرض ${visible.length} من ${rows.length} طلبات محمّلة`) :
        !error && (cursor ? t("Load more reviews to continue.", "حمّل المزيد للمتابعة.") : t("No pending resource reviews.", "لا توجد طلبات معلقة.")))}</p>
    {rows.map(r => {
      const change = r.details.pendingChange;
      const tasks = [
        ...(change ? [{ id: "change:" + change.id, change, issue: undefined }] : []),
        ...(r.details.siteIssues || []).map(issue => ({ id: "issue:" + issue.key, issue, change: undefined }))
      ];
      return <article key={r.id} hidden={!visible.includes(r)} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 [overflow-wrap:anywhere]">
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="text-sm text-slate-600">{r.project?.code} · {r.project?.title} · {r.destination}</p>
            <h2 className="mt-1 text-lg font-bold"><bdi>{r.code}</bdi> — {r.title}</h2></div>
          <StatusBadge status={r.status} />
        </header>
        <ApprovalAuthorityBanner compact workflowKey={resolveResourceReviewRule(r.destination, r.fulfilmentMode).key} currentRole={currentRole} />
        {!tasks.length && <p>{t("Request data needs administrative review.", "تتطلب بيانات الطلب مراجعة المسؤول.")}</p>}
        {tasks.map(({ id, change, issue }) => <ReviewForm key={id} busy={busy} field={field} t={t} issue={issue} change={change}
          submit={values => decide(r, issue ? "resolve-site-issue" : "change-review", values)} />)}
      </article>;
    })}
    {cursor && <ActionButton disabled={busy} onClick={() => load(cursor)}>{t("Load more reviews", "تحميل المزيد")}</ActionButton>}
  </section>;
}

function ReviewForm({ busy, field, t, issue, change, submit }: {
  busy: boolean; field: string; t: (en: string, ar: string) => string;
  issue?: NonNullable<Review["details"]["siteIssues"]>[number]; change?: Review["details"]["pendingChange"];
  submit: (values: Record<string, string>) => void;
}) {
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const disabled = busy || !note.trim() || Boolean(issue && !reference.trim());
  return <fieldset disabled={busy} className="mt-4 min-w-0 space-y-3 border-t pt-4 text-sm">
    {change && <div className="rounded-lg bg-blue-50 p-3">
      <p>{t("Requested change", "التغيير المطلوب")} · {change.action.replaceAll("_", " ")} — {change.note}</p>
      {change.title && <p>{change.title} · {change.startDate} – {change.endDate || t("Open", "مفتوح")}</p>}
    </div>}
    {issue && <>
      <p className="rounded-lg bg-amber-50 p-3">{t("Site issue", "مشكلة الموقع")} · {issue.decision} · {issue.reference} — {issue.note}</p>
      <label className="block">{t("Corrective-action / return reference", "مرجع التصحيح أو الإرجاع")}
        <input required maxLength={200} className={field} value={reference} onChange={e => setReference(e.target.value)} />
      </label>
    </>}
    <label className="block">{t("Review / corrective-action note", "ملاحظة المراجعة أو الإجراء التصحيحي")}
      <textarea required maxLength={2000} className={field} rows={2} value={note} onChange={e => setNote(e.target.value)} />
    </label>
    <div className="flex flex-wrap gap-3">
      {change && ["APPROVED", "REJECTED"].map(decision => <ActionButton key={decision} disabled={disabled}
        variant={decision === "APPROVED" ? "primary" : "danger"} onClick={() => submit({ changeId: change.id, decision, note: note.trim() })}>
        {decision === "APPROVED" ? t("Approve change", "اعتماد التغيير") : t("Reject change", "رفض التغيير")}
      </ActionButton>)}
      {issue && ["CORRECTED", "RETURNED"].map(resolution => <ActionButton key={resolution} disabled={disabled}
        variant={resolution === "CORRECTED" ? "primary" : "outline"} onClick={() => submit({ issueKey: issue.key, resolution, reference: reference.trim(), note: note.trim() })}>
        {resolution === "CORRECTED" ? t("Record correction", "تسجيل التصحيح") : t("Record verified return", "تسجيل إرجاع موثّق")}
      </ActionButton>)}
    </div>
  </fieldset>;
}
