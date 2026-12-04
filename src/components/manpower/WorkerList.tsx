import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
  Plus, 
  Search, 
  Users, 
  CheckCircle2, 
  UserCheck, 
  Clock, 
  ArrowRight, 
  Building2, 
  Briefcase, 
  CreditCard,
  Edit2
} from "lucide-react";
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
import { shouldMask } from "../../lib/erp-engines";
import { formatManpowerMoney, getSafeActiveRole } from "../../lib/manpower-money";

export default function WorkerList() {
  const navigate = useNavigate();
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [deploymentFilter, setDeploymentFilter] = useState("ALL");
  const [tradeFilter, setTradeFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [serverKpis, setServerKpis] = useState<{ total: number; active: number; bench: number; mobilized: number } | null>(null);
  const pageSize = 15;

  const activeRole = getSafeActiveRole();
  const isRatesMasked = shouldMask(activeRole, "payroll_salaries");

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      const statusParam = statusFilter !== "ALL" ? `&status=${encodeURIComponent(statusFilter)}` : "";
      const depParam = deploymentFilter !== "ALL" ? `&deploymentStatus=${encodeURIComponent(deploymentFilter)}` : "";
      const tradeParam = tradeFilter !== "ALL" ? `&trade=${encodeURIComponent(tradeFilter)}` : "";
      
      apiFetch(
        `/api/manpower/workers?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchTerm)}${tradeParam}${statusParam}${depParam}`,
        {
          headers: { "x-user-role": activeRole }
        }
      )
        .then((res) => res.json())
        .then((data) => {
          if (data && data.items) {
            setWorkers(data.items);
            setTotalItems(data.total || 0);
            if (data.kpis) setServerKpis(data.kpis);
          } else {
            const arr = Array.isArray(data) ? data : [];
            setWorkers(arr);
            setTotalItems(arr.length);
          }
          setLoading(false);
        })
        .catch((err) => {
          console.error("Failed to load workers list", err);
          setWorkers([]);
          setLoading(false);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [currentPage, searchTerm, tradeFilter, statusFilter, deploymentFilter, activeRole]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, tradeFilter, statusFilter, deploymentFilter]);

  const mapStatusVariant = (status: string): "success" | "warning" | "error" | "info" | "purple" | "neutral" => {
    switch ((status || "").toUpperCase()) {
      case "ACTIVE":
        return "success";
      case "STANDBY":
      case "AVAILABLE":
        return "info";
      case "ON_LEAVE":
      case "VACATION":
        return "warning";
      case "TERMINATED":
      case "BLOCKED":
        return "error";
      default:
        return "neutral";
    }
  };

  // Server-backed Metrics (never distorted by 15-row pagination)
  const totalCount = serverKpis?.total ?? (totalItems || workers.length);
  const activeDeployed = serverKpis?.mobilized ?? workers.filter((w) => (w.deploymentStatus || "").toUpperCase() === "MOBILIZED").length;
  const availableReserve = serverKpis?.bench ?? workers.filter((w) => (w.deploymentStatus || "").toUpperCase() === "BENCH").length;
  const onLeaveCount = useMemo(() => workers.filter((w) => ["ON_LEAVE", "VACATION"].includes((w.status || "").toUpperCase())).length, [workers]);

  const statusTabs = [
    { label: "All Workers", value: "ALL" },
    { label: "Active On-Site", value: "ACTIVE" },
    { label: "Available Standby", value: "STANDBY" },
    { label: "On Leave", value: "ON_LEAVE" }
  ];

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Worker Master Registry" }]} />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5 mt-1">
            <div className="w-10 h-10 rounded-xl bg-brand-purple flex items-center justify-center text-white shadow-md shadow-indigo-100 shrink-0">
              <Users size={22} />
            </div>
            <span>Worker Master Registry</span>
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Centralized directory for trade certifications, Iqama/Passport compliance, WPS payroll rates, and site placements
          </p>
        </div>
        <ActionButton
          icon={Plus}
          variant="primary"
          onClick={() => navigate("/manpower/workers/new")}
        >
          + Register New Worker
        </ActionButton>
      </div>

      {/* 4-Card SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Skilled Workforce"
          value={totalCount}
          icon={Users}
          color="purple"
        />
        <SummaryCard
          title="Active Deployed"
          value={activeDeployed}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard
          title="Available Reserve"
          value={availableReserve}
          icon={UserCheck}
          color="blue"
        />
        <SummaryCard
          title="On Leave / Vacation"
          value={onLeaveCount}
          icon={Clock}
          color="amber"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Search by worker name, Iqama, passport, trade, or code..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple transition-all"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by deployment pool"
              value={deploymentFilter}
              onChange={(e) => setDeploymentFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700"
            >
              <option value="ALL">All Deployment States</option>
              <option value="BENCH">Bench / Idle</option>
              <option value="ALLOCATED">Allocated</option>
              <option value="MOBILIZED">Mobilized On-Site</option>
            </select>
            <div className="flex items-center gap-1 overflow-x-auto bg-slate-100 p-1 rounded-lg scrollbar-none">
              {statusTabs.map((tab) => (
                <button
                  key={tab.value}
                  onClick={() => setStatusFilter(tab.value)}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all whitespace-nowrap ${
                    statusFilter === tab.value
                      ? "bg-white text-brand-purple shadow-xs font-black"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Standardized Workers Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-2">
            <div className="w-8 h-8 border-3 border-brand-purple border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-bold text-slate-600">Loading worker directory...</span>
          </div>
        ) : workers.length === 0 ? (
          <EmptyState
            title="No Workers Registered"
            description={searchTerm || statusFilter !== "ALL" ? "No worker records match your search criteria." : "Register your first skilled worker to begin credential verification, gate pass issuing, and site deployment."}
            icon={Users}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => navigate("/manpower/workers/new")}
              >
                + Register New Worker
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3.5 px-4">Code</th>
                  <th className="py-3.5 px-4">Full Name & Nationality</th>
                  <th className="py-3.5 px-4">Trade & Skill Tier</th>
                  <th className="py-3.5 px-4">Iqama / Passport</th>
                  <th className="py-3.5 px-4">Current Placement</th>
                  <th className="py-3.5 px-4 text-right">Hourly Rate (SAR)</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workers.map((w) => {
                  const currentPlacement = w.assignments?.find((a: any) =>
                    ["ACTIVE", "MOBILIZED", "DEPLOYED", "RESERVED"].includes(a.status)
                  );
                  const placementLabel = currentPlacement?.deployment_group?.name || currentPlacement?.deployment_group?.code || "Available / Standby";

                  return (
                    <tr key={w.id} className="hover:bg-slate-50/80 transition-colors group">
                      <td className="py-3.5 px-4">
                        <Link
                          to={`/manpower/workers/${w.id}`}
                          className="font-mono font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded text-[11px] hover:underline"
                        >
                          {w.code || "WKR-TBD"}
                        </Link>
                      </td>

                      <td className="py-3.5 px-4">
                        <Link
                          to={`/manpower/workers/${w.id}`}
                          className="font-bold text-slate-900 group-hover:text-brand-purple transition-colors block line-clamp-1"
                        >
                          {w.full_name}
                        </Link>
                        <span className="text-[10px] text-slate-400 block mt-0.5">
                          {w.nationality || "Saudi / Expat"}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800">
                          {w.trade || "Tradesman"}
                        </span>
                        {w.skill_level && (
                          <span className="text-[10px] text-slate-400 font-semibold ml-1.5">
                            {w.skill_level}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-mono font-bold text-slate-700 block">
                          {w.iqama_number || "—"}
                        </span>
                        {w.passport_number && (
                          <span className="text-[10px] font-mono text-slate-400 block mt-0.5">
                            PPT: {w.passport_number}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="text-slate-800 font-medium block line-clamp-1">
                          {placementLabel}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 font-mono tabular-nums font-bold text-slate-900 text-right">
                        {isRatesMasked ? "Restricted" : formatManpowerMoney(w.hourly_rate)}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge
                            status={w.status || "ACTIVE"}
                            variant={mapStatusVariant(w.status)}
                          />
                          <StatusBadge
                            status={w.deploymentStatus || "BENCH"}
                            variant={
                              w.deploymentStatus === "MOBILIZED"
                                ? "success"
                                : w.deploymentStatus === "ALLOCATED"
                                  ? "info"
                                  : "neutral"
                            }
                          />
                          {w.complianceStatus === "NON_COMPLIANT" && (
                            <StatusBadge status="Expired Cert" variant="error" />
                          )}
                          {w.complianceStatus === "EXPIRING_SOON" && (
                            <StatusBadge status="Expiring" variant="warning" />
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/manpower/workers/${w.id}`}
                            className="px-2 py-1 bg-slate-50 hover:bg-indigo-50 text-slate-700 hover:text-brand-purple border border-slate-200 rounded font-bold text-[11px] transition-colors"
                          >
                            Profile
                          </Link>
                          <Link
                            to={`/manpower/workers/${w.id}/edit`}
                            className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors"
                            title="Edit"
                          >
                            <Edit2 size={13} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {totalItems > pageSize && (
          <Pagination
            currentPage={currentPage}
            totalPages={Math.ceil(totalItems / pageSize)}
            totalItems={totalItems}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
          />
        )}
      </div>
    </div>
  );
}
