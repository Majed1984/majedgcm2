import React, { useState, useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { 
  ArrowLeft, 
  Save, 
  Users, 
  UserCheck, 
  Calendar, 
  Clock, 
  MapPin, 
  Truck, 
  FileText 
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  FormError, 
  ActionButton 
} from "../SharedComponents";

export default function DeploymentGroupForm() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isEdit = !!id;
  const requirementIdParam = searchParams.get("requirement_id") || "";

  const [requirements, setRequirements] = useState<any[]>([]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    manpower_requirement_id: requirementIdParam,
    name: "",
    supervisor_id: "Eng. Tariq Al-Ghamdi",
    coordinator_id: "Eng. Fahad Al-Otaibi",
    designated_vehicle: "Bus #14 - Yanbu Shuttle",
    site_location: "Yanbu Industrial City",
    shift_type: "DAY",
    start_date: new Date().toISOString().split("T")[0],
    standard_hours_per_day: "8.0",
    standard_days_per_week: "6",
    status: "ACTIVE",
    notes: "",
  });

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    apiFetch("/api/manpower/requirements?pageSize=500", {
      headers: { "x-user-role": activeRole }
    })
      .then((res) => res.json())
      .then((data) => {
        const arr = Array.isArray(data) ? data : (data?.items || []);
        setRequirements(arr);

        if (!isEdit) {
          const selectedReq = arr.find((r: any) => r.id === requirementIdParam) || arr[0];
          if (selectedReq) {
            setFormData((prev) => ({
              ...prev,
              manpower_requirement_id: selectedReq.id,
              name: `Crew - ${selectedReq.request_title || selectedReq.code}`,
              site_location: selectedReq.site_location || "Yanbu Industrial City",
              shift_type: selectedReq.shift_type || "DAY",
              start_date: selectedReq.required_start_date ? selectedReq.required_start_date.split("T")[0] : new Date().toISOString().split("T")[0],
              standard_hours_per_day: String(selectedReq.standard_hours_per_day || "8.0"),
              standard_days_per_week: String(selectedReq.standard_days_per_week || "6"),
            }));
          }
        }
      })
      .catch((err) => console.error(err));

    if (isEdit) {
      apiFetch(`/api/manpower/deployment-groups/${id}`, {
        headers: { "x-user-role": activeRole }
      })
        .then((res) => res.json())
        .then((data) => {
          const formatDate = (dStr: string) => (dStr ? dStr.split("T")[0] : "");
          setFormData({
            manpower_requirement_id: data.manpower_requirement_id || data.requirementId || "",
            name: data.name || data.groupName || "",
            supervisor_id: data.supervisor_id || data.supervisorName || "Eng. Tariq Al-Ghamdi",
            coordinator_id: data.coordinator_id || data.coordinatorName || "Eng. Fahad Al-Otaibi",
            designated_vehicle: data.designated_vehicle || data.vehiclePlate || "Bus #14 - Yanbu Shuttle",
            site_location: data.site_location || data.siteName || "",
            shift_type: data.shift_type || data.shift || "DAY",
            start_date: formatDate(data.start_date || data.startDate),
            standard_hours_per_day: String(data.standard_hours_per_day || "8.0"),
            standard_days_per_week: String(data.standard_days_per_week || "6"),
            status: data.status || "ACTIVE",
            notes: data.notes || "",
          });
          setLoading(false);
        })
        .catch((err) => {
          console.error(err);
          setLoading(false);
        });
    }
  }, [id, isEdit, requirementIdParam, activeRole]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleRequirementSelect = (reqId: string) => {
    const sel = requirements.find((r: any) => r.id === reqId);
    if (sel) {
      setFormData((prev) => ({
        ...prev,
        manpower_requirement_id: sel.id,
        name: prev.name ? prev.name : `Crew - ${sel.request_title || sel.code}`,
        site_location: sel.site_location || prev.site_location,
        shift_type: sel.shift_type || prev.shift_type,
        start_date: sel.required_start_date ? sel.required_start_date.split("T")[0] : prev.start_date,
      }));
    } else {
      setFormData((prev) => ({ ...prev, manpower_requirement_id: reqId }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.name.trim()) {
      setFormError("Deployment Group Name is required.");
      return;
    }

    setSaving(true);
    const method = isEdit ? "PUT" : "POST";
    const url = isEdit ? `/api/manpower/deployment-groups/${id}` : "/api/manpower/deployment-groups";

    try {
      const res = await apiFetch(url, {
        method,
        headers: { 
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to save deployment group");
      }

      const saved = await res.json();
      navigate(`/manpower/deployment-groups/${saved.id || id}`);
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || "Failed to save deployment group.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass = "w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none transition-all";

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center">
        <span className="text-slate-500 font-bold text-xs">Loading Deployment Group Form...</span>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="border-b border-brand-border pb-5">
        <PageBreadcrumb
          items={[
            { label: "Logistics & Resources" },
            { label: "Deployment Groups", href: "/manpower/deployment-groups" },
            { label: isEdit ? "Edit Crew" : "New Deployment Group" },
          ]}
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-2">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
                <Users size={22} />
              </div>
              <span>{isEdit ? "Update Deployment Group" : "Create Site Deployment Crew"}</span>
            </h1>
            <p className="text-xs text-brand-text-secondary mt-1 font-medium">
              Configure supervisor leadership, gate pass coordination, vehicle transport, and shift schedule parameters
            </p>
          </div>
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/manpower/deployment-groups/${id}` : "/manpower/deployment-groups")}
          >
            Cancel & Return
          </ActionButton>
        </div>
      </div>

      <FormError message={formError} />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Group Identification & Requisition Linkage */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <FileText size={16} className="text-brand-purple" />
            <h2 className="text-sm font-black uppercase tracking-wider text-slate-800">
              1. Group Identification & Requisition Linkage
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Deployment Group / Crew Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="name"
                required
                placeholder="e.g. Mechanical Shift A - Petro Rabigh Turnaround"
                value={formData.name}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Source Manpower Demand Requisition
              </label>
              <select
                name="manpower_requirement_id"
                value={formData.manpower_requirement_id}
                onChange={(e) => handleRequirementSelect(e.target.value)}
                className={inputClass}
              >
                <option value="">-- General Site Pool (No Requisition Link) --</option>
                {requirements.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} - {r.request_title} ({r.client?.name || "Client"})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Worksite Industrial Location
              </label>
              <input
                type="text"
                name="site_location"
                placeholder="e.g. Yanbu Industrial City - Gate 4"
                value={formData.site_location}
                onChange={handleChange}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Section 2: Supervision & Crew Leadership */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <UserCheck size={16} className="text-brand-purple" />
            <h2 className="text-sm font-black uppercase tracking-wider text-slate-800">
              2. Supervision, Safety & Transport Leadership
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Assigned Site Supervisor <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="supervisor_id"
                required
                placeholder="e.g. Eng. Tariq Al-Ghamdi"
                value={formData.supervisor_id}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                HSE & Pass Coordinator <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                name="coordinator_id"
                required
                placeholder="e.g. Eng. Fahad Al-Otaibi"
                value={formData.coordinator_id}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Designated Fleet Vehicle / Transport Shuttle
              </label>
              <input
                type="text"
                name="designated_vehicle"
                placeholder="e.g. Bus #14 (Toyota Coaster 30-Seater)"
                value={formData.designated_vehicle}
                onChange={handleChange}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Section 3: Operational Schedule & Working Hours */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Clock size={16} className="text-brand-purple" />
            <h2 className="text-sm font-black uppercase tracking-wider text-slate-800">
              3. Operational Schedule & Shift Parameters
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Shift Type
              </label>
              <select
                name="shift_type"
                value={formData.shift_type}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="DAY">Day Shift</option>
                <option value="NIGHT">Night Shift</option>
                <option value="ROTATIONAL">Rotational 24/7</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Deployment Start Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                name="start_date"
                required
                value={formData.start_date}
                onChange={handleChange}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Target Hours / Day
              </label>
              <select
                name="standard_hours_per_day"
                value={formData.standard_hours_per_day}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="8.0">8.0 hrs/day</option>
                <option value="10.0">10.0 hrs/day</option>
                <option value="12.0">12.0 hrs/day</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Working Days / Week
              </label>
              <select
                name="standard_days_per_week"
                value={formData.standard_days_per_week}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="6">6 days/wk</option>
                <option value="5">5 days/wk</option>
                <option value="7">7 days/wk</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Deployment Status
              </label>
              <select
                name="status"
                value={formData.status}
                onChange={handleChange}
                className={inputClass}
              >
                <option value="ACTIVE">Active Deployed</option>
                <option value="COMPLETED">Completed / Demobilized</option>
                <option value="SUSPENDED">Suspended / On Hold</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Site Operational Notes
              </label>
              <input
                type="text"
                name="notes"
                placeholder="e.g. Daily safety briefing at 06:45 AM at Gate 2 muster point."
                value={formData.notes}
                onChange={handleChange}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <ActionButton
            icon={ArrowLeft}
            variant="outline"
            onClick={() => navigate(isEdit && id ? `/manpower/deployment-groups/${id}` : "/manpower/deployment-groups")}
          >
            Cancel
          </ActionButton>
          <ActionButton
            icon={Save}
            variant="primary"
            loading={saving}
          >
            {saving ? "Saving Crew..." : (isEdit ? "Update Deployment Crew" : "Create Deployment Crew")}
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
