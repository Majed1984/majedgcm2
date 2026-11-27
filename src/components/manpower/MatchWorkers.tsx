import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, 
  UserPlus, 
  Search, 
  UserCheck, 
  AlertCircle, 
  Sparkles, 
  Users, 
  Calendar, 
  CheckCircle2, 
  Building2, 
  MapPin, 
  Layers, 
  Check 
} from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  getManpowerRequirementWorkflowSteps, 
  FormError, 
  ActionButton, 
  StatusBadge, 
  EmptyState 
} from "../SharedComponents";

export default function MatchWorkers() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [req, setReq] = useState<any>(null);
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedWorkers, setSelectedWorkers] = useState<string[]>([]);
  const [selectedTradeFilter, setSelectedTradeFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("NEW");
  const [groupName, setGroupName] = useState("");
  const [supervisorName, setSupervisorName] = useState("Eng. Tariq Al-Ghamdi");
  const [coordinatorName, setCoordinatorName] = useState("Eng. Fahad Al-Otaibi");

  const activeRole = localStorage.getItem("gcm_user_role") || "Admin";

  useEffect(() => {
    Promise.all([
      apiFetch(`/api/manpower/requirements/${id}`, {
        headers: { "x-user-role": activeRole }
      }).then((res) => (res.ok ? res.json() : null)),
      apiFetch("/api/manpower/workers?pageSize=500", {
        headers: { "x-user-role": activeRole }
      }).then((res) => (res.ok ? res.json() : [])),
    ])
      .then(([reqData, workersData]) => {
        setReq(reqData);
        const workerList = Array.isArray(workersData)
          ? workersData
          : Array.isArray(workersData?.items)
          ? workersData.items
          : Array.isArray(workersData?.data)
          ? workersData.data
          : [];
        setWorkers(workerList);
        setGroupName(`Crew for ${reqData?.code || "Requisition"} - ${reqData?.request_title || ""}`.slice(0, 50));
        if (reqData?.deployment_groups?.length > 0) {
          setSelectedGroupId(reqData.deployment_groups[0].id);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load matching engine resources", err);
        setLoading(false);
      });
  }, [id, activeRole]);

  if (loading) {
    return (
      <div className="w-full min-h-[400px] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!req) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Manpower Requirements", href: "/manpower/requirements" }, { label: "Not Found" }]} />
        <EmptyState
          title="Requisition Not Found"
          description="The requirement for worker allocation could not be found."
          icon={Users}
          action={
            <ActionButton
              icon={ArrowLeft}
              variant="primary"
              onClick={() => navigate("/manpower/requirements")}
            >
              Back to Requirements
            </ActionButton>
          }
        />
      </div>
    );
  }

  const candidateWorkers = workers.filter((w) => {
    const matchesSearch =
      (w.full_name && w.full_name.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (w.code && w.code.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (w.iqama_number && w.iqama_number.includes(searchQuery)) ||
      (w.trade && w.trade.toLowerCase().includes(searchQuery.toLowerCase()));

    const isMatchedTrade =
      selectedTradeFilter === "ALL" ||
      (w.trade && w.trade.toLowerCase() === selectedTradeFilter.toLowerCase());

    const isAvailable = w.status === "ACTIVE" || w.status === "STANDBY" || w.status === "AVAILABLE";
    return isMatchedTrade && matchesSearch && isAvailable;
  });

  const toggleWorkerSelection = (workerId: string) => {
    if (selectedWorkers.includes(workerId)) {
      setSelectedWorkers(selectedWorkers.filter((id) => id !== workerId));
    } else {
      setSelectedWorkers([...selectedWorkers, workerId]);
    }
  };

  const handleDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (selectedWorkers.length === 0) {
      setFormError("Please select at least one worker to allocate into the crew.");
      return;
    }

    setSaving(true);
    try {
      let targetGroupId = selectedGroupId;

      if (!targetGroupId || targetGroupId === "NEW") {
        const groupPayload = {
          manpower_requirement_id: req.id,
          name: groupName,
          supervisor_id: supervisorName,
          coordinator_id: coordinatorName,
          start_date: req.required_start_date || new Date().toISOString(),
          shift_type: req.shift_type || "DAY",
          status: "ACTIVE",
        };

        const groupRes = await apiFetch("/api/manpower/deployment-groups", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-user-role": activeRole,
          },
          body: JSON.stringify(groupPayload),
        });

        if (!groupRes.ok) {
          const err = await groupRes.json().catch(() => ({}));
          throw new Error(err.error || "Failed to create deployment group");
        }

        const createdGroup = await groupRes.json();
        targetGroupId = createdGroup.id;
      }

      const bulkRes = await apiFetch(`/api/manpower/deployment-groups/${targetGroupId}/workers/bulk-add`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-role": activeRole,
        },
        body: JSON.stringify({ worker_ids: selectedWorkers }),
      });

      if (!bulkRes.ok) {
        const err = await bulkRes.json().catch(() => ({}));
        throw new Error(err.error || "Failed to assign workers to deployment group");
      }

      navigate(`/manpower/deployment-groups/${targetGroupId}`);
    } catch (err: any) {
      console.error(err);
      setFormError(err.message || "Failed to allocate candidates and create deployment crew.");
    } finally {
      setSaving(false);
    }
  };

  const demandTrades = Array.from(new Set((req.lines || []).map((l: any) => l.trade)));

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb
            items={[
              { label: "Logistics & Resources" },
              { label: "Manpower Requirements", href: "/manpower/requirements" },
              { label: req.code, href: `/manpower/requirements/${req.id}` },
              { label: "Match & Allocate Workers" },
            ]}
          />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
              <Users size={22} />
            </div>
            <span>Match & Allocate Workers to Requisition</span>
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Select qualified trade candidates from standby workforce and form a site deployment group for {req.code}.
          </p>
        </div>
        <ActionButton
          icon={ArrowLeft}
          variant="outline"
          onClick={() => navigate(`/manpower/requirements/${req.id}`)}
        >
          Return to Dossier
        </ActionButton>
      </div>

      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <WorkflowStepper steps={getManpowerRequirementWorkflowSteps(req.id, req.status, "matching")} />
      </div>

      <FormError message={formError} />

      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-2">
            <Layers size={14} className="text-brand-purple" />
            <span>Requisition Trade Quota Demands</span>
          </h3>
          <span className="text-xs font-bold text-slate-600">
            Selected: <strong className="text-brand-purple font-mono font-black">{selectedWorkers.length}</strong> Workers
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {(req.lines || []).map((l: any, idx: number) => (
            <div key={idx} className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block truncate">{l.trade}</span>
              <p className="text-base font-black font-mono text-slate-800 mt-0.5">{l.required_quantity ?? l.required_headcount ?? 0} needed</p>
              <span className="text-[10px] text-brand-purple font-mono font-bold block mt-0.5">
                SAR {parseFloat(l.client_regular_rate ?? l.hourly_rate_sar ?? 0).toFixed(2)}/hr
              </span>
            </div>
          ))}
        </div>
      </div>

      <form onSubmit={handleDeploy} className="space-y-6">
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <UserCheck size={16} className="text-brand-purple" />
              <h2 className="text-sm font-black uppercase tracking-wider text-slate-800">
                1. Crew Deployment Group Configuration
              </h2>
            </div>
            {(req.deployment_groups?.length || 0) > 0 && (
              <select
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700"
              >
                {req.deployment_groups.map((dg: any) => (
                  <option key={dg.id} value={dg.id}>
                    Existing Crew: {dg.code} - {dg.name}
                  </option>
                ))}
                <option value="NEW">+ Create New Deployment Group</option>
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Deployment Group Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Assigned Site Supervisor <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={supervisorName}
                onChange={(e) => setSupervisorName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                HSE & Pass Coordinator <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={coordinatorName}
                onChange={(e) => setCoordinatorName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50/50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-black uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <Users size={16} className="text-brand-purple" />
                <span>2. Available Workforce Candidate Pool ({candidateWorkers.length})</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">Click candidate cards to select and allocate them to the crew</p>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto bg-slate-100 p-1 rounded-lg scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedTradeFilter("ALL")}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap ${
                  selectedTradeFilter === "ALL"
                    ? "bg-white text-brand-purple shadow-xs font-black"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                All Trades
              </button>
              {demandTrades.map((trade: any) => (
                <button
                  key={trade}
                  type="button"
                  onClick={() => setSelectedTradeFilter(trade)}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap ${
                    selectedTradeFilter === trade
                      ? "bg-white text-brand-purple shadow-xs font-black"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {trade}
                </button>
              ))}
            </div>
          </div>

          <div className="relative max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Search by worker name, Iqama, code, or skill..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
            />
          </div>

          {candidateWorkers.length === 0 ? (
            <EmptyState
              title="No Available Candidates Found"
              description="No active or standby workers match the selected trade criteria."
              icon={Users}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {candidateWorkers.map((w) => {
                const isSelected = selectedWorkers.includes(w.id);

                return (
                  <div
                    key={w.id}
                    onClick={() => toggleWorkerSelection(w.id)}
                    className={`p-4 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? "bg-indigo-50/70 border-indigo-400 shadow-xs"
                        : "bg-white border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <div className="space-y-1 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-1.5 py-0.2 rounded">
                          {w.code || "WKR"}
                        </span>
                        <span className="text-[10px] px-2 py-0.2 rounded font-semibold bg-slate-100 text-slate-700">
                          {w.trade || "Tradesman"}
                        </span>
                      </div>
                      <h4 className="font-bold text-slate-900 text-xs mt-1">{w.full_name}</h4>
                      <p className="text-[11px] text-slate-500">
                        Iqama: <strong className="font-mono">{w.iqama_number || "Verified"}</strong> • {w.nationality || "Expat"}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        Base: SAR {parseFloat(w.hourly_rate || 0).toFixed(2)}/hr
                      </p>
                    </div>

                    <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-all ${
                      isSelected
                        ? "bg-brand-purple border-brand-purple text-white"
                        : "border-slate-300 bg-slate-50 text-transparent"
                    }`}>
                      <Check size={14} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
          <div className="text-xs font-bold text-slate-700">
            Selected for Crew: <span className="font-mono text-brand-purple font-black">{selectedWorkers.length}</span> Candidates
          </div>
          <div className="flex items-center gap-3">
            <ActionButton
              icon={ArrowLeft}
              variant="outline"
              onClick={() => navigate(`/manpower/requirements/${req.id}`)}
            >
              Cancel
            </ActionButton>
            <ActionButton
              icon={UserPlus}
              variant="primary"
              loading={saving}
              disabled={selectedWorkers.length === 0}
            >
              {saving ? "Deploying Crew..." : `Form Deployment Crew (${selectedWorkers.length})`}
            </ActionButton>
          </div>
        </div>
      </form>
    </div>
  );
}
