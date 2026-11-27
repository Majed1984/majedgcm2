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
  WorkflowStepper, 
  WorkflowStep, 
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

  // Stepper definition
  const crmLifecycleSteps: WorkflowStep[] = [
    { 
      id: "kyc",
      stepNumber: 1,
      label: "Partner KYC & VAT Registration", 
      title: "Partner KYC & VAT Registration",
      subtitle: "Corporate registry & tax number verification", 
      description: "Corporate registry & tax number verification", 
      state: "completed",
      href: "/clients/new?type=CLIENT" 
    },
    { 
      id: "contacts",
      stepNumber: 2,
      label: "Stakeholder Contacts", 
      title: "Stakeholder Contacts",
      subtitle: "Active client & vendor enterprise directory", 
      description: "Active client & vendor enterprise directory", 
      state: "current",
      href: "/clients" 
    },
    { 
      id: "rfqs",
      stepNumber: 3,
      label: "Enquiries & RFQs", 
      title: "Enquiries & RFQs",
      subtitle: "Commercial intake, vendor sourcing & bids", 
      description: "Commercial intake, vendor sourcing & bids", 
      state: "upcoming",
      href: "/rfqs" 
    },
    { 
      id: "proposals",
      stepNumber: 4,
      label: "Proposals & Contracts", 
      title: "Proposals & Contracts",
      subtitle: "Estimations, price breakdowns & legal sign-off", 
      description: "Estimations, price breakdowns & legal sign-off", 
      state: "upcoming",
      href: "/proposals" 
    },
    { 
      id: "projects",
      stepNumber: 5,
      label: "Projects, POs & Billing", 
      title: "Projects, POs & Billing",
      subtitle: "Milestones, progress billing & ZATCA invoices", 
      description: "Milestones, progress billing & ZATCA invoices", 
      state: "upcoming",
      href: "/projects" 
    }
  ];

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
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Sales & CRM", href: "/clients" }, { label: "Clients & Vendors" }]} />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <Building2 className="text-brand-purple" size={26} />
            Clients & Corporate Vendors
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Master repository for corporate business relationships, contract values, design scope, and operational audit trail.
          </p>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-3 shrink-0">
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

      {/* Persistent 5-Step Workflow Stepper */}
      <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Commercial CRM & Partner Lifecycle
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              SOCPA & ZATCA Compliant
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Step 2 of 5: Partner Directory
          </span>
        </div>
        <WorkflowStepper steps={crmLifecycleSteps} />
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
      <div className="bg-white rounded-2xl border border-brand-border p-4 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row gap-4 items-center justify-between">
          {/* Live Type-Ahead Search */}
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-text-secondary" size={16} />
            <input 
              type="text" 
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search by Partner Name, Code, CR Number, VAT Number, or Phone..." 
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary placeholder-brand-text-secondary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple"
            />
          </div>

          {/* Status Filter Pills */}
          <div className="flex items-center gap-1.5 shrink-0 bg-slate-100 p-1 rounded-xl">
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
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  statusFilter === tab.id 
                    ? "bg-white text-brand-text-primary shadow-xs" 
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Segmented Type Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto border-t border-slate-100 pt-3">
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
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                selectedType === typeTab.id
                  ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-transparent"
              }`}
            >
              <span>{typeTab.label}</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                selectedType === typeTab.id ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-700"
              }`}>
                {typeTab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Confirmation Banner for Archive/Restore */}
      {actionTarget && (
        <div className="w-full bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2.5 text-amber-900">
            <AlertTriangle size={18} className="shrink-0 text-amber-600" />
            <div className="text-xs font-bold">
              Are you sure you want to {actionTarget.type} partner <span className="font-extrabold text-brand-purple">"{actionTarget.name}"</span>?
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isProcessingAction}
              onClick={() => setActionTarget(null)}
              className="px-3 py-1.5 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isProcessingAction}
              onClick={executeStatusAction}
              className={`px-3.5 py-1.5 text-xs font-bold text-white rounded-lg transition-all ${
                actionTarget.type === "archive" ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {isProcessingAction ? "Processing..." : `Confirm ${actionTarget.type === "archive" ? "Archive" : "Restore"}`}
            </button>
          </div>
        </div>
      )}

      {/* Enterprise Partner Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/70 border-b border-brand-border text-[11px] font-bold text-brand-text-secondary uppercase tracking-wider">
                <th className="px-6 py-4 font-bold">Partner Code</th>
                <th className="px-6 py-4 font-bold">Business Entity Name</th>
                <th className="px-6 py-4 font-bold">Type</th>
                <th className="px-6 py-4 font-bold">CR & VAT Number</th>
                <th className="px-6 py-4 font-bold">Contracts & Projects</th>
                <th className="px-6 py-4 font-bold">Portfolio Value</th>
                <th className="px-6 py-4 font-bold">Status</th>
                <th className="px-6 py-4 font-bold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border text-xs">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-bold text-brand-text-secondary">
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
                      Querying partner registry...
                    </div>
                  </td>
                </tr>
              ) : paginatedClients.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-xs font-semibold text-brand-text-secondary italic">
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
                    <tr key={client.id} className="hover:bg-slate-50/60 transition-colors">
                      {/* Code Monospace Badge */}
                      <td className="px-6 py-4">
                        <Link 
                          to={`/clients/${client.id}`} 
                          className="font-mono text-xs font-black text-brand-purple hover:underline inline-flex items-center gap-1 bg-indigo-50/60 border border-indigo-100 px-2 py-0.5 rounded-md"
                        >
                          <Hash size={12} className="text-brand-purple/60" />
                          {client.code}
                        </Link>
                      </td>

                      {/* Business Entity Name */}
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0 font-bold text-xs uppercase">
                            {client.name.substring(0, 2)}
                          </div>
                          <div>
                            <Link 
                              to={`/clients/${client.id}`}
                              className="font-extrabold text-brand-text-primary hover:text-brand-purple transition-colors block text-xs"
                            >
                              {client.name}
                            </Link>
                            <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                              {client.email && (
                                <span className="flex items-center gap-1">
                                  <Mail size={11} className="text-slate-400" />
                                  <span className="truncate max-w-[130px]">{client.email}</span>
                                </span>
                              )}
                              {client.phone && (
                                <span className="flex items-center gap-1">
                                  <Phone size={11} className="text-slate-400" />
                                  <span>{client.phone}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Type Badge */}
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                          client.type === "CLIENT"
                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                            : client.type === "VENDOR"
                            ? "bg-slate-100 text-slate-700 border-slate-300"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}>
                          {client.type}
                        </span>
                      </td>

                      {/* CR & VAT */}
                      <td className="px-6 py-4 font-mono text-[11px]">
                        <div>CR: <span className="font-bold text-slate-800">{client.crNumber || "—"}</span></div>
                        <div className="text-slate-500">VAT: <span className="font-bold text-slate-800">{client.vatNumber || "—"}</span></div>
                      </td>

                      {/* Contracts & Projects */}
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px] border border-slate-200">
                            {contractsCount} Contracts
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px] border border-slate-200">
                            {projectsCount} Projects
                          </span>
                        </div>
                      </td>

                      {/* Portfolio Value (SAR font-mono) */}
                      <td className="px-6 py-4 font-mono font-bold text-xs text-brand-text-primary">
                        {maskFinance 
                          ? "Restricted" 
                          : `SAR ${portfolioSum.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        }
                      </td>

                      {/* Status */}
                      <td className="px-6 py-4">
                        <StatusBadge 
                          status={client.status || "ACTIVE"}
                          variant={client.status === "ACTIVE" ? "success" : "neutral"}
                        />
                      </td>

                      {/* Actions */}
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link 
                            to={`/clients/${client.id}`}
                            className="px-2.5 py-1 text-xs font-bold text-brand-purple bg-indigo-50/70 hover:bg-indigo-100 rounded-lg transition-colors border border-indigo-100"
                            title="View Dossier"
                          >
                            Dossier
                          </Link>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => navigate(`/clients/${client.id}?addContact=true`)}
                                className="p-1.5 text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded-lg transition-colors"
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
                                  className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                                  title="Archive Partner"
                                >
                                  <Archive size={14} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setActionTarget({ id: client.id, name: client.name, type: "restore" })}
                                  className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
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
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-6 py-4 border-t border-brand-border bg-slate-50/50">
          <div className="text-xs text-brand-text-secondary font-medium">
            Showing <span className="font-bold text-brand-text-primary">{filteredClients.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}</span> to{" "}
            <span className="font-bold text-brand-text-primary">{Math.min(currentPage * pageSize, filteredClients.length)}</span> of{" "}
            <span className="font-bold text-brand-text-primary">{filteredClients.length}</span> partners
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              className="p-1.5 border border-brand-border rounded-lg text-slate-600 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-xs font-bold text-slate-700 px-2">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              className="p-1.5 border border-brand-border rounded-lg text-slate-600 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
