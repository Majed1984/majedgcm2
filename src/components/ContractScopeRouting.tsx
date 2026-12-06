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
  Layers,
  Sparkles,
  HardHat,
  ArrowRight,
  SlidersHorizontal,
  RotateCcw,
  ShoppingCart
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton,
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

function getOperationalDispatchAction(scope: any, contractId: string) {
  const cat = (scope.category || "").toLowerCase();
  if (cat.includes("manpower")) {
    return {
      label: "+ Raise Manpower Requisition",
      to: `/manpower/requirements/new?contractId=${contractId}&category=Manpower`,
      icon: Users,
      badgeClass: "bg-purple-600 hover:bg-purple-700 text-white"
    };
  }
  if (cat.includes("fleet") || cat.includes("equipment")) {
    return {
      label: "+ Mobilize Heavy Fleet Asset",
      to: `/fleet?tab=mobilization&contractId=${contractId}`,
      icon: Truck,
      badgeClass: "bg-amber-600 hover:bg-amber-700 text-white"
    };
  }
  if (cat.includes("procurement") || cat.includes("material") || cat.includes("supply")) {
    return {
      label: "+ Draft Materials PO",
      to: `/procurement/pos/new?contractId=${contractId}`,
      icon: Package,
      badgeClass: "bg-blue-600 hover:bg-blue-700 text-white",
      secondaryAction: {
        label: "+ Create Sales Order",
        to: `/sales?contractId=${contractId}`,
        icon: ShoppingCart,
        badgeClass: "bg-indigo-600 hover:bg-indigo-700 text-white"
      }
    };
  }
  // Civil Works Sourcing / General Operations / Baseline WBS
  return {
    label: "+ Baseline Project WBS",
    to: `/projects/new?contractId=${contractId}`,
    icon: HardHat,
    badgeClass: "bg-emerald-600 hover:bg-emerald-700 text-white"
  };
}

export default function ContractScopeRouting({ role: propRole }: { role?: string } = {}) {
  const { id } = useParams();
  const role = propRole || getRole();
  const isMasked = shouldMask(role, "finance_totals");

  const [contract, setContract] = useState<any>(null);
  const [routedScopes, setRoutedScopes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoPartitioning, setAutoPartitioning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Form states
  const [category, setCategory] = useState("Manpower Supply");
  const [department, setDepartment] = useState("Manpower Operations Division");
  const [allocatedValue, setAllocatedValue] = useState("");
  const [notes, setNotes] = useState("");

  // Partition Simulator Mode & Custom Sliders
  const [partitionMode, setPartitionMode] = useState<"standard" | "custom">("standard");
  const [customRatios, setCustomRatios] = useState({
    civil: 40,
    manpower: 25,
    fleet: 20,
    materials: 15
  });

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`/api/contracts/${id}`);
      setContract(res.data);
      const scopes = res.data.scopeRoutes || res.data.scopeRoutings || [];
      setRoutedScopes(scopes);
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

    if (currentTotal + val > contractTotal + 0.01) {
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

  const activeRatios = useMemo(() => {
    if (partitionMode === "standard") {
      return { civil: 40, manpower: 25, fleet: 20, materials: 15 };
    }
    return customRatios;
  }, [partitionMode, customRatios]);

  const ratiosSum = activeRatios.civil + activeRatios.manpower + activeRatios.fleet + activeRatios.materials;
  const isRatioValid = ratiosSum === 100;

  const handleAutoPartition = async () => {
    if (remainingBudget <= 0) {
      setError("Contract budget is already fully allocated across operational scopes (SAR 0.00 unallocated balance).");
      return;
    }
    if (!isActive) {
      setError("Auto-partitioning requires an ACTIVE contract. Please activate the contract first.");
      return;
    }
    if (partitionMode === "custom" && !isRatioValid) {
      setError(`Custom partition ratios must sum to exactly 100%. Current sum is ${ratiosSum}%.`);
      return;
    }

    setAutoPartitioning(true);
    setError(null);
    setSuccess(null);
    try {
      const payload = partitionMode === "custom" ? { ratios: activeRatios } : {};
      const res = await axios.post(`/api/contracts/${id}/scope-routing/auto-partition`, payload);
      if (res.data?.success) {
        setRoutedScopes(res.data.allRoutes || res.data.routesCreated || []);
        setSuccess(res.data.message || `Successfully applied ${partitionMode === "custom" ? "Custom" : "Yanbu Industrial Standard"} Split. Unallocated balance is now SAR 0.00.`);
        setTimeout(() => setSuccess(null), 5000);
      }
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.error || "Failed to auto-partition contract scopes.");
    } finally {
      setAutoPartitioning(false);
    }
  };

  // Calculations
  const contractValue = parseFloat(contract?.value) || 0;
  const totalAllocated = useMemo(() => {
    return routedScopes.reduce((acc, s) => acc + (parseFloat(s.allocatedValue) || 0), 0);
  }, [routedScopes]);
  const remainingBudget = Math.max(0, contractValue - totalAllocated);
  const utilizationPercent = contractValue > 0 ? Math.min(100, Math.round((totalAllocated / contractValue) * 100)) : 0;

  const simAllocations = useMemo(() => {
    const civil = Math.round(remainingBudget * (activeRatios.civil / 100) * 100) / 100;
    const manpower = Math.round(remainingBudget * (activeRatios.manpower / 100) * 100) / 100;
    const fleet = Math.round(remainingBudget * (activeRatios.fleet / 100) * 100) / 100;
    const materials = Math.round((remainingBudget - (civil + manpower + fleet)) * 100) / 100;
    return { civil, manpower, fleet, materials };
  }, [remainingBudget, activeRatios]);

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
                          {getCategoryIcon(scope.category)}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider bg-purple-50 text-brand-purple border border-purple-100 px-2 py-0.5 rounded-full">
                              {scope.category}
                            </span>
                          </div>
                          <h4 className="font-bold text-slate-900 text-xs mt-1">
                            {scope.department}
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

                    {/* Operational Dispatch Action Trigger */}
                    {(() => {
                      const dispatch: any = getOperationalDispatchAction(scope, id!);
                      const DispatchIcon = dispatch.icon;
                      const SecondaryIcon = dispatch.secondaryAction?.icon;
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-white border border-slate-200/60 rounded-xl">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span>Downstream Operations:</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {dispatch.secondaryAction && SecondaryIcon && (
                              <Link
                                to={dispatch.secondaryAction.to}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all shadow-xs cursor-pointer ${dispatch.secondaryAction.badgeClass}`}
                              >
                                <SecondaryIcon size={13} />
                                <span>{dispatch.secondaryAction.label}</span>
                              </Link>
                            )}
                            <Link
                              to={dispatch.to}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all shadow-xs cursor-pointer ${dispatch.badgeClass}`}
                            >
                              <DispatchIcon size={13} />
                              <span>{dispatch.label}</span>
                            </Link>
                          </div>
                        </div>
                      );
                    })()}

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

        {/* Right 1 Col: Preset & Dispatch Scope Form */}
        <div className="space-y-6">
          {/* Interactive Yanbu Industrial Scope Partition Simulator Widget */}
          <div className="bg-gradient-to-br from-indigo-50/70 via-white to-purple-50/40 rounded-2xl border border-indigo-200/80 shadow-xs p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 text-brand-purple flex items-center justify-center shrink-0 shadow-xs">
                  <Sparkles size={18} className="text-amber-500" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                    Yanbu Industrial Scope Partition Preset (40/25/20/15)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Automatically distribute remaining contractual budget across Civil (40%), Manpower (25%), Heavy Fleet (20%), and Materials (15%).
                  </p>
                </div>
              </div>
            </div>

            {/* Mode Switcher */}
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setPartitionMode("standard")}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  partitionMode === "standard"
                    ? "bg-white text-brand-purple shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Standard Yanbu (40/25/20/15)
              </button>
              <button
                type="button"
                onClick={() => setPartitionMode("custom")}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                  partitionMode === "custom"
                    ? "bg-white text-brand-purple shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <SlidersHorizontal size={13} />
                <span>Custom Adjustment</span>
              </button>
            </div>

            {/* Visual Segmented Horizontal Stacked Progress Bar */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="text-slate-600">Visual Allocation Bar:</span>
                <span className={isRatioValid ? "text-emerald-700 font-mono" : "text-rose-600 font-mono font-extrabold"}>
                  Sum: {ratiosSum}% {isRatioValid ? "✓ Balanced" : "(Must equal 100%)"}
                </span>
              </div>
              <div className="h-3.5 w-full bg-slate-200/80 rounded-full overflow-hidden flex shadow-inner border border-slate-200">
                <div 
                  style={{ width: `${Math.max(0, activeRatios.civil)}%` }} 
                  className="bg-emerald-500 transition-all duration-300 relative group" 
                  title={`Civil Works: ${activeRatios.civil}%`} 
                />
                <div 
                  style={{ width: `${Math.max(0, activeRatios.manpower)}%` }} 
                  className="bg-purple-500 transition-all duration-300 relative group" 
                  title={`Manpower: ${activeRatios.manpower}%`} 
                />
                <div 
                  style={{ width: `${Math.max(0, activeRatios.fleet)}%` }} 
                  className="bg-amber-500 transition-all duration-300 relative group" 
                  title={`Heavy Fleet: ${activeRatios.fleet}%`} 
                />
                <div 
                  style={{ width: `${Math.max(0, activeRatios.materials)}%` }} 
                  className="bg-blue-500 transition-all duration-300 relative group" 
                  title={`Materials: ${activeRatios.materials}%`} 
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-400 font-semibold px-0.5">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                  Civil ({activeRatios.civil}%)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-purple-500"></span>
                  Manpower ({activeRatios.manpower}%)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                  Fleet ({activeRatios.fleet}%)
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                  Materials ({activeRatios.materials}%)
                </span>
              </div>
            </div>

            {/* Standard Mode Display Cards */}
            {partitionMode === "standard" ? (
              <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                <div className="p-2.5 bg-white/95 border border-slate-200/70 rounded-xl shadow-2xs">
                  <span className="font-bold text-slate-500 block text-[10px] uppercase">Civil Sourcing (40%)</span>
                  <span className="font-mono font-bold text-emerald-700 text-xs">
                    {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.civil.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
                <div className="p-2.5 bg-white/95 border border-slate-200/70 rounded-xl shadow-2xs">
                  <span className="font-bold text-slate-500 block text-[10px] uppercase">Manpower Supply (25%)</span>
                  <span className="font-mono font-bold text-purple-700 text-xs">
                    {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.manpower.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
                <div className="p-2.5 bg-white/95 border border-slate-200/70 rounded-xl shadow-2xs">
                  <span className="font-bold text-slate-500 block text-[10px] uppercase">Heavy Fleet (20%)</span>
                  <span className="font-mono font-bold text-amber-700 text-xs">
                    {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.fleet.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
                <div className="p-2.5 bg-white/95 border border-slate-200/70 rounded-xl shadow-2xs">
                  <span className="font-bold text-slate-500 block text-[10px] uppercase">Materials Intake (15%)</span>
                  <span className="font-mono font-bold text-blue-700 text-xs">
                    {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.materials.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>
              </div>
            ) : (
              /* Custom Ratio Interactive Range Sliders */
              <div className="space-y-3 p-3 bg-white/95 border border-slate-200/70 rounded-xl shadow-2xs text-xs">
                {/* Civil */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center text-[11px] font-bold">
                    <span className="text-emerald-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                      Civil Works Sourcing
                    </span>
                    <span className="font-mono text-slate-800">
                      {customRatios.civil}% &bull; {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.civil.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={customRatios.civil}
                    onChange={(e) => setCustomRatios(prev => ({ ...prev, civil: parseInt(e.target.value) || 0 }))}
                    className="w-full accent-emerald-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Manpower */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center text-[11px] font-bold">
                    <span className="text-purple-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-purple-500"></span>
                      Manpower Supply
                    </span>
                    <span className="font-mono text-slate-800">
                      {customRatios.manpower}% &bull; {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.manpower.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={customRatios.manpower}
                    onChange={(e) => setCustomRatios(prev => ({ ...prev, manpower: parseInt(e.target.value) || 0 }))}
                    className="w-full accent-purple-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Fleet */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center text-[11px] font-bold">
                    <span className="text-amber-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                      Heavy Fleet Logistics
                    </span>
                    <span className="font-mono text-slate-800">
                      {customRatios.fleet}% &bull; {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.fleet.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={customRatios.fleet}
                    onChange={(e) => setCustomRatios(prev => ({ ...prev, fleet: parseInt(e.target.value) || 0 }))}
                    className="w-full accent-amber-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Materials */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center text-[11px] font-bold">
                    <span className="text-blue-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                      Procurement & Materials
                    </span>
                    <span className="font-mono text-slate-800">
                      {customRatios.materials}% &bull; {isMasked ? "[RESTRICTED]" : `SAR ${simAllocations.materials.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={customRatios.materials}
                    onChange={(e) => setCustomRatios(prev => ({ ...prev, materials: parseInt(e.target.value) || 0 }))}
                    className="w-full accent-blue-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                  />
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => setCustomRatios({ civil: 40, manpower: 25, fleet: 20, materials: 15 })}
                    className="text-[11px] text-slate-500 hover:text-brand-purple font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RotateCcw size={11} /> Reset to Yanbu Split
                  </button>
                </div>
              </div>
            )}

            <div className="pt-1">
              <ActionButton
                variant="primary"
                icon={Sparkles}
                disabled={remainingBudget <= 0 || !isActive || autoPartitioning || (partitionMode === "custom" && !isRatioValid)}
                loading={autoPartitioning}
                onClick={handleAutoPartition}
                className="w-full justify-center"
              >
                {remainingBudget <= 0 
                  ? "Contract Fully Partitioned (100%)" 
                  : partitionMode === "custom"
                    ? `Apply Custom Partition (${activeRatios.civil}/${activeRatios.manpower}/${activeRatios.fleet}/${activeRatios.materials})`
                    : "Apply Standard Yanbu Industrial Split"}
              </ActionButton>
            </div>
          </div>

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
