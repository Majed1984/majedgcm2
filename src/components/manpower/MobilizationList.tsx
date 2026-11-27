import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { 
  Plus, Search, ShieldCheck, MapPin, ChevronRight, 
  RefreshCw, Info, Edit2, CheckCircle, Clock, 
  AlertTriangle, Truck, Home, Key, UserCheck, ShieldAlert, Check
} from "lucide-react";
import { format } from "date-fns";
import axios from "axios";
import { FormError, Pagination } from "../SharedComponents";

interface MobilizationRecord {
  id: string;
  code: string;
  worker: {
    first_name: string;
    last_name: string;
    worker_code: string;
    trade: string;
  };
  deployment_group: {
    code: string;
    name: string;
    site_location: string;
  };
  transport_status: string;
  accommodation_status: string;
  site_access_status: string;
  gate_pass_status: string;
  safety_induction_status: string;
  medical_clearance_status: string;
  ppe_issue_status: string;
  planned_mobilization_date: string;
  actual_mobilization_date: string | null;
  status: string;
  notes: string | null;
}

export default function MobilizationList() {
  const [records, setRecords] = useState<MobilizationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const pageSize = 25;

  const [selectedRecord, setSelectedRecord] = useState<MobilizationRecord | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  const fetchRecords = async () => {
    setLoading(true);
    try {
      const res = await axios.get(
        `/api/manpower/mobilizations?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchQuery)}&status=${encodeURIComponent(statusFilter)}`
      );
      if (res.data && res.data.items) {
        setRecords(res.data.items);
        setTotalItems(res.data.total || 0);
      } else {
        setRecords(Array.isArray(res.data) ? res.data : []);
      }
    } catch (err) {
      console.error("Failed to fetch mobilization records", err);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecords();
    }, 350);
    return () => clearTimeout(timer);
  }, [currentPage, searchQuery, statusFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const handleOpenEditModal = (rec: MobilizationRecord) => {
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
    setIsModalOpen(true);
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord) return;
    setFormError(null);

    setSaving(true);
    try {
      const res = await axios.put(`/api/manpower/mobilizations/${selectedRecord.id}`, {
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
      });

      if (res.data) {
        setIsModalOpen(false);
        fetchRecords();
      }
    } catch (err) {
      console.error(err);
      setFormError("Failed to update mobilization parameters.");
    } finally {
      setSaving(false);
    }
  };

  // KPI Calculations
  const totalMobilizing = totalItems || records.length;
  const completedMobilization = records.filter(r => r.status === "COMPLETED").length;
  const pendingMobilization = records.filter(r => r.status === "PENDING" || r.status === "IN_PROGRESS").length;

  const getStatusColor = (val: string) => {
    switch (val) {
      case "COMPLETED":
      case "APPROVED":
      case "READY":
      case "ISSUED":
      case "PASSED":
        return "bg-emerald-50 text-emerald-700 border-emerald-100";
      case "IN_PROGRESS":
      case "ONGOING":
        return "bg-amber-50 text-amber-700 border-amber-100";
      case "FAILED":
      case "REJECTED":
        return "bg-rose-50 text-rose-700 border-rose-100";
      default:
        return "bg-slate-50 text-slate-500 border-slate-100";
    }
  };

  const getOverallStatusBadge = (val: string) => {
    switch (val) {
      case "COMPLETED":
        return "bg-emerald-100 text-emerald-800 font-extrabold";
      case "IN_PROGRESS":
        return "bg-amber-100 text-amber-800 font-extrabold";
      default:
        return "bg-slate-100 text-slate-600 font-extrabold";
    }
  };

  return (
    <div className="space-y-6">
      <FormError message={formError} />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Worker Mobilization Dashboard</h2>
          <p className="text-xs text-slate-500">Track and coordinate site access readiness, visa/iqama status, transport plans, and medical approvals.</p>
        </div>
        <button
          onClick={fetchRecords}
          disabled={loading}
          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-700 disabled:opacity-50"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Reload Tracker
        </button>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div className="space-y-0.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Total Mobilizations</span>
            <div className="text-xl font-bold text-slate-900">{totalMobilizing}</div>
          </div>
          <div className="p-2.5 bg-indigo-50 rounded-lg text-indigo-600">
            <ShieldCheck size={18} />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div className="space-y-0.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">In Onboarding Pipeline</span>
            <div className="text-xl font-bold text-slate-900">{pendingMobilization}</div>
          </div>
          <div className="p-2.5 bg-amber-50 rounded-lg text-amber-600">
            <Clock size={18} />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div className="space-y-0.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Fully Deployed / Ready</span>
            <div className="text-xl font-bold text-emerald-600">{completedMobilization}</div>
          </div>
          <div className="p-2.5 bg-emerald-50 rounded-lg text-emerald-600">
            <CheckCircle size={18} />
          </div>
        </div>
      </div>

      {/* Filter and Table Card */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row gap-4 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input 
              type="text"
              placeholder="Search by worker name, code, deployment group..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 border border-slate-200 bg-white rounded-lg text-xs focus:outline-none focus:border-indigo-500 font-semibold text-slate-700"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pipeline Stage:</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="border border-slate-200 rounded-lg text-xs p-1.5 bg-white text-slate-700 font-semibold focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Active Onboarding</option>
              <option value="PENDING">Pending (On Hold)</option>
              <option value="IN_PROGRESS">In Progress (Mobilizing)</option>
              <option value="COMPLETED">Completed (Deployed)</option>
            </select>
          </div>
        </div>

        {/* Live List */}
        {loading ? (
          <div className="p-12 flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
          </div>
        ) : records.length === 0 ? (
          <div className="p-12 text-center text-slate-400 font-semibold text-xs">
            No active mobilization pipeline matches. Try assigning new workers.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  <th className="px-5 py-4">Mobilization Code</th>
                  <th className="px-5 py-4">Operative details</th>
                  <th className="px-5 py-4">Deployment Team</th>
                  <th className="px-5 py-4">Gate & Induction</th>
                  <th className="px-5 py-4">Medical & PPE</th>
                  <th className="px-5 py-4">Logistic Readiness</th>
                  <th className="px-5 py-4">Pipeline Status</th>
                  <th className="px-5 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-150">
                {records.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-5 py-4 font-mono font-extrabold text-indigo-600">{rec.code}</td>
                    <td className="px-5 py-4">
                      <div className="font-bold text-slate-800">{rec.worker?.first_name} {rec.worker?.last_name}</div>
                      <div className="text-[10px] font-semibold text-slate-500 font-mono mt-0.5">
                        {rec.worker?.worker_code} • <span className="text-slate-700">{rec.worker?.trade}</span>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="font-bold text-slate-700">{rec.deployment_group?.name}</div>
                      <div className="text-[10px] font-medium text-slate-400 mt-0.5 flex items-center gap-0.5">
                        <MapPin size={10} /> {rec.deployment_group?.site_location}
                      </div>
                    </td>
                    <td className="px-5 py-4 space-y-1">
                      <div className="flex items-center justify-between gap-1.5 border border-slate-100 rounded px-1.5 py-0.5">
                        <span className="text-[9px] font-semibold text-slate-500">Gate Pass:</span>
                        <span className={`px-1 py-0.5 rounded text-[8px] font-bold border uppercase ${getStatusColor(rec.gate_pass_status || "PENDING")}`}>
                          {rec.gate_pass_status || "PENDING"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1.5 border border-slate-100 rounded px-1.5 py-0.5">
                        <span className="text-[9px] font-semibold text-slate-500">Safety Ind.:</span>
                        <span className={`px-1 py-0.5 rounded text-[8px] font-bold border uppercase ${getStatusColor(rec.safety_induction_status || "PENDING")}`}>
                          {rec.safety_induction_status || "PENDING"}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-4 space-y-1">
                      <div className="flex items-center justify-between gap-1.5 border border-slate-100 rounded px-1.5 py-0.5">
                        <span className="text-[9px] font-semibold text-slate-500">Medical:</span>
                        <span className={`px-1 py-0.5 rounded text-[8px] font-bold border uppercase ${getStatusColor(rec.medical_clearance_status || "PENDING")}`}>
                          {rec.medical_clearance_status || "PENDING"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1.5 border border-slate-100 rounded px-1.5 py-0.5">
                        <span className="text-[9px] font-semibold text-slate-500">PPE Issue:</span>
                        <span className={`px-1 py-0.5 rounded text-[8px] font-bold border uppercase ${getStatusColor(rec.ppe_issue_status || "PENDING")}`}>
                          {rec.ppe_issue_status || "PENDING"}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-4 space-y-1">
                      <div className="flex items-center justify-between gap-1.5 border border-slate-100 rounded px-1.5 py-0.5">
                        <span className="text-[9px] font-semibold text-slate-500">Transport:</span>
                        <span className={`px-1 py-0.5 rounded text-[8px] font-bold border uppercase ${getStatusColor(rec.transport_status || "PENDING")}`}>
                          {rec.transport_status || "PENDING"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1.5 border border-slate-100 rounded px-1.5 py-0.5">
                        <span className="text-[9px] font-semibold text-slate-500">Accomodation:</span>
                        <span className={`px-1 py-0.5 rounded text-[8px] font-bold border uppercase ${getStatusColor(rec.accommodation_status || "PENDING")}`}>
                          {rec.accommodation_status || "PENDING"}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <span className={`px-2 py-1 rounded text-[10px] uppercase font-bold border ${getStatusColor(rec.status)}`}>
                        {rec.status}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <button 
                        onClick={() => handleOpenEditModal(rec)}
                        className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all"
                        title="Update onboarding checklist"
                      >
                        <Edit2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && (
          <Pagination 
            currentPage={currentPage} 
            totalPages={Math.ceil(totalItems / pageSize)} 
            totalItems={totalItems} 
            pageSize={pageSize} 
            onPageChange={setCurrentPage} 
          />
        )}
      </div>

      {/* Edit Panel */}
      {isModalOpen && selectedRecord && (
        <div className="w-full bg-white rounded-xl shadow-xs border border-slate-200 mt-6 animate-fade-in">
          <div className="w-full">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50 rounded-t-xl">
              <div>
                <span className="text-[9px] font-mono font-extrabold text-indigo-600 uppercase bg-indigo-50 px-2 py-0.5 rounded">
                  Update Onboarding Code: {selectedRecord.code}
                </span>
                <h3 className="text-sm font-bold text-slate-900 mt-1">
                  Onboarding Checklist for {selectedRecord.worker?.first_name} {selectedRecord.worker?.last_name}
                </h3>
              </div>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-sm font-extrabold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleUpdateStatus} className="p-6 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Gate Pass */}
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Key size={12} className="text-indigo-600" /> Gate Pass Status
                  </label>
                  <select
                    value={formGatePass}
                    onChange={(e) => setFormGatePass(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_PROGRESS">APPLIED</option>
                    <option value="ISSUED">ISSUED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>

                {/* Safety Induction */}
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <ShieldAlert size={12} className="text-indigo-600" /> Safety Induction Status
                  </label>
                  <select
                    value={formSafety}
                    onChange={(e) => setFormSafety(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_PROGRESS">SCHEDULED</option>
                    <option value="PASSED">PASSED</option>
                    <option value="FAILED">FAILED</option>
                  </select>
                </div>

                {/* Medical Clearance */}
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <UserCheck size={12} className="text-indigo-600" /> Medical Clearance Status
                  </label>
                  <select
                    value={formMedical}
                    onChange={(e) => setFormMedical(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_PROGRESS">INSPECTION</option>
                    <option value="PASSED">PASSED</option>
                    <option value="FAILED">FAILED</option>
                  </select>
                </div>

                {/* PPE Issue */}
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <ShieldCheck size={12} className="text-indigo-600" /> PPE Issue Status
                  </label>
                  <select
                    value={formPpe}
                    onChange={(e) => setFormPpe(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="READY">READY FOR PICKUP</option>
                    <option value="ISSUED">ISSUED</option>
                  </select>
                </div>

                {/* Transport Plan */}
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Truck size={12} className="text-indigo-600" /> Transport Assignment
                  </label>
                  <select
                    value={formTransport}
                    onChange={(e) => setFormTransport(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_PROGRESS">ASSIGNED (WAITING)</option>
                    <option value="COMPLETED">COMPLETED</option>
                  </select>
                </div>

                {/* Accommodation assignment */}
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Home size={12} className="text-indigo-600" /> Accommodation Assignment
                  </label>
                  <select
                    value={formAccommodation}
                    onChange={(e) => setFormAccommodation(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="ASSIGNED">ROOM ASSIGNED</option>
                    <option value="COMPLETED">CHECKED IN</option>
                  </select>
                </div>
              </div>

              {/* Status & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                    Overall Mobilization Pipeline Stage
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none font-bold"
                  >
                    <option value="PENDING">PENDING (ON HOLD)</option>
                    <option value="IN_PROGRESS">IN PROGRESS (MOBILIZING)</option>
                    <option value="COMPLETED">COMPLETED (FULLY DEPLOYED)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                    Onboarding Remarks / Notes
                  </label>
                  <input
                    type="text"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Enter custom clearance, remarks or details..."
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex gap-2 justify-end border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs py-2 px-4 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-2 px-4 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50"
                >
                  <Check size={14} />
                  {saving ? "Saving..." : "Apply Compliance Updates"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
