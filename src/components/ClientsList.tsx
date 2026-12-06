import { partnerDirectoryType } from "../lib/navigation";
import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { 
  Building2, Users, CheckCircle2, Archive, RotateCcw, 
  DollarSign, Search, Plus, Hash, Mail, Phone, 
  FileText, Briefcase, ChevronLeft, ChevronRight,
  ExternalLink, UserPlus, AlertTriangle, ShieldCheck
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  FormError, 
  StatusBadge 
} from "./SharedComponents";
import { hasPermission } from "../lib/erp-engines";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

function shouldMask(role: string): boolean {
  if (role === "Admin" || role === "System Admin" || role === "MD / Executive Director") {
    return false;
  }
  return !["Finance Manager", "Sales Manager"].includes(role);
}

export default function ClientsList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTypeParam = searchParams.get("type") || "ALL";

  const [role, setRole] = useState(getRole());
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  
  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedType, setSelectedType] = useState(currentTypeParam);
  
  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // Inline action state
  const [actionTarget, setActionTarget] = useState<{ id: string; name: string; type: "archive" | "restore" } | null>(null);
  const [isProcessingAction, setIsProcessingAction] = useState(false);

  useEffect(() => {
    setSelectedType(searchParams.get("type") || "ALL");
    setCurrentPage(1);
  }, [searchParams]);

  useEffect(() => {
    const interval = setInterval(() => {
      const activeRole = getRole();
      if (activeRole !== role) {
        setRole(activeRole);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [role]);

  const fetchClients = () => {
    setLoading(true);
    axios.get("/api/clients")
      .then((res) => {
        setClients(Array.isArray(res.data) ? res.data : []);
        setLoading(false);
      })
      .catch((err) => {
        console.warn(err);
        setFormError(err.response?.data?.error || "Failed to load partners registry");
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchClients();
  }, [role]);

  const handleTypeTabChange = (typeVal: string) => {
    setSelectedType(typeVal);
    setCurrentPage(1);
    if (typeVal === "ALL") {
      searchParams.delete("type");
      setSearchParams(searchParams);
    } else {
      setSearchParams({ type: typeVal });
    }
  };

  const executeStatusAction = async () => {
    if (!actionTarget) return;
    setIsProcessingAction(true);
    setFormError(null);
    try {
      if (actionTarget.type === "archive") {
        await axios.put(`/api/clients/${actionTarget.id}/archive`);
      } else {
        await axios.put(`/api/clients/${actionTarget.id}/restore`);
      }
      setActionTarget(null);
      fetchClients();
    } catch (err: any) {
      setFormError(err.response?.data?.error || `Failed to ${actionTarget.type} partner`);
    } finally {
      setIsProcessingAction(false);
    }
  };

  // Permissions & Visibility
  const canCreate = hasPermission(role, "crm", "create");
  const canEdit = hasPermission(role, "crm", "edit");
  const maskFinance = shouldMask(role);

  // Filtered dataset
  const filteredClients = useMemo(() => {
    return clients.filter((client) => {
      const q = searchTerm.toLowerCase().trim();
      const matchesSearch = !q || (
        (client.name && client.name.toLowerCase().includes(q)) ||
        (client.code && client.code.toLowerCase().includes(q)) ||
        (client.email && client.email.toLowerCase().includes(q)) ||
        (client.phone && client.phone.toLowerCase().includes(q)) ||
        (client.vatNumber && client.vatNumber.toLowerCase().includes(q)) ||
        (client.crNumber && client.crNumber.toLowerCase().includes(q))
      );
      
      const matchesStatus = statusFilter === "ALL" || client.status === statusFilter;
      const matchesType = selectedType === "ALL" || client.type === selectedType;
      
      return matchesSearch && matchesStatus && matchesType;
    });
  }, [clients, searchTerm, statusFilter, selectedType]);

  // KPI calculations based on current type scope
  const typeScopedClients = useMemo(() => {
    return clients.filter(c => selectedType === "ALL" || c.type === selectedType);
  }, [clients, selectedType]);

  const totalPartnersCount = typeScopedClients.length;
  const activeAccountsCount = typeScopedClients.filter(c => c.status === "ACTIVE").length;
  const archivedAccountsCount = typeScopedClients.filter(c => c.status === "ARCHIVED").length;
  
  const totalPortfolioValueSAR = useMemo(() => {
    return typeScopedClients.reduce((acc, c) => {
      const contractsVal = c.contracts?.reduce((sum: number, con: any) => {
        const val = typeof con.value === "number" ? con.value : 0;
        return sum + val;
      }, 0) || 0;
      return acc + contractsVal;
    }, 0);
  }, [typeScopedClients]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(filteredClients.length / pageSize));
  const paginatedClients = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredClients.slice(start, start + pageSize);
  }, [filteredClients, currentPage, pageSize]);

  return (
    <div className="w-full space-y-6 animate-fade-in pb-12">
      <FormError message={formError} />

      {/* Top Header & Breadcrumb */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[{ label: "Sales & CRM", href: "/clients" }, { label: "Clients & Vendors" }]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Building2 size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Clients & Corporate Vendors
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Master repository for corporate business relationships, contract values, design scope, and operational audit trail.
              </p>
            </div>
          </div>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link to="/clients/new?type=CLIENT">
              <ActionButton variant="primary" icon={Plus}>
                New Client
              </ActionButton>
            </Link>
            <Link to="/clients/new?type=VENDOR">
              <ActionButton variant="outline" icon={Plus}>
                New Vendor
              </ActionButton>
            </Link>
          </div>
        )}
      </div>

      {/* 4-Card SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard 
          title="Total Partners"
          value={totalPartnersCount}
          icon={Users}
          color="purple"
        />
        <SummaryCard 
          title="Active Accounts"
          value={activeAccountsCount}
          icon={CheckCircle2}
          color="green"
        />
        <SummaryCard 
          title="Archived / On Hold"
          value={archivedAccountsCount}
          icon={Archive}
          color="amber"
        />
        <SummaryCard 
          title="Total Active Portfolio (SAR)"
          value={maskFinance ? "Restricted" : `SAR ${totalPortfolioValueSAR.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="blue"
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering Bar */}
      <div className="bg-white rounded-xl border border-brand-border p-4 shadow-xs space-y-3.5">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          {/* Live Type-Ahead Search */}
          <div className="relative flex-1 w-full">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={15} />
            <input 
              type="text" 
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search by Partner Name, Code, CR Number, VAT Number, or Phone..." 
              className="w-full h-9 ps-9 pe-3 bg-slate-50/70 border border-brand-border rounded-lg text-xs sm:text-[13px] font-medium text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
            />
          </div>

          {/* Status Filter Pills */}
          <div className="inline-flex items-center gap-1 shrink-0 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl self-start lg:self-auto">
            {[
              { id: "ALL", label: "All Statuses" },
              { id: "ACTIVE", label: "Active" },
              { id: "ARCHIVED", label: "Archived" }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setCurrentPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  statusFilter === tab.id 
                    ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" 
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Segmented Type Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-t border-slate-100 pt-3">
          {[
            { id: "ALL", label: "All Partners", count: clients.length },
            { id: "CLIENT", label: "Clients (العملاء)", count: clients.filter(c => c.type === "CLIENT").length },
            { id: "VENDOR", label: "Vendors (الموردين)", count: clients.filter(c => c.type === "VENDOR").length },
            { id: "SUBCONTRACTOR", label: "Subcontractors (مقاولي الباطن)", count: clients.filter(c => c.type === "SUBCONTRACTOR").length }
          ].map(typeTab => (
            <button
              key={typeTab.id}
              type="button"
              onClick={() => handleTypeTabChange(typeTab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer border ${
                selectedType === typeTab.id
                  ? "bg-indigo-50 text-brand-purple border-indigo-200"
                  : "bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border-transparent"
              }`}
            >
              <span>{typeTab.label}</span>
              <span className={`text-[11px] px-1.5 py-0.5 rounded-full font-semibold tabular-nums ${
                selectedType === typeTab.id ? "bg-brand-purple text-white" : "bg-slate-200/80 text-slate-700"
              }`}>
                {typeTab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Confirmation Banner for Archive/Restore */}
      {actionTarget && (
        <div className="w-full bg-amber-50/90 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2.5 text-amber-900">
            <AlertTriangle size={18} className="shrink-0 text-amber-600" />
            <div className="text-xs font-medium">
              Are you sure you want to {actionTarget.type} partner <span className="font-semibold text-brand-purple">"{actionTarget.name}"</span>?
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isProcessingAction}
              onClick={() => setActionTarget(null)}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isProcessingAction}
              onClick={executeStatusAction}
              className={`px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg transition-all cursor-pointer ${
                actionTarget.type === "archive" ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {isProcessingAction ? "Processing..." : `Confirm ${actionTarget.type === "archive" ? "Archive" : "Restore"}`}
            </button>
          </div>
        </div>
      )}

      {/* Enterprise Partner Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">Partner Code</th>
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">Business Entity Name</th>
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">Type</th>
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">CR & VAT Number</th>
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">Contracts & Projects</th>
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">Portfolio Value</th>
                <th className="px-4 py-3 font-semibold text-start whitespace-nowrap">Status</th>
                <th className="px-4 py-3 font-semibold text-end whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-medium text-slate-500">
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
                      Querying partner registry...
                    </div>
                  </td>
                </tr>
              ) : paginatedClients.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-medium text-slate-500">
                    No commercial partners found matching active search criteria.
                  </td>
                </tr>
              ) : (
                paginatedClients.map((client) => {
                  const contractsCount = client.contracts?.length || 0;
                  const projectsCount = client.Project?.length || 0;
                  const portfolioSum = client.contracts?.reduce((sum: number, c: any) => {
                    const val = typeof c.value === "number" ? c.value : 0;
                    return sum + val;
                  }, 0) || 0;

                  return (
                    <tr key={client.id} className="hover:bg-slate-50/70 transition-colors">
                      {/* Code Monospace Badge */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <Link 
                          to={`/clients/${client.id}?type=${partnerDirectoryType(client.type)}`}
                          className="font-mono text-xs font-semibold text-brand-purple hover:underline inline-flex items-center gap-1 bg-indigo-50/70 border border-indigo-100 px-2 py-0.5 rounded-md"
                        >
                          <Hash size={12} className="text-brand-purple/70" />
                          {client.code}
                        </Link>
                      </td>

                      {/* Business Entity Name */}
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/80 flex items-center justify-center text-slate-700 shrink-0 font-semibold text-xs uppercase">
                            {(client.name || "—").substring(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <Link 
                              to={`/clients/${client.id}?type=${partnerDirectoryType(client.type)}`}
                              className="font-semibold text-slate-900 hover:text-brand-purple transition-colors block text-xs sm:text-sm truncate"
                            >
                              {client.name}
                            </Link>
                            <div className="flex items-center gap-2.5 text-[11px] text-slate-500 mt-0.5 flex-wrap">
                              {client.email && (
                                <span className="flex items-center gap-1">
                                  <Mail size={11} className="text-slate-400 shrink-0" />
                                  <span className="truncate max-w-[140px]">{client.email}</span>
                                </span>
                              )}
                              {client.phone && (
                                <span className="flex items-center gap-1">
                                  <Phone size={11} className="text-slate-400 shrink-0" />
                                  <span>{client.phone}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Type Badge */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                          client.type === "CLIENT"
                            ? "bg-indigo-50 text-indigo-700 border-indigo-200/80"
                            : client.type === "VENDOR"
                            ? "bg-slate-100 text-slate-700 border-slate-200"
                            : "bg-amber-50 text-amber-800 border-amber-200/80"
                        }`}>
                          {client.type}
                        </span>
                      </td>

                      {/* CR & VAT */}
                      <td className="px-4 py-3.5 font-mono text-[11px] whitespace-nowrap">
                        <div className="text-slate-500">CR: <span className="font-semibold text-slate-800">{client.crNumber || "—"}</span></div>
                        <div className="text-slate-500">VAT: <span className="font-semibold text-slate-800">{client.vatNumber || "—"}</span></div>
                      </td>

                      {/* Contracts & Projects */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium text-[11px] border border-slate-200/80">
                            {contractsCount} Contracts
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium text-[11px] border border-slate-200/80">
                            {projectsCount} Projects
                          </span>
                        </div>
                      </td>

                      {/* Portfolio Value (SAR font-mono) */}
                      <td className="px-4 py-3.5 font-mono font-semibold text-xs text-slate-900 whitespace-nowrap tabular-nums">
                        {maskFinance 
                          ? "Restricted" 
                          : `SAR ${portfolioSum.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        }
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <StatusBadge 
                          status={client.status || "ACTIVE"}
                          variant={client.status === "ACTIVE" ? "success" : "neutral"}
                        />
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-end whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link 
                            to={`/clients/${client.id}?type=${partnerDirectoryType(client.type)}`}
                            className="px-2.5 py-1 text-xs font-semibold text-brand-purple bg-indigo-50/80 hover:bg-indigo-100 rounded-lg transition-colors border border-indigo-100"
                            title="View Dossier"
                          >
                            Dossier
                          </Link>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => navigate(`/clients/${client.id}?type=${partnerDirectoryType(client.type)}&addContact=true`)}
                                className="p-1.5 text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                                title="+ Add Contact"
                              >
                                <UserPlus size={14} />
                              </button>
                              <Link
                                to={`/rfqs/new?clientId=${client.id}`}
                                className="p-1.5 text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded-lg transition-colors"
                                title="+ New RFQ"
                              >
                                <FileText size={14} />
                              </Link>
                              {client.status === "ACTIVE" ? (
                                <button
                                  type="button"
                                  onClick={() => setActionTarget({ id: client.id, name: client.name, type: "archive" })}
                                  className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                                  title="Archive Partner"
                                >
                                  <Archive size={14} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setActionTarget({ id: client.id, name: client.name, type: "restore" })}
                                  className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer"
                                  title="Restore Partner"
                                >
                                  <RotateCcw size={14} />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3.5 border-t border-brand-border bg-slate-50/60">
          <div className="text-xs text-slate-500 font-medium">
            Showing <span className="font-semibold text-slate-900">{filteredClients.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}</span> to{" "}
            <span className="font-semibold text-slate-900">{Math.min(currentPage * pageSize, filteredClients.length)}</span> of{" "}
            <span className="font-semibold text-slate-900">{filteredClients.length}</span> partners
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              className="p-1.5 border border-brand-border bg-white rounded-lg text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-xs font-semibold text-slate-700 px-2 tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              className="p-1.5 border border-brand-border bg-white rounded-lg text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
