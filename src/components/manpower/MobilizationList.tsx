import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  Plus, 
  Search, 
  ShieldCheck, 
  MapPin, 
  Edit2, 
  CheckCircle2, 
  Clock, 
  Truck, 
  Users, 
  FileCheck,
  X
} from "lucide-react";
import { formatSafe } from "../../lib/dateUtils";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  ActionButton 
} from "../SharedComponents";

interface MobilizationRecord {
  id: string;
  code: string;
  worker?: {
    code?: string;
    first_name?: string;
    last_name?: string;
    worker_code?: string;
    trade?: string;
  };
  deployment_group?: {
    code?: string;
    name?: string;
    site_location?: string;
  };
  transport_status?: string;
  accommodation_status?: string;
  site_access_status?: string;
  gate_pass_status?: string;
  safety_induction_status?: string;
  medical_clearance_status?: string;
  ppe_issue_status?: string;
  planned_mobilization_date?: string;
  actual_mobilization_date?: string | null;
  status: string;
  notes?: string | null;
}

export default function MobilizationList() {
  const navigate = useNavigate();
  const [records, setRecords] = useState<MobilizationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 15;

  const [selectedRecord, setSelectedRecord] = useState<MobilizationRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Form states for status updates
  const [formTransport, setFormTransport] = useState("PENDING");
  const [formAccommodation, setFormAccommodation] = useState("PENDING");
  const [formSiteAccess, setFormSiteAccess] = useState("PENDING");
  const [formGatePass, setFormGatePass] = useState("PENDING");
  const [formSafety, setFormSafety] = useState("PENDING");
  const [formMedical, setFormMedical] = useState("PENDING");
  const [formPpe, setFormPpe] = useState("PENDING");
  const [formStatus, setFormStatus] = useState("PENDING");
  const [formNotes, setFormNotes] = useState("");

  const activeRole = sessionRoleValue();

  const fetchRecords = async () => {
    setLoading(true);
    try {
      const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
      const res = await apiFetch(
        `/api/manpower/mobilizations?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchQuery)}${statusParam}`,
        { headers: { "x-user-role": activeRole } }
      );
      const data = await res.json();
      if (data && data.items) {
        setRecords(data.items);
        setTotalItems(data.total || 0);
      } else {
        setRecords(Array.isArray(data) ? data : []);
        setTotalItems(Array.isArray(data) ? data.length : 0);
      }
    } catch (err) {
      console.error("Failed to fetch mobilization records", err);
      setRecords([]);
      setTotalItems(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecords();
    }, 250);
    return () => clearTimeout(timer);
  }, [currentPage, searchQuery, statusFilter, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const handleOpenEdit = (rec: MobilizationRecord) => {
    setSelectedRecord(rec);
    setFormTransport(rec.transport_status || "PENDING");
    setFormAccommodation(rec.accommodation_status || "PENDING");
    setFormSiteAccess(rec.site_access_status || "PENDING");
    setFormGatePass(rec.gate_pass_status || "PENDING");
    setFormSafety(rec.safety_induction_status || "PENDING");
    setFormMedical(rec.medical_clearance_status || "PENDING");
    setFormPpe(rec.ppe_issue_status || "PENDING");
    setFormStatus(rec.status || "PENDING");
    setFormNotes(rec.notes || "");
    setFormError(null);
    setFormSuccess(null);
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord) return;
    setFormError(null);
    setFormSuccess(null);
    setSaving(true);
    try {
      const res = await apiFetch(`/api/manpower/mobilizations/${selectedRecord.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          transport_status: formTransport,
          accommodation_status: formAccommodation,
          site_access_status: formSiteAccess,
          gate_pass_status: formGatePass,
          safety_induction_status: formSafety,
          medical_clearance_status: formMedical,
          ppe_issue_status: formPpe,
          status: formStatus,
          notes: formNotes,
          completed_by: activeRole
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update mobilization record");
      }
      setFormSuccess("Mobilization gate clearances updated successfully.");
      setSelectedRecord(null);
      fetchRecords();
    } catch (err: any) {
      console.error("Failed to update status", err);
      setFormError(err.message || "An error occurred while updating status.");
    } finally {
      setSaving(false);
    }
  };

  // KPI Metrics
  const stats = useMemo(() => {
    const total = totalItems || records.length;
    const gatePassApproved = records.filter(r => r.gate_pass_status === "APPROVED" || r.status === "APPROVED").length;
    const pendingClearances = records.filter(r => r.status === "PENDING" || r.gate_pass_status === "PENDING").length;
    const dispatchedOnSite = records.filter(r => ['DISPATCHED', 'ACTIVE', 'COMPLETED'].includes(r.status)).length;
    return { total, gatePassApproved, pendingClearances, dispatchedOnSite };
  }, [records, totalItems]);

  const totalPages = Math.max(1, Math.ceil((totalItems || records.length) / pageSize));

  const renderCheckpointBadge = (label: string, st?: string) => {
    const norm = String(st || "PENDING").toUpperCase();
    const isApproved = [
      "APPROVED", "ISSUED", "CLEARED", "READY", "COMPLETED",
      "PASSED", "WAIVED", "ARRIVED", "ALLOCATED", "CHECKED_IN", "DEPLOYED"
    ].includes(norm);
    return (
      <span
        title={`${label}: ${st || 'PENDING'}`}
        className={`px-1.5 py-0.5 rounded text-[11px] font-semibold border ${
          isApproved
            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
            : "bg-slate-50 text-slate-500 border-slate-200"
        }`}
      >
        {label}
      </span>
    );
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Mobilization & Gate Clearances" }]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <Truck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Site Mobilization & Gate Clearances</h1>
              <p className="text-sm text-slate-500">
                Track personnel gate passes, safety inductions, Aramco/client security badges, and site mobilization transitions.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton
            label="View Deployment Crews"
            icon={Users}
            variant="secondary"
            onClick={() => navigate("/manpower/deployment-groups")}
          />
          <ActionButton
            label="+ Match & Mobilize"
            icon={Plus}
            variant="primary"
            onClick={() => navigate("/manpower/requirements")}
          />
        </div>
      </div>

      {/* KPI Summary Cards */}
      <SummaryCardGrid>
        <SummaryCard
          title="Gate Passes Approved"
          value={stats.gatePassApproved}
          icon={ShieldCheck}
          color="green"
        />
        <SummaryCard
          title="Pending Clearances"
          value={stats.pendingClearances}
          icon={Clock}
          color="amber"
        />
        <SummaryCard
          title="Active On-Site Dispatched"
          value={stats.dispatchedOnSite}
          icon={Truck}
          color="blue"
        />
        <SummaryCard
          title="Total Mobilization Files"
          value={stats.total}
          icon={FileCheck}
          color="purple"
        />
      </SummaryCardGrid>

      {/* Messages */}
      {formSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{formSuccess}</span>
          </div>
          <button onClick={() => setFormSuccess(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Zero-Modal Inline Clearance Update Card */}
      {selectedRecord && (
        <div className="bg-white p-6 rounded-xl border border-purple-200 shadow-md space-y-4 animate-fade-in">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-purple-700" />
              <div>
                <h3 className="text-sm font-bold text-slate-800">
                  Update Clearance Checkpoints: {selectedRecord.code}
                </h3>
                <p className="text-xs text-slate-500">
                  Worker: {selectedRecord.worker?.first_name} {selectedRecord.worker?.last_name} ({selectedRecord.worker?.trade}) • Crew: {selectedRecord.deployment_group?.name || "General Crew"}
                </p>
              </div>
            </div>
            <button
              onClick={() => setSelectedRecord(null)}
              className="text-xs font-semibold text-slate-400 hover:text-slate-600"
            >
              Close
            </button>
          </div>

          {formError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs">
              {formError}
            </div>
          )}

          <form onSubmit={handleUpdateStatus} className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Transport Transit</label>
                <select
                  value={formTransport}
                  onChange={(e) => setFormTransport(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="READY">READY</option>
                  <option value="IN_TRANSIT">IN TRANSIT</option>
                  <option value="ARRIVED">ARRIVED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Site Accommodation</label>
                <select
                  value={formAccommodation}
                  onChange={(e) => setFormAccommodation(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="ALLOCATED">ALLOCATED</option>
                  <option value="CHECKED_IN">CHECKED IN</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Security / Site Access</label>
                <select
                  value={formSiteAccess}
                  onChange={(e) => setFormSiteAccess(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="CLEARED">CLEARED</option>
                  <option value="BLOCKED">BLOCKED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Aramco / Client Gate Pass</label>
                <select
                  value={formGatePass}
                  onChange={(e) => setFormGatePass(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">HSE Safety Induction</label>
                <select
                  value={formSafety}
                  onChange={(e) => setFormSafety(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="WAIVED">WAIVED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Medical Clearance</label>
                <select
                  value={formMedical}
                  onChange={(e) => setFormMedical(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="PASSED">PASSED</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">PPE Issuance</label>
                <select
                  value={formPpe}
                  onChange={(e) => setFormPpe(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-slate-50 focus:bg-white"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="ISSUED">ISSUED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Overall File Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value)}
                  className="w-full text-xs p-2 rounded border border-slate-200 bg-purple-50 font-semibold text-purple-900"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="DISPATCHED">DISPATCHED</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Audited Clearance Notes & Gate Remarks
              </label>
              <input
                type="text"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="e.g. Aramco pass #92019 cleared; safety briefing conducted on site."
                className="w-full text-xs p-2 rounded border border-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-600"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="px-3 py-1.5 text-xs text-slate-600 bg-slate-100 rounded hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Gate Clearance"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "ALL", label: "All Clearances" },
              { id: "PENDING", label: "Pending Verification" },
              { id: "APPROVED", label: "Approved Gate Passes" },
              { id: "DISPATCHED", label: "Dispatched / On-Site" },
              { id: "COMPLETED", label: "Completed" }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  statusFilter === tab.id
                    ? 'bg-purple-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[280px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search code, worker, trade, site..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600 transition-all"
            />
          </div>
        </div>

        {/* Data Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-3 px-4">Pass / Clearance Code</th>
                <th className="py-3 px-4">Worker & Trade</th>
                <th className="py-3 px-4">Deployment Crew & Site</th>
                <th className="py-3 px-4">Planned Mobilization</th>
                <th className="py-3 px-4">Clearance Checkpoints</th>
                <th className="py-3 px-4">File Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-700 mb-2"></div>
                    <p className="text-xs">Loading mobilization records...</p>
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <EmptyState
                      title="No mobilization records found"
                      description="Personnel scheduled for site deployment will appear here for gate pass clearance and safety induction verification."
                    />
                  </td>
                </tr>
              ) : (
                records.map((rec) => {
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono font-medium text-purple-700">
                        <div className="flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
                          <span>{rec.code}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">
                          {rec.worker?.first_name} {rec.worker?.last_name}
                        </div>
                        <div className="text-[11px] text-purple-600 font-mono">
                          {rec.worker?.code || rec.worker?.worker_code || "WRK-ID"} • {rec.worker?.trade || "General Trade"}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-400" />
                          {rec.deployment_group?.name || rec.deployment_group?.code || "Direct Assignment"}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {rec.deployment_group?.site_location || "Central Worksite"}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 font-mono text-[11px]">
                        {rec.planned_mobilization_date ? formatSafe(rec.planned_mobilization_date, "dd MMM yyyy") : "ASAP"}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1 max-w-[260px]">
                          {renderCheckpointBadge("Transit", rec.transport_status)}
                          {renderCheckpointBadge("Lodging", rec.accommodation_status)}
                          {renderCheckpointBadge("Access", rec.site_access_status)}
                          {renderCheckpointBadge("Gate Pass", rec.gate_pass_status)}
                          {renderCheckpointBadge("HSE", rec.safety_induction_status)}
                          {renderCheckpointBadge("Med", rec.medical_clearance_status)}
                          {renderCheckpointBadge("PPE", rec.ppe_issue_status)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={rec.status || "PENDING"} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(rec)}
                          className="px-2.5 py-1 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 rounded border border-purple-200 transition-colors inline-flex items-center gap-1"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          Update
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Standard Pagination */}
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalItems || records.length}
          pageSize={pageSize}
          onPageChange={(p) => setCurrentPage(p)}
        />
      </div>
    </div>
  );
}
