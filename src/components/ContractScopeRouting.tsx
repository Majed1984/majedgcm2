import React, { useState, useEffect, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import { 
  GitFork, 
  ArrowLeft, 
  CheckCircle, 
  AlertTriangle, 
  Briefcase, 
  Plus, 
  DollarSign, 
  Trash2, 
  Info, 
  CheckCircle2, 
  Clock, 
  Building2,
  Users,
  Truck,
  Package,
  Layers
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  SummaryCardGrid, 
  SummaryCard, 
  getContractWorkflowSteps
} from "./SharedComponents";
import { shouldMask } from "../lib/erp-engines";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

function formatSafeDate(val?: string) {
  if (!val) return "-";
  try {
    return new Date(val).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return val;
  }
}

export default function ContractScopeRouting({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const role = propRole || getRole();
  const isMasked = shouldMask(role, "finance_totals");

  const [contract, setContract] = useState<any>(null);
  const [routedScopes, setRoutedScopes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Form states
  const [category, setCategory] = useState("Manpower Supply");
  const [department, setDepartment] = useState("Manpower Operations Division");
  const [allocatedValue, setAllocatedValue] = useState("");
  const [notes, setNotes] = useState("");

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`/api/contracts/${id}`);
      setContract(res.data);
      setRoutedScopes(res.data.scopeRoutings || res.data.scopeRoutes || []);
    } catch (err: any) {
      console.error(err);
      setError("Failed to fetch contract scope routing ledger.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) {
      fetchData();
    }
  }, [id]);

  // Sync department default when category changes
  const handleCategoryChange = (newCat: string) => {
    setCategory(newCat);
    switch (newCat) {
      case "Manpower Supply":
        setDepartment("Manpower Operations Division");
        break;
      case "Equipment Rental":
      case "Heavy Fleet Logistics":
        setDepartment("Logistics & Fleet Operations");
        break;
      case "Civil Works Sourcing":
        setDepartment("Civil Sourcing Team");
        break;
      case "Procurement & Materials":
        setDepartment("Supply Chain & Procurement Division");
        break;
      default:
        setDepartment("General Operations Division");
    }
  };

  const handleRouteScope = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const val = parseFloat(allocatedValue);
    if (isNaN(val) || val <= 0) {
      setError("Please specify a valid allocated budget value greater than zero.");
      return;
    }

    const currentTotal = routedScopes.reduce((acc, s) => acc + (parseFloat(s.allocatedValue) || 0), 0);
    const contractTotal = parseFloat(contract.value) || 0;

    if (currentTotal + val > contractTotal) {
      setError(`Over-allocation Warning: Total allocated budget (SAR ${(currentTotal + val).toLocaleString()}) cannot exceed total contract value (SAR ${contractTotal.toLocaleString()}).`);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        contractId: id,
        category,
        department,
        allocatedValue: val,
        notes: notes.trim()
      };

      const res = await axios.post(`/api/contracts/${id}/scope-routing`, payload);
      setRoutedScopes((prev) => [...prev, res.data]);
      setAllocatedValue("");
      setNotes("");
      setSuccess(`Scope successfully routed to ${department}!`);
      setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to route scope to operations.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveScope = async (scopeId: string) => {
    if (!window.confirm("Are you sure you want to revoke this routed operational scope?")) return;
    try {
      await axios.delete(`/api/contracts/${id}/scope-routing/${scopeId}`);
      setRoutedScopes((prev) => prev.filter((s) => s.id !== scopeId));
    } catch (err: any) {
      console.error(err);
      setError("Failed to revoke scope allocation.");
    }
  };

  // Calculations
  const contractValue = parseFloat(contract?.value) || 0;
  const totalAllocated = useMemo(() => {
    return routedScopes.reduce((acc, s) => acc + (parseFloat(s.allocatedValue) || 0), 0);
  }, [routedScopes]);
  const remainingBudget = Math.max(0, contractValue - totalAllocated);
  const utilizationPercent = contractValue > 0 ? Math.min(100, Math.round((totalAllocated / contractValue) * 100)) : 0;

  if (loading) {
    return (
      <div className="w-full py-16 flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-semibold text-slate-500">Loading scope division matrix...</p>
      </div>
    );
  }

  if (error && !contract) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb
          items={[
            { label: "Commercial & Contracts" },
            { label: "Contracts & Scope", href: "/contracts" },
            { label: "Scope Routing" }
          ]}
        />
        <div className="p-8 text-center bg-rose-50 border border-rose-200 rounded-2xl max-w-lg mx-auto space-y-3">
          <AlertTriangle className="mx-auto text-rose-600" size={32} />
          <h3 className="font-bold text-slate-900 text-sm">Matrix Load Failure</h3>
          <p className="text-xs text-rose-700">{error}</p>
          <div className="pt-2">
            <Link
              to="/contracts"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={14} /> Back to Contracts
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isActive = contract.status === "ACTIVE";

  const getCategoryIcon = (cat: string) => {
    if (cat.includes("Manpower")) return <Users size={16} className="text-purple-600" />;
    if (cat.includes("Fleet") || cat.includes("Equipment")) return <Truck size={16} className="text-amber-600" />;
    if (cat.includes("Material") || cat.includes("Procurement")) return <Package size={16} className="text-blue-600" />;
    return <Layers size={16} className="text-emerald-600" />;
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Breadcrumb Navigation */}
      <PageBreadcrumb
        items={[
          { label: "Commercial & Contracts" },
          { label: "Contracts & Scope", href: "/contracts" },
          { label: contract.code, href: `/contracts/${id}` },
          { label: "Operational Scope Routing" }
        ]}
      />

      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-100 text-brand-purple flex items-center justify-center font-bold">
            <GitFork size={22} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Operational Scope Routing Matrix
            </h1>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Partition master contractual obligations into specialized execution divisions with strict budget caps
            </p>
          </div>
        </div>

        <Link
          to={`/contracts/${id}`}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors shadow-xs"
        >
          <ArrowLeft size={14} /> Return to Contract Dossier
        </Link>
      </div>

      {/* Persistent Workflow Stepper */}
      <WorkflowStepper
        steps={getContractWorkflowSteps(contract.id, contract.status, "scope-routing")}
        title="Contract Execution Lifecycle / دورة حياة العقد التنفيذي"
      />

      {/* Metric KPI Overview */}
      <SummaryCardGrid>
        <SummaryCard
          title="Contract Value"
          value={
            isMasked
              ? "[RESTRICTED]"
              : `SAR ${contractValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={DollarSign}
          color="purple"
        />
        <SummaryCard
          title="Allocated to Scopes"
          value={
            isMasked
              ? "[RESTRICTED]"
              : `SAR ${totalAllocated.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={GitFork}
          color="blue"
        />
        <SummaryCard
          title="Unallocated Balance"
          value={
            isMasked
              ? "[RESTRICTED]"
              : `SAR ${remainingBudget.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          }
          icon={Clock}
          color={remainingBudget > 0 ? "slate" : "green"}
        />
        <SummaryCard
          title="Scope Utilization"
          value={`${utilizationPercent}%`}
          icon={CheckCircle2}
          color="green"
        />
      </SummaryCardGrid>

      {/* Two-Column Grid: Scopes List & Add Scope Form */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Dispatched Scope Divisions */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <GitFork size={16} className="text-brand-purple" />
                  <span>Dispatched Functional Scopes</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Designated operational division allocations under contract {contract.code}
                </p>
              </div>

              <span className="text-xs font-mono font-bold text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-200/60">
                {routedScopes.length} Scopes Active
              </span>
            </div>

            {routedScopes.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-slate-200/60 space-y-2">
                <GitFork size={28} className="mx-auto text-slate-300" />
                <h3 className="font-bold text-slate-800 text-xs">No Operational Scopes Routed</h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto font-normal">
                  Allocate budget and scope directives on the right to dispatch tasks to Manpower, Fleet, or Procurement.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {routedScopes.map((scope) => (
                  <div
                    key={scope.id}
                    className="p-4 bg-slate-50 hover:bg-slate-50/80 border border-slate-200/70 rounded-xl space-y-3 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-white border border-slate-200/80 flex items-center justify-center shrink-0">
                          {getCategoryIcon(scope.category || scope.scopeType || "")}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider bg-purple-50 text-brand-purple border border-purple-100 px-2 py-0.5 rounded-full">
                              {scope.category || scope.scopeType}
                            </span>
                          </div>
                          <h4 className="font-bold text-slate-900 text-xs mt-1">
                            {scope.department || scope.targetModule}
                          </h4>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 font-bold uppercase block">
                          Allocated Budget
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {isMasked ? "[RESTRICTED]" : `SAR ${(parseFloat(scope.allocatedValue) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </span>
                      </div>
                    </div>

                    {scope.notes && (
                      <p className="text-[11px] text-slate-600 bg-white p-2.5 rounded-lg border border-slate-200/50 font-normal leading-relaxed">
                        <strong className="font-bold text-slate-800">Directives:</strong> {scope.notes}
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-slate-200/40 text-[11px] text-slate-400">
                      <span>Routed on: {formatSafeDate(scope.createdAt)}</span>
                      <button
                        onClick={() => handleRemoveScope(scope.id)}
                        className="text-rose-500 hover:text-rose-700 font-bold hover:underline inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Trash2 size={12} /> Revoke Routing
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right 1 Col: Dispatch Scope Form */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <Plus size={16} className="text-brand-purple" />
                <span>Dispatch New Scope</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Route a designated contractual segment to field operations teams
              </p>
            </div>

            {error && (
              <div className="p-3.5 bg-rose-50 border border-rose-100 text-rose-800 text-xs font-semibold rounded-xl flex gap-2">
                <AlertTriangle className="text-rose-600 shrink-0 mt-0.5" size={15} />
                <span>{error}</span>
              </div>
            )}

            {success && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-100 text-emerald-800 text-xs font-semibold rounded-xl flex gap-2">
                <CheckCircle className="text-emerald-600 shrink-0 mt-0.5" size={15} />
                <span>{success}</span>
              </div>
            )}

            {!isActive ? (
              <div className="p-5 bg-amber-50 border border-amber-200 rounded-xl space-y-2 text-amber-900 text-xs font-semibold">
                <AlertTriangle size={20} className="text-amber-600" />
                <p className="font-bold uppercase tracking-wider text-[11px]">Routing Restricted</p>
                <p className="font-normal text-slate-600 leading-relaxed">
                  Scope routing is restricted before contract activation. Legal guidelines prevent dispatching manpower or logistics without an activated general ledger status.
                </p>
                <div className="pt-1.5">
                  <Link to={`/contracts/${id}/activate`} className="text-brand-purple hover:underline font-bold">
                    Activate Contract Now &rarr;
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleRouteScope} className="space-y-4 text-xs font-semibold">
                {/* Category */}
                <div className="space-y-1.5">
                  <label className="block text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    Scope Category <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={category}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple font-medium"
                  >
                    <option value="Manpower Supply">Manpower Supply Logistics (توريد قوى عاملة)</option>
                    <option value="Equipment Rental">Heavy Fleet & Equipment (تأجير أسطول ومعدات)</option>
                    <option value="Civil Works Sourcing">Civil Works Sourcing (أعمال مدنية ومقاولات)</option>
                    <option value="Procurement & Materials">Procurement & Materials (سلاسل إمداد ومواد)</option>
                  </select>
                </div>

                {/* Division */}
                <div className="space-y-1.5">
                  <label className="block text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    Operational Division <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple font-medium"
                  >
                    <option value="Manpower Operations Division">Manpower Operations Division</option>
                    <option value="Logistics & Fleet Operations">Logistics & Fleet Operations</option>
                    <option value="Civil Sourcing Team">Civil Sourcing Team</option>
                    <option value="Supply Chain & Procurement Division">Supply Chain & Procurement Division</option>
                  </select>
                </div>

                {/* Allocated Budget */}
                <div className="space-y-1.5">
                  <label className="block text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    Allocated Budget (SAR) <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-xs">
                      SAR
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={allocatedValue}
                      onChange={(e) => setAllocatedValue(e.target.value)}
                      placeholder="e.g. 50000.00"
                      className="w-full pl-14 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple font-mono font-bold text-slate-900"
                    />
                  </div>
                  {isMasked && (
                    <p className="text-[10px] text-amber-600 font-semibold flex items-center gap-1 bg-amber-50 px-2.5 py-1 rounded-lg">
                      <Info size={11} /> Budget values will be masked for unauthorized viewers.
                    </p>
                  )}
                </div>

                {/* Notes */}
                <div className="space-y-1.5">
                  <label className="block text-slate-700 font-bold uppercase tracking-wider text-[11px]">
                    Dispatch Notes / Operational Directives
                  </label>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={3}
                    placeholder="Provide headcount requirements, machinery specs, delivery schedules..."
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple resize-none font-normal text-xs"
                  />
                </div>

                {/* Submit */}
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-purple hover:bg-brand-purple/90 text-white rounded-xl font-bold cursor-pointer transition-all disabled:opacity-50 shadow-xs text-xs"
                >
                  <GitFork size={15} />
                  <span>{saving ? "Routing Division Scope..." : "Dispatch Scope to Operations"}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
