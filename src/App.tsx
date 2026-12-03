import Login from "./components/Login";
import React, { useState, useEffect, useRef, Suspense, useCallback } from "react";
import { BrowserRouter, Routes, Route, Link, useLocation, useNavigate } from "react-router-dom";
import { isTokenExpired, clearAuthStorage } from "./lib/authUtils";
import { installAuthAxiosInterceptors, shouldHandleAuthLogoutEvent } from "./lib/authSessionOwnership";
import { 
  LayoutDashboard, Users, FileText, Briefcase, FileCode2, HardHat, 
  History, DollarSign, Clock, Bot, Send, Loader2, ArrowRight,
  Truck, ShoppingBag, ShieldCheck, Search, Bell, Settings, Package, FileCode, FolderOpen,
  AlertTriangle, CheckCircle2, XCircle, AlertCircle, TrendingUp, BarChart3, Check, FileSpreadsheet, Menu, X,
  Building2, UserCog, Banknote, Receipt, Globe, LogOut, ChevronRight, CreditCard, UserCheck
} from "lucide-react";
import clsx from "clsx";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "./lib/dateUtils";
import NotificationsPanel from "./components/NotificationsPanel";
import { LanguageProvider, useLanguage, formatCurrency, translateTerm } from "./lib/i18n";
import { hasPermission, canAccessExecutiveDashboard, normalizeRole, shouldMask } from "./lib/erp-engines";
const UserDashboardPage = React.lazy(() => import("./components/UserDashboardPage"));
const ExecutiveDashboard = React.lazy(() => import("./components/ExecutiveDashboard"));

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
const HrPortalModule = React.lazy(() => import("./components/HrPortalModule"));
const TreasuryGovernanceModule = React.lazy(() => import("./components/TreasuryGovernanceModule"));
const MaterialsModule = React.lazy(() => import("./components/MaterialsModule"));
const SalesOrdersModule = React.lazy(() => import("./components/SalesOrdersModule"));
const InventoryHubModule = React.lazy(() => import("./components/InventoryHubModule"));
const PosModule = React.lazy(() => import("./components/PosModule"));
const DocumentsModule = React.lazy(() => import("./components/DocumentsModule"));
const ReportsModule = React.lazy(() => import("./components/ReportsModule"));
const AdminModule = React.lazy(() => import("./components/AdminModule"));
const AiCopilotModule = React.lazy(() => import("./components/AiCopilotModule"));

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

const ERP_QUICK_MODULES: Array<{
  name: string;
  path: string;
  category: string;
  module: string;
  modules?: string[];
  executiveOnly?: boolean;
  keywords: string[];
}> = [
  { name: "Executive Dashboard", path: "/dashboard/executive", category: "Overview", module: "dashboard", executiveOnly: true, keywords: ["executive", "dashboard", "kpi", "overview", "cfo", "md"] },
  { name: "My Dashboard", path: "/dashboard/my", category: "Overview", module: "dashboard", keywords: ["my dashboard", "home", "tasks", "alerts"] },
  { name: "Clients & CRM", path: "/clients?type=CLIENT", category: "CRM", module: "crm", keywords: ["client", "customer", "partner", "crm"] },
  { name: "Vendors & Suppliers", path: "/clients?type=VENDOR", category: "CRM", module: "crm", keywords: ["vendor", "supplier", "subcontractor"] },
  { name: "Enquiries & RFQs", path: "/rfqs", category: "Enquiries", module: "rfqs", keywords: ["rfq", "enquiry", "inquiry", "sourcing", "leads"] },
  { name: "Proposals Matrix", path: "/proposals", category: "Commercial", module: "proposals", keywords: ["proposal", "bid", "tender", "commercial"] },
  { name: "Enterprise Quotes", path: "/transactions", category: "Commercial", module: "transactions", keywords: ["quote", "quotation", "transaction", "pricing", "boq"] },
  { name: "Contracts & Scope", path: "/contracts", category: "Commercial", module: "contracts", keywords: ["contract", "agreement", "scope", "routing"] },
  { name: "Sales Orders & Delivery", path: "/sales", category: "Commercial", module: "rfqs", modules: ["rfqs", "finance"], keywords: ["sales", "order", "delivery note", "dn", "price list", "commission"] },
  { name: "Point of Sale (POS)", path: "/pos", category: "Commercial", module: "finance", modules: ["finance", "rfqs"], keywords: ["pos", "point of sale", "cashier", "receipt", "b2c", "mada", "shift"] },
  { name: "Projects Control", path: "/projects", category: "Operations", module: "projects", keywords: ["project", "site", "wbs", "milestone", "cost"] },
  { name: "Manpower Logistics", path: "/manpower", category: "Operations", module: "manpower", keywords: ["manpower", "worker", "mobilization", "timesheet", "deployment"] },
  { name: "Heavy Fleet Logistics", path: "/fleet", category: "Operations", module: "fleet", keywords: ["fleet", "machinery", "equipment", "fuel", "maintenance"] },
  { name: "Log Equipment Usage", path: "/fleet?tab=usage&action=log", category: "Operations", module: "fleet", keywords: ["log", "usage", "fleet", "hours", "equipment"] },
  { name: "Procurement & POs", path: "/procurement", category: "Supply Chain", module: "procurement", keywords: ["procurement", "po", "purchase order", "grn", "matching"] },
  { name: "Materials & Stock", path: "/materials", category: "Supply Chain", module: "materials", keywords: ["material", "stock", "warehouse", "inventory"] },
  { name: "Warehouses & Valuation", path: "/inventory", category: "Supply Chain", module: "materials", modules: ["materials", "finance", "rfqs"], keywords: ["warehouse", "inventory", "transfer", "cycle count", "wac", "valuation"] },
  { name: "Payroll & Compensation", path: "/payroll", category: "Finance", module: "payroll", keywords: ["payroll", "salary", "compensation", "wps", "batch", "gosi", "eosb"] },
  { name: "HR & Employee Portal", path: "/hr-portal", category: "HR", module: "dashboard", keywords: ["hr", "portal", "leave", "loan", "advance", "eosb", "payslip", "self service"] },
  { name: "Billing Requests", path: "/invoice-requests", category: "Finance", module: "finance", keywords: ["billing", "invoice request", "claim", "milestone claim"] },
  { name: "Finance & ZATCA Invoices", path: "/finance", category: "Finance", module: "finance", keywords: ["finance", "invoice", "vat", "zatca", "tax", "journal", "general ledger"] },
  { name: "Treasury & Fiscal Governance", path: "/treasury", category: "Finance", module: "finance", keywords: ["treasury", "bank", "pdc", "cheque", "cod", "fx", "currency", "fiscal", "budget", "tax"] },
  { name: "ZATCA EGS Compliance", path: "/admin/zatca", category: "Compliance", module: "admin", keywords: ["zatca", "egs", "csid", "fatoora", "clearance", "compliance"] },
  { name: "Scope Documents", path: "/documents", category: "System", module: "documents", keywords: ["document", "file", "attachment", "drawing"] },
  { name: "Executive Reports", path: "/reports", category: "System", module: "reports", keywords: ["report", "analytics", "kpi", "export"] },
  { name: "SOCPA Audit Trail", path: "/audit", category: "System", module: "admin", keywords: ["audit", "log", "trail", "socpa", "compliance"] },
  { name: "Master Admin Console", path: "/admin", category: "System", module: "admin", keywords: ["admin", "users", "settings", "roles", "backup"] },
  { name: "Pipeline Simulator & UAT", path: "/admin/simulator", category: "System", module: "admin", keywords: ["simulator", "pipeline", "uat", "test", "lifecycle", "simulation", "e2e", "yanbu"] },
  { name: "ERP AI Copilot", path: "/ai-copilot", category: "System", module: "ai", keywords: ["ai", "copilot", "assistant", "advisor"] }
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
  const isExecutiveAllowed = canAccessExecutiveDashboard(role);
  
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
        { name: t("nav.sales_orders", "Sales Orders & Delivery"), path: "/sales", icon: ShoppingBag, module: "rfqs", modules: ["rfqs", "finance"] },
        { name: t("nav.pos", "Point of Sale (POS)"), path: "/pos", icon: CreditCard, module: "finance", modules: ["finance", "rfqs"] },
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
        { name: t("nav.inventory_hub", "Warehouses & Valuation"), path: "/inventory", icon: Building2, module: "materials", modules: ["materials", "finance", "rfqs"] },
      ]
    },
    {
      label: t("nav.finance", "Finance & Compliance"),
      items: [
        { name: t("nav.payroll", "Payroll & Comp"), path: "/payroll", icon: Banknote, module: "payroll" },
        { name: t("nav.hr_portal", "HR & Employee Portal"), path: "/hr-portal", icon: UserCheck, module: "dashboard" },
        { name: t("nav.finance_invoices", "Finance & Invoices"), path: "/finance", icon: DollarSign, module: "finance" },
        { name: t("nav.treasury", "Treasury & Fiscal"), path: "/treasury", icon: Banknote, module: "finance" },
        { name: t("nav.billing_requests", "Billing Requests"), path: "/invoice-requests", icon: Receipt, module: "finance" },
        { name: t("nav.zatca", "ZATCA EGS Compliance"), path: "/admin/zatca", icon: ShieldCheck, module: "admin" },
      ]
    },
    {
      label: t("nav.system", "System & Admin"),
      items: [
        { name: t("nav.documents", "Scope Documents"), path: "/documents", icon: FolderOpen, module: "documents" },
        { name: t("nav.reports", "System Reports"), path: "/reports", icon: History, module: "reports" },
        { name: t("nav.admin", "Master Admin Console"), path: "/admin", icon: Settings, module: "admin" },
        { name: t("nav.audit_trail", "SOCPA Audit Trail"), path: "/audit", icon: History, module: "admin" },
        { name: t("nav.ai_copilot", "ERP AI Copilot"), path: "/ai-copilot", icon: Bot, module: "ai" },
      ]
    }
  ];

  const navGroups = rawNavGroups
    .map(group => ({
      ...group,
      items: group.items.filter((item: any) =>
        Array.isArray(item.modules)
          ? item.modules.some((mod: string) => hasPermission(role, mod, "read"))
          : hasPermission(role, item.module, "read")
      )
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
        
        {/* Authenticated User Role Badge (Read-Only Server-Assigned Role) */}
        <div className="p-3 border-b border-brand-border bg-slate-50/80">
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-brand-purple" />
              <p className="text-[10px] font-extrabold text-brand-text-secondary uppercase tracking-wider">{t("common.active_role", "Authenticated Role")}</p>
            </div>
            <span className="text-[9px] font-mono font-bold bg-indigo-100 text-brand-purple px-1.5 py-0.5 rounded">RBAC</span>
          </div>
          <div
            data-testid="authenticated-role-badge"
            className="w-full text-xs font-bold text-brand-text-primary bg-white border border-brand-border rounded-lg px-2.5 py-1.5 shadow-xs truncate"
          >
            {role}
          </div>
        </div>

        <nav data-testid="sidebar-nav" className="flex-1 overflow-y-auto p-4 space-y-6">
          {navGroups.map((group, groupIdx) => (
            <div key={groupIdx} className="space-y-1.5">
              <p className="px-2 text-[9px] font-extrabold text-brand-text-secondary uppercase tracking-wider mb-2">
                {group.label}
              </p>
              {group.items.map((item) => {
                const allNavPaths = navGroups.flatMap(g => g.items.map(i => i.path));
                const hasMoreSpecificSibling = allNavPaths.some(
                  p => p !== item.path && p.startsWith(item.path + "/") && (location.pathname === p || location.pathname.startsWith(p + "/"))
                );
                const isActive = item.path.includes("?") 
                  ? currentFullUrl === item.path 
                  : (!hasMoreSpecificSibling && (location.pathname === item.path || (location.pathname.startsWith(item.path + "/") && !item.path.includes("?")))) ||
                    (location.pathname === "/" && ((isExecutiveAllowed && item.path === "/dashboard/executive") || (!isExecutiveAllowed && item.path === "/dashboard/my")));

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
  const [previewMode, setPreviewMode] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { language, toggleLanguage, isRtl, t } = useLanguage();

  useEffect(() => {
    let active = true;
    axios
      .get("/api/auth/setup-status")
      .then((res) => {
        if (active && res.data?.previewMode === true) {
          setPreviewMode(true);
        }
      })
      .catch(() => {
        // Ignore if status endpoint is momentarily unavailable
      });
    return () => {
      active = false;
    };
  }, []);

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
        if (m.executiveOnly && !canAccessExecutiveDashboard(role)) return false;
        const allowed = Array.isArray(m.modules)
          ? m.modules.some(mod => hasPermission(role, mod, "read"))
          : hasPermission(role, m.module, "read");
        if (!allowed) return false;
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
        {previewMode && (
          <div
            data-testid="ephemeral-preview-banner"
            className="bg-amber-50 border-b border-amber-300 px-4 md:px-8 py-2 flex items-center justify-between gap-3 text-xs text-amber-950 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={15} className="text-amber-600 shrink-0" />
              <span className="font-bold shrink-0">
                {isRtl ? "وضع المعاينة المؤقتة:" : "Ephemeral Preview Mode:"}
              </span>
              <span className="truncate text-amber-900">
                {isRtl
                  ? "تخزين SQLite مؤقت • جلسات محلية للنسخة • زاتكا (ZATCA) في وضع المحاكاة فقط"
                  : "Temporary SQLite storage • Instance-local sessions • ZATCA simulation-only (not for production data)"}
              </span>
            </div>
          </div>
        )}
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
                <span className="hidden md:inline">{t("common.sign_out", "Sign Out")}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Content area */}
        <main className="flex-1 overflow-y-auto p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}


interface ProtectedRouteProps {
  module: string;
  action?: string;
  role: string;
  allow?: boolean;
  children: React.ReactElement;
}

function ProtectedRoute({ module, action = "view", role, allow, children }: ProtectedRouteProps) {
  const permitted = allow !== undefined ? allow : hasPermission(role, module, action);
  if (!permitted) {
    return (
      <div
        data-testid="access-restricted-panel"
        className="p-8 max-w-lg mx-auto my-12 bg-white rounded-2xl border border-rose-200 shadow-sm text-center"
      >
        <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center mx-auto mb-3">
          <ShieldCheck size={24} />
        </div>
        <h3 className="text-base font-bold text-slate-900">Access Restricted / غير مصرح</h3>
        <p className="text-xs text-slate-500 mt-1 mb-4">
          Your active role (<strong className="text-slate-800">{role}</strong>) does not hold authorization to access the {module.toUpperCase()} module.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand-purple text-white rounded-xl text-xs font-bold hover:bg-brand-purple/90 transition-colors"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }
  return children;
}

function DashboardSelector({ role }: { role: string }) {
  if (canAccessExecutiveDashboard(role)) {
    return <ExecutiveDashboard role={role} />;
  } else {
    return <UserDashboardPage role={role} />;
  }
}

// Global Axios auth interceptors: single source of truth for bearer token attachment,
// request-token tagging, and session-owned automatic logout on 401/403 responses.
installAuthAxiosInterceptors(axios);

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
    if (!u) return null;
    try {
      const parsed = JSON.parse(u);
      if (parsed?.role) {
        localStorage.setItem("gcm_user_role", parsed.role);
        localStorage.setItem("activeRole", parsed.role);
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const authSessionGenRef = useRef(0);
  const activeTokenRef = useRef<string | null>(token);

  const role = user?.role || "Viewer";

  const handleLogout = useCallback(() => {
    authSessionGenRef.current += 1;
    activeTokenRef.current = null;
    clearAuthStorage();
    delete axios.defaults.headers.common["Authorization"];
    setToken(null);
    setUser(null);
  }, []);

  const handleLogin = (newToken: string, newUser: any) => {
    authSessionGenRef.current += 1;
    activeTokenRef.current = newToken;
    clearAuthStorage();
    const assignedRole = newUser?.role || "Viewer";
    const normalizedUser = { ...newUser, role: assignedRole };
    localStorage.setItem("gcm_token", newToken);
    localStorage.setItem("gcm_user", JSON.stringify(normalizedUser));
    localStorage.setItem("gcm_user_role", assignedRole);
    localStorage.setItem("activeRole", assignedRole);
    delete axios.defaults.headers.common["Authorization"];
    setToken(newToken);
    setUser(normalizedUser);
  };

  useEffect(() => {
    activeTokenRef.current = token;
    const sessionGen = ++authSessionGenRef.current;
    const controller = new AbortController();
    let cancelled = false;

    const isStillActiveSession = (expectedToken: string) =>
      !cancelled &&
      authSessionGenRef.current === sessionGen &&
      activeTokenRef.current === expectedToken &&
      localStorage.getItem("gcm_token") === expectedToken;

    if (token) {
      if (isTokenExpired(token)) {
        handleLogout();
        return;
      }
      const ownedToken = token;
      // Validate session and refresh authoritative server-side user role with strict ownership checks
      axios
        .get("/api/auth/me", {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${ownedToken}` },
        })
        .then((res) => {
          if (!isStillActiveSession(ownedToken)) {
            return;
          }
          if (res.data?.user) {
            const authoritativeRole = res.data.user.role || "Viewer";
            const refreshedUser = { ...res.data.user, role: authoritativeRole };
            localStorage.setItem("gcm_user", JSON.stringify(refreshedUser));
            localStorage.setItem("gcm_user_role", authoritativeRole);
            localStorage.setItem("activeRole", authoritativeRole);
            setUser(refreshedUser);
          }
        })
        .catch((err) => {
          if (axios.isCancel(err) || err?.code === "ERR_CANCELED" || err?.name === "CanceledError") {
            return;
          }
          if (!isStillActiveSession(ownedToken)) {
            return;
          }
          if (err.response?.status === 401 || err.response?.status === 403) {
            handleLogout();
          }
        });
    } else {
      delete axios.defaults.headers.common["Authorization"];
    }

    const onAuthLogout = (evt: Event) => {
      const detail = (evt as CustomEvent)?.detail;
      if (
        !shouldHandleAuthLogoutEvent(
          detail,
          activeTokenRef.current,
          localStorage.getItem("gcm_token")
        )
      ) {
        return;
      }
      handleLogout();
    };
    window.addEventListener("gcm:auth_logout", onAuthLogout);

    return () => {
      cancelled = true;
      controller.abort();
      window.removeEventListener("gcm:auth_logout", onAuthLogout);
    };
  }, [token, handleLogout]);

  return (
    <LanguageProvider>
      {!token || !user ? (
        <Login onLogin={handleLogin} />
      ) : (
        <BrowserRouter>
          <Layout role={role} user={user} onLogout={handleLogout}>
          <Suspense fallback={<div className="flex items-center justify-center h-screen"><span className="text-sm text-slate-500">Loading...</span></div>}>
            <Routes>
            <Route path="/" element={<DashboardSelector role={role} />} />
            
            {/* Dashboard Module */}
            <Route path="dashboard">
              <Route index element={<DashboardSelector role={role} />} />
              <Route
                path="executive"
                element={
                  <ProtectedRoute
                    module="executive_dashboard"
                    role={role}
                    allow={canAccessExecutiveDashboard(role)}
                  >
                    <ExecutiveDashboard role={role} />
                  </ProtectedRoute>
                }
              />
              <Route path="my" element={<UserDashboardPage role={role} />} />
              <Route path="tasks" element={<UserDashboardPage role={role} activeTab="tasks" />} />
              <Route path="alerts" element={<UserDashboardPage role={role} activeTab="alerts" />} />
            </Route>
            
            {/* CRM & Clients Module */}
            <Route path="clients" element={<ProtectedRoute module="crm" role={role}><ClientsList /></ProtectedRoute>} />
            <Route path="clients/new" element={<ProtectedRoute module="crm" action="create" role={role}><ClientForm /></ProtectedRoute>} />
            <Route path="clients/:id" element={<ProtectedRoute module="crm" role={role}><ClientDetail /></ProtectedRoute>} />
            <Route path="clients/:id/edit" element={<ProtectedRoute module="crm" action="edit" role={role}><ClientForm isEdit /></ProtectedRoute>} />
            
            {/* RFQ / Sourcing Module */}
            <Route path="rfqs" element={<ProtectedRoute module="rfqs" role={role}><RfqList /></ProtectedRoute>} />
            <Route path="rfqs/new" element={<ProtectedRoute module="rfqs" action="create" role={role}><RfqForm /></ProtectedRoute>} />
            <Route path="rfqs/:id" element={<ProtectedRoute module="rfqs" role={role}><RfqDetail /></ProtectedRoute>} />
            <Route path="rfqs/:id/edit" element={<ProtectedRoute module="rfqs" action="edit" role={role}><RfqForm isEdit /></ProtectedRoute>} />
            <Route path="rfqs/:id/sourcing" element={<ProtectedRoute module="rfqs" role={role}><RfqSourcing /></ProtectedRoute>} />
            <Route path="rfqs/:id/transaction" element={<ProtectedRoute module="rfqs" role={role}><RfqTransaction /></ProtectedRoute>} />
            <Route path="rfqs/:id/chat" element={<ProtectedRoute module="rfqs" role={role}><RfqChat /></ProtectedRoute>} />
            <Route path="rfqs/:id/review" element={<ProtectedRoute module="rfqs" role={role}><RfqReview /></ProtectedRoute>} />
            <Route path="rfqs/:id/assignment" element={<ProtectedRoute module="rfqs" role={role}><RfqAssignment /></ProtectedRoute>} />
            <Route path="rfqs/:id/create-proposal" element={<ProtectedRoute module="rfqs" action="create" role={role}><RfqCreateProposal /></ProtectedRoute>} />
            
            {/* Proposals Module */}
            <Route path="proposals" element={<ProtectedRoute module="proposals" role={role}><ProposalsList /></ProtectedRoute>} />
            <Route path="proposals/new" element={<ProtectedRoute module="proposals" action="create" role={role}><ProposalForm /></ProtectedRoute>} />
            <Route path="proposals/:id" element={<ProtectedRoute module="proposals" role={role}><ProposalDetail /></ProtectedRoute>} />
            <Route path="proposals/:id/edit" element={<ProtectedRoute module="proposals" action="edit" role={role}><ProposalForm isEdit /></ProtectedRoute>} />
            <Route path="proposals/:id/transaction" element={<ProtectedRoute module="proposals" role={role}><RfqTransaction /></ProtectedRoute>} />
            <Route path="proposals/:id/approval" element={<ProtectedRoute module="proposals" action="approve" role={role}><ProposalApproval role={role} /></ProtectedRoute>} />
            <Route path="proposals/:id/submission" element={<ProtectedRoute module="proposals" role={role}><ProposalSubmission role={role} /></ProtectedRoute>} />
            <Route path="proposals/:id/follow-up" element={<ProtectedRoute module="proposals" role={role}><ProposalFollowUp /></ProtectedRoute>} />
            <Route path="proposals/:id/revision" element={<ProtectedRoute module="proposals" role={role}><ProposalRevision /></ProtectedRoute>} />
            <Route path="proposals/:id/version-history" element={<ProtectedRoute module="proposals" role={role}><ProposalVersionHistory /></ProtectedRoute>} />
            <Route path="proposals/:id/convert-to-contract" element={<ProtectedRoute module="contracts" action="create" role={role}><ProposalConvertToContract role={role} /></ProtectedRoute>} />
            
            {/* Transactions Module */}
            <Route path="transactions" element={<ProtectedRoute module="transactions" role={role}><TransactionsList /></ProtectedRoute>} />
            <Route path="transactions/new" element={<ProtectedRoute module="transactions" action="create" role={role}><TransactionNew /></ProtectedRoute>} />
            <Route path="transactions/:id" element={<ProtectedRoute module="transactions" role={role}><TransactionDetail /></ProtectedRoute>} />

            {/* Wave 2 & 3: Sales Orders, Inventory Hub & Point of Sale (POS) */}
            <Route
              path="sales"
              element={
                <ProtectedRoute module="sales" role={role} allow={hasPermission(role, "rfqs", "view") || hasPermission(role, "finance", "view")}>
                  <SalesOrdersModule />
                </ProtectedRoute>
              }
            />
            <Route
              path="inventory"
              element={
                <ProtectedRoute module="inventory" role={role} allow={hasPermission(role, "materials", "view") || hasPermission(role, "finance", "view") || hasPermission(role, "rfqs", "view")}>
                  <InventoryHubModule />
                </ProtectedRoute>
              }
            />
            <Route
              path="pos"
              element={
                <ProtectedRoute module="pos" role={role} allow={hasPermission(role, "finance", "view") || hasPermission(role, "rfqs", "view")}>
                  <PosModule />
                </ProtectedRoute>
              }
            />
            
            {/* Contracts Module */}
            <Route path="contracts" element={<ProtectedRoute module="contracts" role={role}><ContractsList /></ProtectedRoute>} />
            <Route path="contracts/new" element={<ProtectedRoute module="contracts" action="create" role={role}><ContractForm /></ProtectedRoute>} />
            <Route path="contracts/:id" element={<ProtectedRoute module="contracts" role={role}><ContractDetail /></ProtectedRoute>} />
            <Route path="contracts/:id/edit" element={<ProtectedRoute module="contracts" action="edit" role={role}><ContractForm isEdit /></ProtectedRoute>} />
            <Route path="contracts/:id/approval" element={<ProtectedRoute module="contracts" action="approve" role={role}><ContractApproval role={role} /></ProtectedRoute>} />
            <Route path="contracts/:id/activate" element={<ProtectedRoute module="contracts" action="approve" role={role}><ContractActivate role={role} /></ProtectedRoute>} />
            <Route path="contracts/:id/scope-routing" element={<ProtectedRoute module="contracts" role={role}><ContractScopeRouting role={role} /></ProtectedRoute>} />
            
            {/* Projects Module */}
            <Route path="projects" element={<ProtectedRoute module="projects" role={role}><ProjectsDashboard /></ProtectedRoute>} />
            <Route path="projects/list" element={<ProtectedRoute module="projects" role={role}><ProjectsList /></ProtectedRoute>} />
            <Route path="projects/new" element={<ProtectedRoute module="projects" action="create" role={role}><ProjectForm /></ProtectedRoute>} />
            <Route path="projects/:id/edit" element={<ProtectedRoute module="projects" action="edit" role={role}><ProjectForm isEdit /></ProtectedRoute>} />
            <Route path="projects/:id/*" element={<ProtectedRoute module="projects" role={role}><ProjectDetail /></ProtectedRoute>} />
            
            {/* Operational Logistics & Resource Modules */}
            <Route path="manpower/*" element={<ProtectedRoute module="manpower" role={role}><ManpowerModule /></ProtectedRoute>} />
            <Route path="payroll" element={<ProtectedRoute module="payroll" role={role}><PayrollModule /></ProtectedRoute>} />
            <Route path="payroll/*" element={<ProtectedRoute module="payroll" role={role}><PayrollModule /></ProtectedRoute>} />
            <Route path="hr-portal" element={<HrPortalModule />} />
            <Route path="hr-portal/*" element={<HrPortalModule />} />
            <Route path="fleet" element={<ProtectedRoute module="fleet" role={role}><FleetModule /></ProtectedRoute>} />
            <Route path="fleet/*" element={<ProtectedRoute module="fleet" role={role}><FleetModule /></ProtectedRoute>} />
            <Route path="procurement" element={<ProtectedRoute module="procurement" role={role}><ProcurementModule /></ProtectedRoute>} />
            <Route path="procurement/*" element={<ProtectedRoute module="procurement" role={role}><ProcurementModule /></ProtectedRoute>} />
            <Route path="materials" element={<ProtectedRoute module="materials" role={role}><MaterialsModule /></ProtectedRoute>} />
            <Route path="materials/*" element={<ProtectedRoute module="materials" role={role}><MaterialsModule /></ProtectedRoute>} />
            
            {/* Document & Report Centers */}
            <Route path="documents" element={<ProtectedRoute module="documents" role={role}><DocumentsModule /></ProtectedRoute>} />
            <Route path="reports" element={<ProtectedRoute module="reports" role={role}><ReportsModule /></ProtectedRoute>} />
            
            {/* Administration & AI Copilot */}
            <Route path="admin" element={<ProtectedRoute module="admin" role={role}><AdminModule /></ProtectedRoute>} />
            <Route path="admin/*" element={<ProtectedRoute module="admin" role={role}><AdminModule /></ProtectedRoute>} />
            <Route path="simulator" element={<ProtectedRoute module="admin" role={role}><AdminModule /></ProtectedRoute>} />
            <Route path="ai-copilot" element={<ProtectedRoute module="ai" role={role}><AiCopilotModule /></ProtectedRoute>} />
            <Route path="audit" element={<ProtectedRoute module="admin" role={role}><AuditLogs /></ProtectedRoute>} />
   
            {/* Finance & Invoices Module */}
            <Route path="treasury" element={<ProtectedRoute module="finance" role={role}><TreasuryGovernanceModule /></ProtectedRoute>} />
            <Route path="treasury/*" element={<ProtectedRoute module="finance" role={role}><TreasuryGovernanceModule /></ProtectedRoute>} />
            <Route path="invoice-requests" element={<ProtectedRoute module="finance" role={role}><InvoiceRequests /></ProtectedRoute>} />
            <Route path="finance" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard /></ProtectedRoute>} />
            <Route path="finance/invoice-ready" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard defaultTab="invoice_ready" /></ProtectedRoute>} />
            <Route path="finance/invoices/new" element={<ProtectedRoute module="finance" action="create" role={role}><InvoiceForm /></ProtectedRoute>} />
            <Route path="finance/invoices/:id" element={<ProtectedRoute module="finance" role={role}><InvoiceDetail /></ProtectedRoute>} />
            <Route path="finance/invoices/:id/payment" element={<ProtectedRoute module="finance" action="edit" role={role}><InvoiceDetail /></ProtectedRoute>} />
            <Route path="finance/supplier-invoices/:id" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard defaultTab="supplier_invoices" /></ProtectedRoute>} />
            <Route path="finance/reports" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard defaultTab="reports" /></ProtectedRoute>} />

            {/* 404 Not Found Catch-All */}
            <Route
              path="*"
              element={
                <div
                  data-testid="not-found-panel"
                  className="p-8 max-w-lg mx-auto my-12 bg-white rounded-2xl border border-brand-border shadow-sm text-center space-y-3"
                >
                  <div className="w-12 h-12 bg-indigo-50 text-brand-purple rounded-xl flex items-center justify-center mx-auto font-mono font-extrabold text-sm">
                    404
                  </div>
                  <h3 className="text-base font-bold text-slate-900">Page Not Found / الصفحة غير موجودة</h3>
                  <p className="text-xs text-slate-500">
                    The requested ERP route does not exist or has been moved.
                  </p>
                  <Link
                    to="/"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand-purple text-white rounded-xl text-xs font-bold hover:bg-brand-purple/90 transition-colors"
                  >
                    Return to Dashboard
                  </Link>
                </div>
              }
            />
          </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
      )}
    </LanguageProvider>
  );
}
