import { apiFetch } from "../../lib/apiFetch";
import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { 
  ArrowLeft, Check, Clipboard, Users, ShieldAlert, 
  Calendar, CheckSquare, Square, Info
} from "lucide-react";

export default function AssignmentForm() {
  const navigate = useNavigate();
  const { id } = useParams(); // For edit mode (if needed)

  const [deploymentGroups, setDeploymentGroups] = useState<any[]>([]);
  const [workers, setWorkers] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  
  const [selectedGroup, setSelectedGroup] = useState("");
  const [selectedProject, setSelectedProject] = useState("");
  const [selectedWorkers, setSelectedWorkers] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(new Date().toISOString().split("T")[0]);
  const [notes, setNotes] = useState("");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch("/api/manpower/deployment-groups", { headers: { "x-user-role": activeRole } }).then((res) => (res.ok ? res.json() : [])),
      apiFetch("/api/manpower/workers?pageSize=500", { headers: { "x-user-role": activeRole } }).then((res) => (res.ok ? res.json() : [])),
      apiFetch("/api/projects?pageSize=500", { headers: { "x-user-role": activeRole } }).then((res) => (res.ok ? res.json() : []))
    ])
      .then(([groupsData, workersData, projectsData]) => {
        const groupList = Array.isArray(groupsData) ? groupsData : (groupsData?.items || []);
        const workerList = Array.isArray(workersData) ? workersData : (workersData?.items || []);
        const projectList = Array.isArray(projectsData) ? projectsData : (projectsData?.items || []);
        setDeploymentGroups(groupList);
        setWorkers(workerList);
        setProjects(projectList);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch requirements", err);
        setErrorMessage("Could not load form dependencies. Please retry.");
        setLoading(false);
      });
  }, [activeRole]);

  const handleToggleWorker = (workerId: string) => {
    if (selectedWorkers.includes(workerId)) {
      setSelectedWorkers(selectedWorkers.filter((id) => id !== workerId));
    } else {
      setSelectedWorkers([...selectedWorkers, workerId]);
    }
  };

  const handleSelectAllWorkers = (filtered: any[]) => {
    const filteredIds = filtered.map(w => w.id);
    const allSelected = filteredIds.every(id => selectedWorkers.includes(id));
    
    if (allSelected) {
      setSelectedWorkers(selectedWorkers.filter(id => !filteredIds.includes(id)));
    } else {
      const newSelections = Array.from(new Set([...selectedWorkers, ...filteredIds]));
      setSelectedWorkers(newSelections);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup && !selectedProject) {
      setErrorMessage("Please select either a target Deployment Group or a Project.");
      return;
    }
    if (selectedWorkers.length === 0) {
      setErrorMessage("Please select at least one worker to deploy.");
      return;
    }

    setSaving(true);
    setErrorMessage("");

    try {
      const response = await apiFetch("/api/manpower/assignments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          deployment_group_id: selectedGroup || undefined,
          project_id: selectedProject || undefined,
          worker_ids: selectedWorkers,
          notes,
          start_date: startDate
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || "Deployment assignment failed.");
      }

      navigate("/manpower/assignments");
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err.message || "Something went wrong.");
    } finally {
      setSaving(false);
    }
  };

  const filteredWorkers = (Array.isArray(workers) ? workers : []).filter(w => {
    const fullName = (w.full_name || `${w.first_name || ""} ${w.last_name || ""}`).trim().toLowerCase();
    const query = searchQuery.toLowerCase();
    return fullName.includes(query) || 
           ((w.code || w.worker_code) && (w.code || w.worker_code).toLowerCase().includes(query)) ||
           (w.trade && w.trade.toLowerCase().includes(query));
  });

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] space-y-4">
        <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
        <p className="text-slate-500 font-medium text-sm">Loading field deployment structures...</p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link 
          to="/manpower/assignments" 
          className="p-2 border border-slate-200 rounded-lg text-slate-500 hover:bg-slate-50 transition-colors"
        >
          <ArrowLeft size={16} />
        </Link>
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">New Bulk Deployment Placement</h2>
          <p className="text-xs text-slate-500">Coordinate and assign skilled operatives to active deployment project teams.</p>
        </div>
      </div>

      {errorMessage && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 flex gap-3 text-xs font-semibold">
          <ShieldAlert size={16} className="shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Controls Panel */}
          <div className="space-y-6 md:col-span-1">
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
              <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
                <Clipboard size={14} className="text-indigo-600" /> General Placement Setup
              </h3>

              {/* Project Selection */}
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Target Project
                </label>
                <select
                  value={selectedProject}
                  onChange={(e) => setSelectedProject(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="">-- Choose Project --</option>
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.code} - {proj.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* Deployment Group Selection */}
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Target Deployment Group
                </label>
                <select
                  value={selectedGroup}
                  onChange={(e) => setSelectedGroup(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="">-- Choose Deployment Group --</option>
                  {deploymentGroups.map((dg) => (
                    <option key={dg.id} value={dg.id}>
                      {dg.code} - {dg.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Start Date */}
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Placement Start Date *
                </label>
                <div className="relative">
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 pl-8"
                  />
                  <Calendar size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                </div>
              </div>

              {/* Notes */}
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Onboarding & Deployment Notes
                </label>
                <textarea
                  value={notes}
                  rows={3}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Approved mobilization instructions, site induction requirements, shift preferences."
                  className="w-full border border-slate-200 rounded-lg p-2 text-xs text-slate-700 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500 placeholder-slate-400"
                />
              </div>

              {/* Dynamic Info Banner */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-[10px] text-slate-500 flex gap-1.5">
                <Info size={12} className="text-indigo-600 shrink-0 mt-0.5" />
                <p>
                  Deploying workers automatically registers corresponding <strong>Mobilization records</strong> in the compliance module.
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-2.5 px-4 rounded-lg flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Check size={14} />
                {saving ? "Deploying..." : "Approve Deployment"}
              </button>
              <Link
                to="/manpower/assignments"
                className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs py-2.5 px-4 rounded-lg flex items-center justify-center transition-colors"
              >
                Cancel
              </Link>
            </div>
          </div>

          {/* Worker Multi-Selection Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs md:col-span-2 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <Users size={14} className="text-indigo-600" /> Select Operatives ({selectedWorkers.length} chosen)
              </h3>
              
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectAllWorkers(filteredWorkers)}
                  className="text-[10px] bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 rounded px-2.5 py-1 font-bold transition-all"
                >
                  {filteredWorkers.every(w => selectedWorkers.includes(w.id)) ? "Deselect Filtered" : "Select Filtered"}
                </button>
              </div>
            </div>

            {/* Filter Search */}
            <input
              type="text"
              placeholder="Search available workers by name, trade or code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full border border-slate-200 rounded-lg p-2 text-xs placeholder-slate-400 text-slate-700 focus:outline-none focus:border-indigo-500 font-semibold"
            />

            {/* Worker Selection Checklist Grid */}
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 border border-slate-150 rounded-lg">
              {filteredWorkers.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 font-semibold">
                  No workers matching search criteria found.
                </div>
              ) : (
                filteredWorkers.map((worker) => {
                  const isSelected = selectedWorkers.includes(worker.id);
                  return (
                    <div 
                      key={worker.id}
                      onClick={() => handleToggleWorker(worker.id)}
                      className={`p-3 flex items-center justify-between hover:bg-slate-50/50 cursor-pointer transition-colors ${
                        isSelected ? "bg-indigo-50/20" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          className={`text-indigo-600 focus:outline-none`}
                        >
                          {isSelected ? <CheckSquare size={16} /> : <Square size={16} className="text-slate-400" />}
                        </button>
                        <div>
                          <div className="text-xs font-bold text-slate-800">
                            {worker.first_name} {worker.last_name}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono font-medium mt-0.5">
                            {worker.worker_code || "N/A"} • <span className="font-semibold text-slate-700">{worker.trade || "General"}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-500 italic bg-slate-50 px-2 py-0.5 rounded font-semibold">
                          {worker.skill_level || "General"}
                        </span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                          worker.status === "ACTIVE" 
                            ? "bg-emerald-50 text-emerald-700" 
                            : "bg-slate-100 text-slate-500"
                        }`}>
                          {worker.status}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
