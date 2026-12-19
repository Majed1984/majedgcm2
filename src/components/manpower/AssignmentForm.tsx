import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import { loadOptions } from "../../lib/loadOptions";
import { loadProjectOptions } from "../../lib/projectOptions";
import React, { useState, useEffect } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { 
  ArrowLeft, 
  Check, 
  Users, 
  Calendar, 
  Search,
  CheckSquare, 
  Square, 
  Info,
  Briefcase,
  Building2,
  MapPin,
  Clock,
  AlertTriangle
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  ActionButton 
} from "../SharedComponents";

export default function AssignmentForm() {
  const navigate = useNavigate();
  const { id } = useParams();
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

  const activeRole = sessionRoleValue();

  useEffect(() => {
    setLoading(true);
    Promise.all([
      loadOptions("/api/manpower/deployment-groups"),
      loadOptions("/api/manpower/workers"),
      loadProjectOptions().then(res=>res.data),
      id ? apiFetch(`/api/manpower/assignments/${id}`).then(async res => { if (!res.ok) throw new Error("Assignment not available"); return res.json(); }) : Promise.resolve(null)
    ])
      .then(([groupsData, workersData, projectsData, assignment]) => {
        const groupList = groupsData;
        const workerList = workersData;
        const projectList = Array.isArray(projectsData) ? projectsData : (projectsData?.items || []);
        setDeploymentGroups(groupList);
        setWorkers(workerList);
        setProjects(projectList);
        if (!id && groupList.length > 0 && !selectedGroup) {
          setSelectedGroup(groupList[0].id);
        }
        if (assignment) {
          setSelectedGroup(assignment.deployment_group_id || "");
          setSelectedProject(assignment.projectId || assignment.project_id || "");
          setSelectedWorkers([assignment.worker_id]);
          setStartDate(assignment.start_date?.slice(0, 10) || "");
          setNotes(assignment.notes || "");
          if (assignment.worker && !workerList.some((w: any) => w.id === assignment.worker_id)) setWorkers([...workerList, assignment.worker]);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch requirements", err);
        setErrorMessage("Could not load form dependencies. Please retry.");
        setLoading(false);
      });
  }, [activeRole, id]);

  const handleToggleWorker = (workerId: string) => {
    if (id) return;
    if (selectedWorkers.includes(workerId)) {
      setSelectedWorkers(selectedWorkers.filter((wId) => wId !== workerId));
    } else {
      setSelectedWorkers([...selectedWorkers, workerId]);
    }
  };

  const filteredWorkers = workers.filter(w => {
    const q = searchQuery.toLowerCase();
    const name = `${w.first_name || ''} ${w.last_name || ''} ${w.full_name || ''}`.toLowerCase();
    const code = (w.worker_code || w.code || '').toLowerCase();
    const trade = (w.trade || w.trade_category || '').toLowerCase();
    return !q || name.includes(q) || code.includes(q) || trade.includes(q);
  });

  const handleSelectAllWorkers = () => {
    if (id) return;
    const filteredIds = filteredWorkers.map(w => w.id);
    const allSelected = filteredIds.every(wId => selectedWorkers.includes(wId));
    
    if (allSelected) {
      setSelectedWorkers(selectedWorkers.filter(wId => !filteredIds.includes(wId)));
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
      const response = await apiFetch(id ? `/api/manpower/assignments/${id}` : "/api/manpower/assignments", {
        method: id ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify(id ? { notes } : {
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
      setErrorMessage(err.message || "Failed to commit worker assignments.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1">
          <PageBreadcrumb items={[
            { label: "Logistics & Resources", href: "/manpower" },
            { label: "Worker Assignments", href: "/manpower/assignments" },
            { label: "New Placement Batch" }
          ]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <Briefcase className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{id ? "Edit Assignment Notes" : "Deploy Worker Placements"}</h1>
              <p className="text-sm text-slate-500">
                {id ? "Placement, dates, and worker identity are preserved. Use transfer or release for operational changes." : "Allocate available personnel to active deployment groups and initiate site mobilization."}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/manpower/assignments"
            className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Cancel
          </Link>
          <ActionButton
            label={saving ? "Saving..." : id ? "Save Assignment Notes" : `Deploy ${selectedWorkers.length} Personnel`}
            icon={Check}
            variant="primary"
            onClick={handleSubmit}
            disabled={loading || saving || selectedWorkers.length === 0}
          />
        </div>
      </div>

      {errorMessage && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Target Group & Project Scope */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Users className="w-5 h-5 text-purple-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">1. Deployment Group & Project Target</h2>
              <p className="text-xs text-slate-500">Select the operational destination for this personnel placement batch.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Deployment Group</label>
              <select disabled={Boolean(id)}
                value={selectedGroup}
                onChange={(e) => setSelectedGroup(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              >
                <option value="">Select Deployment Crew...</option>
                {deploymentGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.groupCode || g.code || "DG"} - {g.name || g.groupName} ({g.siteName || g.worksite || "Site"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Contract Project (Optional)</label>
              <select disabled={Boolean(id)}
                value={selectedProject}
                onChange={(e) => setSelectedProject(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              >
                <option value="">Select Project Scope...</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code || "PRJ"} - {p.name || p.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mobilization / Start Date *</label>
              <input
                type="date"
                disabled={Boolean(id)}
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full text-xs p-2.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Candidate Worker Selection */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Briefcase className="w-5 h-5 text-purple-700" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  2. Select Available Personnel ({selectedWorkers.length} Selected)
                </h2>
                <p className="text-xs text-slate-500">Pick candidate workers to assign into this deployment pool.</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleSelectAllWorkers}
                className="px-3 py-1.5 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 rounded-lg border border-purple-200 transition-colors flex items-center gap-1.5"
              >
                {filteredWorkers.length > 0 && filteredWorkers.every(w => selectedWorkers.includes(w.id)) ? (
                  <>
                    <CheckSquare className="w-3.5 h-3.5" />
                    Deselect All
                  </>
                ) : (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    Select All Visible
                  </>
                )}
              </button>

              <div className="relative min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter candidate workers..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto p-1">
            {filteredWorkers.length === 0 ? (
              <div className="col-span-full py-8 text-center text-slate-400 text-xs">
                No workers match the current search filter.
              </div>
            ) : (
              filteredWorkers.map((w) => {
                const isSelected = selectedWorkers.includes(w.id);
                const name = w.full_name || `${w.first_name || ''} ${w.last_name || ''}`.trim() || 'Candidate Worker';
                const code = w.worker_code || w.code || `WRK-${w.id?.substring(0, 6)}`;
                const trade = w.trade_category || w.trade || "Tradesperson";

                return (
                  <div
                    key={w.id}
                    onClick={() => handleToggleWorker(w.id)}
                    className={`p-3 rounded-xl border text-xs cursor-pointer transition-all flex items-center justify-between gap-2 ${
                      isSelected
                        ? "bg-purple-50/80 border-purple-400 shadow-xs ring-1 ring-purple-400"
                        : "bg-slate-50/60 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">{name}</div>
                      <div className="text-[11px] text-purple-600 font-mono">{code}</div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">{trade}</div>
                    </div>

                    <div className="flex-shrink-0">
                      {isSelected ? (
                        <div className="w-5 h-5 bg-purple-700 text-white rounded flex items-center justify-center">
                          <Check className="w-3.5 h-3.5" />
                        </div>
                      ) : (
                        <div className="w-5 h-5 border border-slate-300 rounded bg-white" />
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Section 3: Field Directives & Notes */}
        <div className="bg-white p-5 sm:p-6 rounded-xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Info className="w-5 h-5 text-purple-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">3. Operational Directives & Notes</h2>
              <p className="text-xs text-slate-500">Provide instructions for site supervisors or transport coordinators.</p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Field Assignment Instructions
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Report to Gate 4 at 06:30 for Aramco security briefing and PPE issuance."
              className="w-full text-xs p-3 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-600"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <Link
              to="/manpower/assignments"
              className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={loading || saving || selectedWorkers.length === 0}
              className="px-6 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded-lg disabled:opacity-50 transition-colors shadow-sm"
            >
              {saving ? "Deploying..." : `Confirm Placement of ${selectedWorkers.length} Workers`}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
