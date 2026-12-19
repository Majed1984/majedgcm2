import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import React, { useState, useEffect } from "react";
import axios from "axios";
import {
  ClipboardList,
  HelpCircle,
  AlertTriangle,
  Award,
  Plus,
  CheckCircle2,
  AlertCircle,
  Printer,
} from "lucide-react";
import { ActionButton, StatusBadge } from "../../SharedComponents";
import { hasPermission } from "../../../lib/erp-engines";
import { apiFetch } from "../../../lib/api";

const getRole = () => sessionRoleValue() || "Viewer";

export default function FieldOpsTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const role = getRole();
  const canEdit = hasPermission(role, "projects", "edit");
  const canApprove = hasPermission(role, "projects", "approve");

  const [data, setData] = useState<any>({
    dailyReports: [],
    rfis: [],
    snags: [],
    dlpRecord: null,
    summary: { dailyReportCount: 0, openRfis: 0, openSnags: 0, openBlockingSnags: 0, pacEligible: true, facEligible: false },
  });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [dsrForm, setDsrForm] = useState({
    reportDate: new Date().toISOString().slice(0, 10),
    weather: "Clear / Sunny",
    manpowerCount: "0",
    equipmentCount: "0",
    workSummary: "",
    safetyNotes: "",
  });
  const [rfiForm, setRfiForm] = useState({ subject: "", question: "", discipline: "Civil", priority: "NORMAL" });
  const [snagForm, setSnagForm] = useState({ title: "", location: "", discipline: "Civil", severity: "MAJOR" });
  const [dlpMonths, setDlpMonths] = useState("12");
  const [answeringRfiId, setAnsweringRfiId] = useState<string | null>(null);
  const [rfiReplyText, setRfiReplyText] = useState("");

  const loadFieldOps = async () => {
    if (!project?.id) return;
    try {
      const res = await axios.get(`/api/projects/${project.id}/field-ops`);
      setData(res.data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadFieldOps();
  }, [project?.id]);

  const handleCreateDsr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/daily-reports`, dsrForm);
      setDsrForm({ ...dsrForm, workSummary: "", safetyNotes: "" });
      setSuccess("Daily Site Report logged.");
      await loadFieldOps();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to log Daily Site Report.");
    }
  };

  const handleCreateRfi = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/rfis`, rfiForm);
      setRfiForm({ subject: "", question: "", discipline: "Civil", priority: "NORMAL" });
      setSuccess("Engineering RFI raised.");
      await loadFieldOps();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to create RFI.");
    }
  };

  const handleAnswerRfi = async (rfiId: string, close=false) => {
    const response = rfiReplyText.trim();
    if (!response && !close) return;
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/rfis/${rfiId}/answer`, { response:close?undefined:response, status:close?"CLOSED":"ANSWERED" });
      setAnsweringRfiId(null);
      setRfiReplyText("");
      setSuccess(close?"RFI closed.":"Engineering RFI response recorded.");
      await loadFieldOps();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to answer RFI.");
    }
  };

  const handleCreateSnag = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/snags`, snagForm);
      setSnagForm({ title: "", location: "", discipline: "Civil", severity: "MAJOR" });
      setSuccess("QA/QC Snag recorded.");
      await loadFieldOps();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to log snag item.");
    }
  };

  const handleCloseSnag = async (snagId: string, status: "RECTIFIED" | "VERIFIED_CLOSED") => {
    setError(null);
    try {
      await axios.put(`/api/projects/${project.id}/snags/${snagId}`, { status });
      await loadFieldOps();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to update snag status.");
    }
  };

  const handleIssuePac = async () => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/dlp/pac`, { dlpMonths: parseInt(dlpMonths, 10) || 12, pacRetentionPct: 50 });
      setSuccess("Provisional Acceptance Certificate (PAC) issued and DLP started.");
      await loadFieldOps();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to issue PAC.");
    }
  };

  const [earlyAcceptanceReason,setEarlyAcceptanceReason] = useState("");
  const facDate = new Date(Date.now()+10800000).toISOString().slice(0,10);
  const earlyAcceptance = data.dlpRecord?.dlpEndDate && facDate < data.dlpRecord.dlpEndDate;
  const handleIssueFac = async () => {
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/projects/${project.id}/dlp/fac`, {facDate,earlyAcceptanceReason:earlyAcceptanceReason.trim()});
      setSuccess("Final Acceptance Certificate (FAC) issued.");
      await loadFieldOps();
      onUpdate();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to issue FAC.");
    }
  };

  const handlePrintHandover = async (type: "PAC" | "FAC") => {
    setError(null);
    const resourcePath = `/api/projects/${project.id}/dlp/print-pdf`;
    try {
      const tokenRes = await apiFetch("/api/auth/download-token", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ resourcePath }),
      });
      if (!tokenRes.ok) throw new Error("Failed to authorize Handover Certificate PDF.");
      const { downloadToken } = await tokenRes.json();
      window.open(`${resourcePath}?type=${type}&downloadToken=${encodeURIComponent(downloadToken)}`, "_blank");
    } catch (err: any) {
      setError(err.message || "Failed to open Handover Certificate PDF.");
    }
  };

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
          <AlertCircle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg text-xs flex items-center gap-2">
          <CheckCircle2 size={14} className="shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* DLP & PAC/FAC Handover Certificate Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
              <Award size={16} className="text-emerald-600" />
              <span>Defects Liability Period (DLP) &amp; PAC / FAC Handover Certificates</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              PAC requires 0 open Critical/Major snags; FAC requires PAC + 0 open snags of any severity
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data.dlpRecord && (
              <ActionButton type="button" variant="outline" icon={Printer} onClick={() => handlePrintHandover("PAC")}>
                Print PAC PDF
              </ActionButton>
            )}
            {data.dlpRecord?.status === "FAC_ISSUED" && (
              <ActionButton type="button" variant="outline" icon={Printer} onClick={() => handlePrintHandover("FAC")}>
                Print FAC PDF
              </ActionButton>
            )}
            {canApprove && !data.dlpRecord && (
              <>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={dlpMonths}
                  onChange={(e) => setDlpMonths(e.target.value)}
                  className="w-20 px-2 py-1.5 border border-slate-300 rounded-lg text-xs font-mono"
                  title="DLP Months"
                />
                <ActionButton type="button" variant="primary" onClick={handleIssuePac}>
                  Issue PAC Certificate
                </ActionButton>
              </>
            )}
            {canApprove && data.dlpRecord?.status === "IN_DLP" && (
              <>
              {earlyAcceptance && <label className="grid gap-1 text-xs">Reason for early acceptance (10+ characters)
                <input className="rounded border p-2" value={earlyAcceptanceReason} onChange={e=>setEarlyAcceptanceReason(e.target.value)}/>
              </label>}
              <ActionButton type="button" disabled={!!earlyAcceptance && earlyAcceptanceReason.trim().length<10} variant="primary" onClick={handleIssueFac}>
                Issue FAC Certificate
              </ActionButton></>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Handover Status</span>
            <span className="font-semibold text-slate-800">{data.dlpRecord?.status || "PRE_PAC"}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">PAC / DLP End</span>
            <span className="font-mono font-bold text-slate-800">{data.dlpRecord?.pacDate || "—"} → {data.dlpRecord?.dlpEndDate || "—"}</span>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Blocking Snags (PAC Gate)</span>
            <span className={`font-mono font-semibold ${data.summary.openBlockingSnags > 0 ? "text-rose-600" : "text-emerald-700"}`}>
              {data.summary.openBlockingSnags}
            </span>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
            <span className="text-[11px] font-bold uppercase text-slate-400 block">Open RFIs / Total Snags</span>
            <span className="font-mono font-bold text-slate-800">{data.summary.openRfis} RFIs · {data.summary.openSnags} Snags</span>
          </div>
        </div>
      </div>

      {/* 3-Column Field Ops Grid: Daily Site Reports, RFIs, QA Snag List */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Daily Site Reports */}
        <div className="bg-white rounded-xl border border-brand-border shadow-xs p-4 space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <ClipboardList size={14} className="text-brand-purple" /> Daily Site Reports ({data.dailyReports.length})
          </h4>
          {canEdit && (
            <form onSubmit={handleCreateDsr} className="space-y-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={dsrForm.reportDate} onChange={(e) => setDsrForm({ ...dsrForm, reportDate: e.target.value })} className="px-2 py-1.5 bg-white border rounded text-xs" />
                <input type="text" value={dsrForm.weather} onChange={(e) => setDsrForm({ ...dsrForm, weather: e.target.value })} placeholder="Weather" className="px-2 py-1.5 bg-white border rounded text-xs" />
                <input type="number" value={dsrForm.manpowerCount} onChange={(e) => setDsrForm({ ...dsrForm, manpowerCount: e.target.value })} placeholder="Manpower" className="px-2 py-1.5 bg-white border rounded text-xs" />
                <input type="number" value={dsrForm.equipmentCount} onChange={(e) => setDsrForm({ ...dsrForm, equipmentCount: e.target.value })} placeholder="Equipment" className="px-2 py-1.5 bg-white border rounded text-xs" />
              </div>
              <textarea required rows={2} value={dsrForm.workSummary} onChange={(e) => setDsrForm({ ...dsrForm, workSummary: e.target.value })} placeholder="Daily progress, concrete poured, trades active..." className="w-full px-2 py-1.5 bg-white border rounded text-xs" />
              <ActionButton type="submit" icon={Plus} variant="primary">Log Daily Report</ActionButton>
            </form>
          )}
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {data.dailyReports.map((d: any) => (
              <div key={d.id} className="p-2.5 border border-slate-100 rounded-lg text-xs">
                <div className="flex justify-between font-bold text-slate-800">
                  <span className="font-mono text-brand-purple">{d.reportDate}</span>
                  <span className="text-[11px] text-slate-500">{d.manpowerCount} crew · {d.equipmentCount} plant</span>
                </div>
                <p className="text-slate-600 mt-1">{d.workSummary}</p>
              </div>
            ))}
          </div>
        </div>

        {/* RFIs */}
        <div className="bg-white rounded-xl border border-brand-border shadow-xs p-4 space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <HelpCircle size={14} className="text-indigo-600" /> Engineering RFIs ({data.rfis.length})
          </h4>
          {canEdit && (
            <form onSubmit={handleCreateRfi} className="space-y-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
              <input required type="text" value={rfiForm.subject} onChange={(e) => setRfiForm({ ...rfiForm, subject: e.target.value })} placeholder="RFI Subject *" className="w-full px-2 py-1.5 bg-white border rounded text-xs" />
              <textarea required rows={2} value={rfiForm.question} onChange={(e) => setRfiForm({ ...rfiForm, question: e.target.value })} placeholder="Technical query for consultant..." className="w-full px-2 py-1.5 bg-white border rounded text-xs" />
              <ActionButton type="submit" icon={Plus} variant="secondary">Raise RFI</ActionButton>
            </form>
          )}
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {data.rfis.map((r: any) => (
              <div key={r.id} className="p-2.5 border border-slate-100 rounded-lg text-xs space-y-1">
                <div className="flex justify-between items-center">
                  <span className="font-mono font-bold text-brand-purple">{r.code}</span>
                  <StatusBadge status={r.status} variant={r.status === "OPEN" ? "warning" : "success"} />
                </div>
                <div className="font-bold text-slate-800">{r.subject}</div>
                <p className="text-slate-600">{r.question}</p>
                {r.response && <p className="text-emerald-700 bg-emerald-50 p-1.5 rounded">Ans: {r.response}</p>}
                {r.status === "ANSWERED" && (canEdit || canApprove) && <button type="button" className="font-semibold text-indigo-700" onClick={()=>handleAnswerRfi(r.id,true)}>Close RFI</button>}
                {r.status === "OPEN" && (canEdit || canApprove) && (
                  answeringRfiId === r.id ? (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <textarea
                        rows={2}
                        value={rfiReplyText}
                        onChange={(e) => setRfiReplyText(e.target.value)}
                        placeholder="Enter consultant/engineering response..."
                        className="w-full px-2 py-1.5 bg-white border border-brand-border rounded text-xs"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={!rfiReplyText.trim()}
                          onClick={() => handleAnswerRfi(r.id)}
                          className="px-2.5 py-1 rounded bg-brand-purple text-white text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          Save Response
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAnsweringRfiId(null);
                            setRfiReplyText("");
                          }}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAnsweringRfiId(r.id);
                        setRfiReplyText("");
                      }}
                      className="text-[11px] font-bold text-brand-purple hover:underline cursor-pointer"
                    >
                      Record Response
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        </div>

        {/* QA/QC Snag List */}
        <div className="bg-white rounded-xl border border-brand-border shadow-xs p-4 space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <AlertTriangle size={14} className="text-amber-600" /> QA/QC Snag &amp; Punch List ({data.snags.length})
          </h4>
          {canEdit && (
            <form onSubmit={handleCreateSnag} className="space-y-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
              <input required type="text" value={snagForm.title} onChange={(e) => setSnagForm({ ...snagForm, title: e.target.value })} placeholder="Snag / Defect Title *" className="w-full px-2 py-1.5 bg-white border rounded text-xs" />
              <div className="grid grid-cols-2 gap-2">
                <input type="text" value={snagForm.location} onChange={(e) => setSnagForm({ ...snagForm, location: e.target.value })} placeholder="Location / Zone" className="px-2 py-1.5 bg-white border rounded text-xs" />
                <select value={snagForm.severity} onChange={(e) => setSnagForm({ ...snagForm, severity: e.target.value })} className="px-2 py-1.5 bg-white border rounded text-xs">
                  <option value="MINOR">MINOR</option>
                  <option value="MAJOR">MAJOR (Blocks PAC)</option>
                  <option value="CRITICAL">CRITICAL (Blocks PAC)</option>
                </select>
              </div>
              <ActionButton type="submit" icon={Plus} variant="outline">Log Snag Item</ActionButton>
            </form>
          )}
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {data.snags.map((s: any) => (
              <div key={s.id} className="p-2.5 border border-slate-100 rounded-lg text-xs space-y-1">
                <div className="flex justify-between items-center">
                  <span className="font-mono font-bold text-slate-800">{s.code} · {s.severity}</span>
                  <StatusBadge status={s.status} variant={s.status === "VERIFIED_CLOSED" ? "success" : s.severity === "CRITICAL" ? "error" : "warning"} />
                </div>
                <div className="font-bold text-slate-800">{s.title}</div>
                {s.location && <div className="text-[11px] text-slate-500">Zone: {s.location}</div>}
                {s.status !== "VERIFIED_CLOSED" && (canEdit || canApprove) && (
                  <button type="button" onClick={() => handleCloseSnag(s.id,s.status==="RECTIFIED"?"VERIFIED_CLOSED":"RECTIFIED")} className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer">
                    {s.status==="RECTIFIED"?"Verify and close":"Mark rectified"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
