import Login from "./components/Login";
import React, { useState, useEffect, useRef, Suspense, useCallback } from "react";
import { BrowserRouter, Routes, Route, Link, useLocation, useNavigate } from "react-router-dom";
import { isTokenExpired, clearAuthStorage } from "./lib/authUtils";
import { 
  LayoutDashboard, Users, FileText, Briefcase, FileCode2, HardHat, 
  History, DollarSign, Clock, Bot, Sparkles, Send, Loader2, ArrowRight,
  Truck, ShoppingBag, ShieldCheck, Search, Bell, Settings, Package, FileCode, FolderOpen,
  AlertTriangle, CheckCircle2, XCircle, AlertCircle, TrendingUp, BarChart3, Check, FileSpreadsheet, Menu, X,
  Building2, UserCog, Banknote, Receipt, Globe, LogOut, ChevronRight
} from "lucide-react";
import clsx from "clsx";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "./lib/dateUtils";
import NotificationsPanel from "./components/NotificationsPanel";
import { LanguageProvider, useLanguage, formatCurrency } from "./lib/i18n";
import { hasPermission, ROLES } from "./lib/erp-engines";

const ClientsList = React.lazy(() => import("./components/ClientsList"));
const ClientDetail = React.lazy(() => import("./components/ClientDetail"));
const ClientForm = React.lazy(() => import("./components/ClientForm"));
const TransactionDetail = React.lazy(() => import("./components/TransactionDetail"));
const TransactionsList = React.lazy(() => import("./components/TransactionsList"));
const TransactionNew = React.lazy(() => import("./components/TransactionNew"));

const RfqList = React.lazy(() => import("./components/RfqList"));
const RfqDetail = React.lazy(() => import("./components/RfqDetail"));
const RfqTransaction = React.lazy(() => import("./components/RfqTransaction"));
const RfqForm = React.lazy(() => import("./components/RfqForm"));
const ProposalsList = React.lazy(() => import("./components/ProposalsList"));
const ProposalDetail = React.lazy(() => import("./components/ProposalDetail"));
const ProposalForm = React.lazy(() => import("./components/ProposalForm"));
const RfqReview = React.lazy(() => import("./components/RfqReview"));
const RfqAssignment = React.lazy(() => import("./components/RfqAssignment"));
const RfqSourcing = React.lazy(() => import("./components/RfqSourcing"));
const RfqChat = React.lazy(() => import("./components/RfqChat"));
const RfqCreateProposal = React.lazy(() => import("./components/RfqCreateProposal"));
const ContractsList = React.lazy(() => import("./components/ContractsList"));
const ContractDetail = React.lazy(() => import("./components/ContractDetail"));
const ContractForm = React.lazy(() => import("./components/ContractForm"));
const ProjectsList = React.lazy(() => import("./components/ProjectsList"));
const ProjectsDashboard = React.lazy(() => import("./components/projects/ProjectsDashboard"));
const ProjectDetail = React.lazy(() => import("./components/ProjectDetail"));
const ProjectForm = React.lazy(() => import("./components/ProjectForm"));
const FinanceDashboard = React.lazy(() => import("./components/FinanceDashboard"));
const InvoiceRequests = React.lazy(() => import("./components/InvoiceRequests"));
const InvoiceForm = React.lazy(() => import("./components/InvoiceForm"));
const InvoiceDetail = React.lazy(() => import("./components/InvoiceDetail"));
const AuditLogs = React.lazy(() => import("./components/AuditLogs"));
const ManpowerModule = React.lazy(() => import("./components/ManpowerModule"));
const FleetModule = React.lazy(() => import("./components/FleetModule"));
const ProcurementModule = React.lazy(() => import("./components/ProcurementModule"));

const PayrollModule = React.lazy(() => import("./components/PayrollModule"));
const MaterialsModule = React.lazy(() => import("./components/MaterialsModule"));
const DocumentsModule = React.lazy(() => import("./components/DocumentsModule"));
const ReportsModule = React.lazy(() => import("./components/ReportsModule"));
const AdminModule = React.lazy(() => import("./components/AdminModule"));
const AiCopilotModule = React.lazy(() => import("./components/AiCopilotModule"));
const UserDashboardPage = React.lazy(() => import("./components/UserDashboardPage"));
const ExecutiveDashboard = React.lazy(() => import("./components/ExecutiveDashboard"));

// New Commercial Flow Pages
const ProposalApproval = React.lazy(() => import("./components/ProposalApproval"));
const ProposalSubmission = React.lazy(() => import("./components/ProposalSubmission"));
const ProposalConvertToContract = React.lazy(() => import("./components/ProposalConvertToContract"));
const ProposalFollowUp = React.lazy(() => import("./components/ProposalFollowUp"));
const ProposalRevision = React.lazy(() => import("./components/ProposalRevision"));
const ProposalVersionHistory = React.lazy(() => import("./components/ProposalVersionHistory"));
const ContractApproval = React.lazy(() => import("./components/ContractApproval"));
const ContractActivate = React.lazy(() => import("./components/ContractActivate"));
const ContractScopeRouting = React.lazy(() => import("./components/ContractScopeRouting"));

const ENTERPRISE_ROLES = ROLES;

const ERP_QUICK_MODULES = [
  { name: "Clients & CRM", path: "/clients?type=CLIENT", category: "CRM", keywords: ["client", "customer", "partner", "crm"] },
  { name: "Vendors & Suppliers", path: "/clients?type=VENDOR", category: "CRM", keywords: ["vendor", "supplier", "subcontractor"] },
  { name: "Enquiries & RFQs", path: "/rfqs", category: "Enquiries", keywords: ["rfq", "enquiry", "inquiry", "sourcing", "leads"] },
  { name: "Proposals Matrix", path: "/proposals", category: "Commercial", keywords: ["proposal", "bid", "tender", "commercial"] },
  { name: "Enterprise Quotes", path: "/transactions", category: "Commercial", keywords: ["quote", "quotation", "transaction", "pricing", "boq"] },
  { name: "Contracts & Scope", path: "/contracts", category: "Commercial", keywords: ["contract", "agreement", "scope", "routing"] },
  { name: "Projects Control", path: "/projects", category: "Operations", keywords: ["project", "site", "wbs", "milestone", "cost"] },
  { name: "Manpower Logistics", path: "/manpower", category: "Operations", keywords: ["manpower", "worker", "mobilization", "timesheet", "deployment"] },
  { name: "Heavy Fleet Logistics", path: "/fleet", category: "Operations", keywords: ["fleet", "machinery", "equipment", "fuel", "maintenance"] },
  { name: "Procurement & POs", path: "/procurement", category: "Supply Chain", keywords: ["procurement", "po", "purchase order", "grn", "matching"] },
  { name: "Materials & Stock", path: "/materials", category: "Supply Chain", keywords: ["material", "stock", "warehouse", "inventory"] },
  { name: "Payroll & Compensation", path: "/payroll", category: "Finance", keywords: ["payroll", "salary", "compensation", "wps", "batch"] },
  { name: "Billing Requests", path: "/invoice-requests", category: "Finance", keywords: ["billing", "invoice request", "claim", "milestone claim"] },
  { name: "Finance & ZATCA Invoices", path: "/finance", category: "Finance", keywords: ["finance", "invoice", "vat", "zatca", "tax", "journal", "general ledger"] },
  { name: "Scope Documents", path: "/documents", category: "System", keywords: ["document", "file", "attachment", "drawing"] },
  { name: "Executive Reports", path: "/reports", category: "System", keywords: ["report", "analytics", "kpi", "export"] },
  { name: "SOCPA Audit Trail", path: "/audit", category: "System", keywords: ["audit", "log", "trail", "socpa", "compliance"] },
  { name: "Master Admin Console", path: "/admin", category: "System", keywords: ["admin", "users", "settings", "roles", "backup"] },
  { name: "ERP AI Copilot", path: "/ai-copilot", category: "System", keywords: ["ai", "copilot", "assistant", "advisor"] }
];

const VALUE_CHAIN_STAGES = [
  { num: 1, label: "1. CRM & Partners", path: "/clients", match: (p: string) => p.startsWith("/clients") },
  { num: 2, label: "2. Enquiries & Sourcing", path: "/rfqs", match: (p: string) => p.startsWith("/rfqs") },
  { num: 3, label: "3. Costing & Proposals", path: "/proposals", match: (p: string) => p.startsWith("/proposals") || p.startsWith("/transactions") },
  { num: 4, label: "4. Contracts & Scope", path: "/contracts", match: (p: string) => p.startsWith("/contracts") },
  { num: 5, label: "5. Execution (Projects, Manpower & Fleet)", path: "/projects", match: (p: string) => p.startsWith("/projects") || p.startsWith("/manpower") || p.startsWith("/fleet") || p.startsWith("/materials") || p.startsWith("/payroll") },
  { num: 6, label: "6. Procurement, Billing, ZATCA & GL", path: "/finance", match: (p: string) => p.startsWith("/finance") || p.startsWith("/procurement") || p.startsWith("/invoice-requests") || p.includes("zatca") },
];

interface SidebarProps {
  onLogout?: () => void;
  role: string;
  onRoleChange?: (newRole: string) => void;
  isMobileMenuOpen?: boolean;
  setIsMobileMenuOpen?: (isOpen: boolean) => void;
}

function Sidebar({ role, isMobileMenuOpen, setIsMobileMenuOpen, onLogout, onRoleChange }: SidebarProps) {
  const location = useLocation();
  const { t, isRtl } = useLanguage();
  const isExecutiveAllowed = ["Admin", "System Admin", "MD / Executive Director", "Finance Manager"].some(
    r => r.toUpperCase() === role.trim().toUpperCase()
  );
  
  const rawNavGroups = [
    {
      label: t("nav.overview", "Overview"),
      items: [
        ...(isExecutiveAllowed ? [{ name: t("nav.executive_dashboard", "Executive Dashboard"), path: "/dashboard/executive", icon: LayoutDashboard, module: "dashboard" }] : []),
        { name: t("nav.my_dashboard", "My Dashboard"), path: "/dashboard/my", icon: LayoutDashboard, module: "dashboard" },
      ]
    },
    {
      label: t("nav.sales_crm", "Sales & CRM"),
      items: [
        { name: t("nav.clients", "Clients"), path: "/clients?type=CLIENT", icon: Users, module: "crm" },
        { name: t("nav.vendors", "Vendors"), path: "/clients?type=VENDOR", icon: Building2, module: "crm" },
        { name: t("nav.rfqs", "Enquiries & RFQs"), path: "/rfqs", icon: FileText, module: "rfqs" },
        { name: t("nav.proposals", "Proposals Matrix"), path: "/proposals", icon: FileCode2, module: "proposals" },
        { name: t("nav.contracts", "Contracts & Scope"), path: "/contracts", icon: Briefcase, module: "contracts" },
        { name: t("nav.transactions", "Enterprise Quotes"), path: "/transactions", icon: Receipt, module: "transactions" },
      ]
    },
    {
      label: t("nav.operations", "Operations & Logistics"),
      items: [
        { name: t("nav.projects", "Projects Control"), path: "/projects", icon: HardHat, module: "projects" },
        { name: t("nav.manpower", "Manpower Logistics"), path: "/manpower", icon: UserCog, module: "manpower" },
        { name: t("nav.fleet", "Heavy Fleet Logistics"), path: "/fleet", icon: Truck, module: "fleet" },
        { name: t("nav.procurement", "Procurement POs"), path: "/procurement", icon: ShoppingBag, module: "procurement" },
        { name: t("nav.materials", "Materials & Stock"), path: "/materials", icon: Package, module: "materials" },
      ]
    },
    {
      label: t("nav.finance", "Finance & Compliance"),
      items: [
        { name: t("nav.payroll", "Payroll & Comp"), path: "/payroll", icon: Banknote, module: "payroll" },
        { name: t("nav.finance_invoices", "Finance & Invoices"), path: "/finance", icon: DollarSign, module: "finance" },
        { name: "Billing Requests", path: "/invoice-requests", icon: Receipt, module: "finance" },
        { name: t("nav.zatca", "ZATCA EGS Compliance"), path: "/admin/zatca", icon: ShieldCheck, module: "admin" },
      ]
    },
    {
      label: t("nav.system", "System & Admin"),
      items: [
        { name: t("nav.documents", "Scope Documents"), path: "/documents", icon: FolderOpen, module: "documents" },
        { name: t("nav.reports", "System Reports"), path: "/reports", icon: History, module: "reports" },
        { name: t("nav.admin", "Master Admin Console"), path: "/admin", icon: Settings, module: "admin" },
        { name: "SOCPA Audit Trail", path: "/audit", icon: History, module: "admin" },
        { name: t("nav.ai_copilot", "ERP AI Copilot"), path: "/ai-copilot", icon: Bot, module: "ai" },
      ]
    }
  ];

  const navGroups = rawNavGroups
    .map(group => ({
      ...group,
      items: group.items.filter(item => hasPermission(role, item.module, "read"))
    }))
    .filter(group => group.items.length > 0);

  const currentFullUrl = location.pathname + location.search;

  return (
    <>
      {/* Mobile overlay */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-slate-900/50 z-20 md:hidden"
          onClick={() => setIsMobileMenuOpen?.(false)}
        />
      )}
      <div className={clsx(
        "w-64 bg-white h-screen flex flex-col shrink-0 shadow-xs z-30 transition-transform duration-300 ease-in-out",
        isRtl ? "border-l border-brand-border" : "border-r border-brand-border",
        "fixed md:relative inset-y-0",
        isRtl ? "right-0" : "left-0",
        isMobileMenuOpen 
          ? "translate-x-0" 
          : isRtl ? "translate-x-full md:translate-x-0" : "-translate-x-full md:translate-x-0"
      )}>
        <div className="p-4 border-b border-brand-border flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-brand-purple rounded-lg flex items-center justify-center text-white shadow-sm shadow-indigo-200 shrink-0">
              <Briefcase size={16} />
            </div>
            <span className="tracking-tight font-extrabold text-brand-text-primary text-base">GCM Smart ERP</span>
          </Link>
          <button 
            className="md:hidden text-brand-text-secondary hover:text-brand-text-primary"
            onClick={() => setIsMobileMenuOpen?.(false)}
          >
            <X size={20} />
          </button>
        </div>
        
        {/* Active Role Card & Dropdown Switcher */}
        <div className="p-3 border-b border-brand-border bg-slate-50/80">
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-brand-purple" />
              <p className="text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">{t("common.active_role", "Active Role")}</p>
            </div>
            <span className="text-[9px] font-mono font-bold bg-indigo-100 text-brand-purple px-1.5 py-0.5 rounded">RBAC</span>
          </div>
          <select
            value={role}
            onChange={(e) => onRoleChange?.(e.target.value)}
            className="w-full text-xs font-bold text-brand-text-primary bg-white border border-brand-border rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple cursor-pointer shadow-xs"
          >
            {ENTERPRISE_ROLES.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-6">
          {navGroups.map((group, groupIdx) => (
            <div key={groupIdx} className="space-y-1.5">
              <p className="px-2 text-[9px] font-extrabold text-brand-text-secondary uppercase tracking-wider mb-2">
                {group.label}
              </p>
              {group.items.map((item) => {
                const isActive = item.path.includes("?") 
                  ? currentFullUrl === item.path 
                  : (location.pathname === item.path || (location.pathname.startsWith(item.path + "/") && !item.path.includes("?"))) || (location.pathname === '/' && item.path === '/dashboard/executive');

                return (
                  <Link 
                    key={item.path} 
                    to={item.path}
                    onClick={() => setIsMobileMenuOpen?.(false)}
                    className={clsx(
                      "flex items-center gap-3 px-3 py-2 rounded-xl font-bold text-xs transition-all duration-200",
                      isActive 
                        ? "bg-indigo-50 text-brand-purple shadow-xs border border-indigo-100" 
                        : "text-brand-text-secondary hover:bg-slate-50 hover:text-brand-text-primary"
                    )}
                  >
                    <item.icon size={15} className={clsx(isActive ? "text-brand-purple" : "text-brand-text-secondary")} />
                    <span>{item.name}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Sidebar Footer Sign Out Button */}
        <div className="p-3 border-t border-brand-border bg-white shrink-0">
          <button
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors cursor-pointer"
          >
            <LogOut size={15} />
            <span>{t("common.sign_out", "Sign Out")}</span>
          </button>
        </div>
      </div>
    </>
  );
}

interface LayoutProps {
  onLogout?: () => void;
  children: React.ReactNode;
  role: string;
  onRoleChange?: (newRole: string) => void;
  user?: any;
}

function Layout({ children, role, user, onLogout, onRoleChange }: LayoutProps) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { language, toggleLanguage, isRtl, t } = useLanguage();

  useEffect(() => {
    setIsMobileMenuOpen(false);
    setIsSearchOpen(false);
    setSearchQuery("");
  }, [location.pathname]);

  // Click outside listener for search dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filteredModules = searchQuery.trim() === "" 
    ? [] 
    : ERP_QUICK_MODULES.filter(m => {
        const q = searchQuery.toLowerCase();
        return m.name.toLowerCase().includes(q) || 
               m.category.toLowerCase().includes(q) || 
               m.keywords.some(k => k.toLowerCase().includes(q));
      });

  const handleSearchSelect = (path: string) => {
    navigate(path);
    setIsSearchOpen(false);
    setSearchQuery("");
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && filteredModules.length > 0) {
      handleSearchSelect(filteredModules[0].path);
    } else if (e.key === "Escape") {
      setIsSearchOpen(false);
    }
  };

  const displayName = user?.name || "System User";
  const displayEmail = user?.email || "user@gcm.com";
  const initials = displayName
    .split(" ")
    .map((n: string) => n[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase() || "US";

  return (
    <div className="flex h-screen bg-brand-bg text-brand-text-primary font-sans overflow-hidden" dir={isRtl ? "rtl" : "ltr"}>
      <Sidebar 
        role={role} 
        onLogout={onLogout} 
        onRoleChange={onRoleChange}
        isMobileMenuOpen={isMobileMenuOpen} 
        setIsMobileMenuOpen={setIsMobileMenuOpen} 
      />
      
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Professional Top Header */}
        <header className="h-16 border-b border-brand-border bg-white px-4 md:px-8 flex items-center justify-between shrink-0 shadow-xs z-20">
          <div className="flex items-center gap-3 w-full md:w-96 relative" ref={searchRef}>
            <button 
              className="md:hidden p-2 -ml-2 text-brand-text-secondary hover:text-brand-text-primary rounded-lg hover:bg-slate-50 transition-colors"
              onClick={() => setIsMobileMenuOpen(true)}
            >
              <Menu size={20} />
            </button>
            <div className="relative w-full">
              <Search size={16} className={clsx("absolute top-1/2 -translate-y-1/2 text-brand-text-secondary", isRtl ? "right-3.5" : "left-3.5")} />
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setIsSearchOpen(true);
                }}
                onFocus={() => setIsSearchOpen(true)}
                onKeyDown={handleSearchKeyDown}
                placeholder={t("common.search", "Global ERP Search (RFQs, clients, POs, projects...)")} 
                className={clsx(
                  "w-full py-2 bg-slate-50 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary placeholder-brand-text-secondary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple transition-all",
                  isRtl ? "pr-10 pl-4" : "pl-10 pr-4"
                )}
              />

              {/* Instant Quick-Jump Search Results Dropdown */}
              {isSearchOpen && searchQuery.trim() !== "" && (
                <div className="absolute top-full mt-1.5 left-0 w-full md:w-[420px] bg-white border border-brand-border rounded-xl shadow-xl z-50 overflow-hidden animate-fade-in">
                  <div className="p-2 border-b border-slate-100 flex items-center justify-between bg-slate-50 text-[11px] font-bold text-slate-500">
                    <span>Quick Jump ({filteredModules.length} found)</span>
                    <span className="text-[10px] text-slate-400">Press Enter to Jump</span>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {filteredModules.length > 0 ? (
                      filteredModules.map((item) => (
                        <button
                          key={item.path}
                          onClick={() => handleSearchSelect(item.path)}
                          className="w-full px-3.5 py-2.5 text-left flex items-center justify-between hover:bg-indigo-50/60 transition-colors group cursor-pointer"
                        >
                          <div>
                            <p className="text-xs font-bold text-slate-900 group-hover:text-brand-purple">{item.name}</p>
                            <p className="text-[10px] text-slate-400">{item.path}</p>
                          </div>
                          <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-600 group-hover:bg-indigo-100 group-hover:text-brand-purple">
                            {item.category}
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="p-4 text-center text-xs text-slate-400">
                        No ERP modules found matching "{searchQuery}"
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-2 md:gap-4 shrink-0">
            {/* Arabic / English Language Toggle */}
            <button
              onClick={toggleLanguage}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-brand-border bg-slate-50 hover:bg-slate-100 text-brand-text-primary text-xs font-bold transition-all shadow-xs cursor-pointer"
              title={language === "en" ? "التبديل إلى اللغة العربية" : "Switch to English"}
            >
              <Globe size={15} className="text-brand-purple" />
              <span>{language === "en" ? "العربية" : "English"}</span>
            </button>

            <NotificationsPanel />

            {/* Profile context & Sign Out */}
            <div className={clsx("flex items-center gap-2.5", isRtl ? "border-r border-brand-border pr-2 md:pr-4" : "border-l border-brand-border pl-2 md:pl-4")}>
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple font-bold text-xs shrink-0 shadow-xs">
                {initials}
              </div>
              <div className="hidden sm:block">
                <span className="text-xs font-bold text-brand-text-primary block">{displayName}</span>
                <span className="text-[10px] text-brand-text-secondary font-semibold block">{displayEmail}</span>
              </div>
              <button
                onClick={onLogout}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50/50 hover:bg-rose-50 text-rose-600 text-xs font-bold transition-all shadow-xs cursor-pointer ml-1"
                title="Sign Out of GCM Smart ERP"
              >
                <LogOut size={14} />
                <span className="hidden md:inline">Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        {/* Enterprise Value-Chain Process Ribbon */}
        <div className="w-full bg-white border-b border-brand-border px-4 md:px-8 py-2 overflow-x-auto shrink-0 shadow-xs z-10">
          <div className="flex items-center min-w-max gap-1.5 text-xs">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1.5 hidden xl:inline">
              Value Chain:
            </span>
            {VALUE_CHAIN_STAGES.map((stage, idx) => {
              const isCurrent = stage.match(location.pathname);
              return (
                <React.Fragment key={stage.num}>
                  <button
                    onClick={() => navigate(stage.path)}
                    className={clsx(
                      "flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-xs transition-all cursor-pointer",
                      isCurrent
                        ? "bg-brand-purple text-white shadow-xs"
                        : "bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200"
                    )}
                  >
                    <span className={clsx(
                      "w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-extrabold shrink-0",
                      isCurrent ? "bg-white/25 text-white" : "bg-slate-200 text-slate-700"
                    )}>
                      {stage.num}
                    </span>
                    <span>{stage.label}</span>
                  </button>
                  {idx < VALUE_CHAIN_STAGES.length - 1 && (
                    <span className="text-slate-300 font-bold select-none px-0.5">→</span>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Content area */}
        <main className="flex-1 overflow-y-auto p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}

function DashboardSelector({ role }: { role: string }) {
  const normRole = role.trim().toUpperCase();
  const isExecutiveAllowed = ["Admin", "System Admin", "MD / Executive Director", "Finance Manager"].some(
    r => r.toUpperCase() === normRole
  );

  if (isExecutiveAllowed) {
    return <ExecutiveDashboard role={role} />;
  } else {
    return <UserDashboardPage role={role} />;
  }
}

// Global initialization: configure axios Authorization header immediately on script load
const existingToken = localStorage.getItem("gcm_token");
if (existingToken && !isTokenExpired(existingToken)) {
  axios.defaults.headers.common["Authorization"] = `Bearer ${existingToken}`;
}

// Global Axios Request Interceptor ensures every single API call includes active token and simulated role
axios.interceptors.request.use((config) => {
  const activeToken = localStorage.getItem("gcm_token");
  if (activeToken) {
    if (isTokenExpired(activeToken)) {
      clearAuthStorage();
      delete axios.defaults.headers.common["Authorization"];
      window.dispatchEvent(new CustomEvent("gcm:auth_logout"));
      return Promise.reject(new Error("Session expired"));
    }
    if (config.headers) {
      config.headers.set("Authorization", `Bearer ${activeToken}`);
      const activeRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole");
      if (activeRole && !config.headers.get("x-user-role")) {
        config.headers.set("x-user-role", activeRole);
      }
    }
  }
  return config;
});

// Global Axios Response Interceptor catches 401s and triggers logout
axios.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && (error.response.status === 401 || (error.response.status === 403 && error.response.data?.code === "TOKEN_EXPIRED"))) {
      window.dispatchEvent(new CustomEvent("gcm:auth_logout"));
    }
    return Promise.reject(error);
  }
);

export default function App() {
  const [token, setToken] = useState<string | null>(() => {
    const t = localStorage.getItem("gcm_token");
    if (isTokenExpired(t)) {
      clearAuthStorage();
      return null;
    }
    return t;
  });

  const [user, setUser] = useState<any>(() => {
    const t = localStorage.getItem("gcm_token");
    if (isTokenExpired(t)) {
      return null;
    }
    const u = localStorage.getItem("gcm_user");
    return u ? JSON.parse(u) : null;
  });

  const [role, setRole] = useState<string>(() => {
    return localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";
  });

  const handleLogout = useCallback(() => {
    clearAuthStorage();
    delete axios.defaults.headers.common["Authorization"];
    setToken(null);
    setUser(null);
  }, []);

  const handleRoleChange = useCallback((newRole: string) => {
    localStorage.setItem("gcm_user_role", newRole);
    localStorage.setItem("activeRole", newRole);
    setRole(newRole);
    const u = localStorage.getItem("gcm_user");
    if (u) {
      try {
        const parsed = JSON.parse(u);
        parsed.role = newRole;
        localStorage.setItem("gcm_user", JSON.stringify(parsed));
        setUser(parsed);
      } catch (err) {
        // ignore
      }
    }
    window.dispatchEvent(new CustomEvent("gcm:role_changed", { detail: newRole }));
  }, []);

  const handleLogin = (newToken: string, newUser: any) => {
    const assignedRole = newUser.role || "Admin";
    localStorage.setItem("gcm_token", newToken);
    localStorage.setItem("gcm_user", JSON.stringify(newUser));
    localStorage.setItem("gcm_user_role", assignedRole);
    localStorage.setItem("activeRole", assignedRole);
    axios.defaults.headers.common["Authorization"] = `Bearer ${newToken}`;
    setToken(newToken);
    setUser(newUser);
    setRole(assignedRole);
  };

  useEffect(() => {
    if (token) {
      if (isTokenExpired(token)) {
        handleLogout();
        return;
      }
      axios.defaults.headers.common["Authorization"] = `Bearer ${token}`;
      localStorage.setItem("gcm_user_role", role);
      localStorage.setItem("activeRole", role);
    } else {
      delete axios.defaults.headers.common["Authorization"];
    }

    const onAuthLogout = () => {
      handleLogout();
    };
    window.addEventListener("gcm:auth_logout", onAuthLogout);

    const onRoleChangedEvent = (e: any) => {
      if (e.detail && typeof e.detail === "string") {
        setRole(e.detail);
      }
    };
    window.addEventListener("gcm:role_changed", onRoleChangedEvent);

    return () => {
      window.removeEventListener("gcm:auth_logout", onAuthLogout);
      window.removeEventListener("gcm:role_changed", onRoleChangedEvent);
    };
  }, [token, role, handleLogout]);

  if (!token || !user) {
    return <Login onLogin={handleLogin} />;
  }

  return (
    <LanguageProvider>
      <BrowserRouter>
        <Layout role={role} user={user} onLogout={handleLogout} onRoleChange={handleRoleChange}>
        <Suspense fallback={<div className="flex items-center justify-center h-screen"><span className="text-sm text-slate-500">Loading...</span></div>}>
          <Routes>
          <Route path="/" element={<DashboardSelector role={role} />} />
          
          {/* Dashboard Module */}
          <Route path="dashboard">
            <Route index element={<DashboardSelector role={role} />} />
            <Route path="executive" element={<ExecutiveDashboard role={role} />} />
            <Route path="my" element={<UserDashboardPage role={role} />} />
            <Route path="tasks" element={<UserDashboardPage role={role} activeTab="tasks" />} />
            <Route path="alerts" element={<UserDashboardPage role={role} activeTab="alerts" />} />
          </Route>
          
          {/* CRM & Clients Module */}
          <Route path="clients">
            <Route index element={<ClientsList />} />
            <Route path="new" element={<ClientForm />} />
            <Route path=":id" element={<ClientDetail />} />
            <Route path=":id/edit" element={<ClientForm isEdit />} />
          </Route>
          
          {/* RFQ / Sourcing Module */}
          <Route path="rfqs">
            <Route index element={<RfqList />} />
            <Route path="new" element={<RfqForm />} />
            <Route path=":id">
              <Route index element={<RfqDetail />} />
              <Route path="edit" element={<RfqForm isEdit />} />
              <Route path="sourcing" element={<RfqSourcing />} />
              <Route path="transaction" element={<RfqTransaction />} />
              <Route path="chat" element={<RfqChat />} />
              <Route path="review" element={<RfqReview />} />
              <Route path="assignment" element={<RfqAssignment />} />
              <Route path="create-proposal" element={<RfqCreateProposal />} />
            </Route>
          </Route>
          
          {/* Proposals Module */}
          <Route path="proposals">
            <Route index element={<ProposalsList />} />
            <Route path="new" element={<ProposalForm />} />
            <Route path=":id">
              <Route index element={<ProposalDetail />} />
              <Route path="edit" element={<ProposalForm isEdit />} />
              <Route path="transaction" element={<RfqTransaction />} />
              <Route path="approval" element={<ProposalApproval role={role} />} />
              <Route path="submission" element={<ProposalSubmission role={role} />} />
              <Route path="follow-up" element={<ProposalFollowUp />} />
              <Route path="revision" element={<ProposalRevision />} />
              <Route path="version-history" element={<ProposalVersionHistory />} />
              <Route path="convert-to-contract" element={<ProposalConvertToContract role={role} />} />
            </Route>
          </Route>
          
          {/* Transactions Module */}
          <Route path="transactions">
            <Route index element={<TransactionsList />} />
            <Route path="new" element={<TransactionNew />} />
            <Route path=":id" element={<TransactionDetail />} />
          </Route>
          
          {/* Contracts Module */}
          <Route path="contracts">
            <Route index element={<ContractsList />} />
            <Route path="new" element={<ContractForm />} />
            <Route path=":id">
              <Route index element={<ContractDetail />} />
              <Route path="edit" element={<ContractForm isEdit />} />
              <Route path="approval" element={<ContractApproval role={role} />} />
              <Route path="activate" element={<ContractActivate role={role} />} />
              <Route path="scope-routing" element={<ContractScopeRouting role={role} />} />
            </Route>
          </Route>
          
          {/* Projects Module */}
          <Route path="projects">
            <Route index element={<ProjectsDashboard />} />
            <Route path="list" element={<ProjectsList />} />
            <Route path="new" element={<ProjectForm />} />
            <Route path=":id/edit" element={<ProjectForm isEdit />} />
            <Route path=":id/*" element={<ProjectDetail />} />
          </Route>
          
          {/* Operational Logistics & Resource Modules */}
          
          <Route path="manpower/*" element={<ManpowerModule />} />
          <Route path="payroll" element={<PayrollModule />} />
          <Route path="payroll/*" element={<PayrollModule />} />
          <Route path="fleet" element={<FleetModule />} />
          <Route path="fleet/*" element={<FleetModule />} />
          <Route path="procurement" element={<ProcurementModule />} />
          <Route path="procurement/*" element={<ProcurementModule />} />
          <Route path="materials" element={<MaterialsModule />} />
          <Route path="materials/*" element={<MaterialsModule />} />
          
          {/* Document & Report Centers */}
          <Route path="documents" element={<DocumentsModule />} />
          <Route path="reports" element={<ReportsModule />} />
          
          {/* Administration & AI Copilot */}
          <Route path="admin" element={<AdminModule />} />
          <Route path="admin/*" element={<AdminModule />} />
          <Route path="ai-copilot" element={<AiCopilotModule />} />
          <Route path="audit" element={<AuditLogs />} />
 
          {/* Finance & Invoices Module */}
          <Route path="invoice-requests" element={<InvoiceRequests />} />
          <Route path="finance">
            <Route index element={<FinanceDashboard />} />
            <Route path="invoice-ready" element={<FinanceDashboard defaultTab="invoice_ready" />} />
            <Route path="invoices/new" element={<InvoiceForm />} />
            <Route path="invoices/:id" element={<InvoiceDetail />} />
            <Route path="invoices/:id/payment" element={<InvoiceDetail />} />
            <Route path="supplier-invoices/:id" element={<FinanceDashboard defaultTab="supplier_invoices" />} />
            <Route path="reports" element={<FinanceDashboard defaultTab="reports" />} />
          </Route>
        </Routes>
        </Suspense>
      </Layout>
    </BrowserRouter>
  </LanguageProvider>
  );
}
