import { navigationGroups, searchNavigation, activeNavigationPath } from "./lib/navigation";
import Login from "./components/Login";
import React, { useState, useEffect, useRef, Suspense, useCallback } from "react";
import { BrowserRouter, Routes, Route, Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { isTokenExpired, clearAuthStorage } from "./lib/authUtils";
import { installAuthAxiosInterceptors, shouldHandleAuthLogoutEvent } from "./lib/authSessionOwnership";
import { 
  LayoutDashboard, Users, FileText, Briefcase, FileCode2, HardHat, 
  History, DollarSign, Clock, Bot, Send, Loader2, ArrowRight,
  Truck, ShoppingBag, ShieldCheck, Search, Bell, Settings, Package, FileCode, FolderOpen,
  AlertTriangle, CheckCircle2, XCircle, AlertCircle, TrendingUp, BarChart3, Check, FileSpreadsheet, Menu, X,
  Building2, UserCog, Banknote, Receipt, Globe, LogOut, ChevronRight, ChevronDown, CreditCard, UserCheck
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
function LegacyHrRedirect() {
  const location = useLocation();
  return <Navigate replace to={"/hr" + location.pathname.slice("/hr-portal".length) + location.search + location.hash} />;
}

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
const ResourceReviewInbox = React.lazy(() => import("./components/ResourceReviewInbox"));
const PayrollPolicyWorkspace = React.lazy(() => import("./components/PayrollPolicyWorkspace"));
const AccountSecurity = React.lazy(() => import("./components/AccountSecurity"));
const ProposalApproval = React.lazy(() => import("./components/ProposalApproval"));
const ProposalSubmission = React.lazy(() => import("./components/ProposalSubmission"));
const ProposalConvertToContract = React.lazy(() => import("./components/ProposalConvertToContract"));
const ProposalFollowUp = React.lazy(() => import("./components/ProposalFollowUp"));
const ProposalRevision = React.lazy(() => import("./components/ProposalRevision"));
const ProposalVersionHistory = React.lazy(() => import("./components/ProposalVersionHistory"));
const ContractApproval = React.lazy(() => import("./components/ContractApproval"));
const ContractActivate = React.lazy(() => import("./components/ContractActivate"));
const ContractScopeRouting = React.lazy(() => import("./components/ContractScopeRouting"));

const ENTERPRISE_ROLES = [
  "Admin",
  "MD / Executive Director",
  "Finance Manager",
  "HR / Payroll",
  "Procurement Manager",
  "Fleet Manager",
  "Manpower Manager",
  "Sales Manager",
  "Salesperson",
  "Team Lead",
  "Project Manager",
  "Supervisor",
  "Document Controller",
  "Viewer"
];

const NAV_ICONS: Record<string, React.ComponentType<any>> = { LayoutDashboard, Users, Building2, FileText, FileCode2, Briefcase, Receipt, ShoppingBag, CreditCard, HardHat, UserCog, Truck, Package, UserCheck, Banknote, DollarSign, ShieldCheck, FolderOpen, History, Settings, Bot };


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
  const navRef = useRef<HTMLDivElement>(null);
  const menuWasOpen = useRef(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (isMobileMenuOpen && window.matchMedia("(max-width: 767px)").matches) navRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    else if (menuWasOpen.current) document.getElementById("main-menu-trigger")?.focus();
    menuWasOpen.current = !!isMobileMenuOpen;
  }, [isMobileMenuOpen]);
  const handleNavKeyDown = (event: React.KeyboardEvent) => {
    if (!isMobileMenuOpen || !window.matchMedia("(max-width: 767px)").matches) return;
    if (event.key === "Escape") { setIsMobileMenuOpen?.(false); return; }
    if (event.key !== "Tab") return;
    const controls = navRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
    if (!controls?.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  const navGroups = navigationGroups(role).map(group => ({ ...group, label: isRtl ? group.arabicName : group.name, items: group.items.map(item => ({ ...item, name: isRtl ? item.arabicName : item.name, icon: NAV_ICONS[item.icon] || FileText })) }));
  const activePath = activeNavigationPath(role, location.pathname, location.search);

  const toggleGroup = (groupKey: string) => {
    setCollapsedGroups(prev => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  return (
    <>
      {/* Mobile overlay */}
      {isMobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-20 md:hidden"
          onClick={() => setIsMobileMenuOpen?.(false)}
        />
      )}
      <aside ref={navRef} onKeyDown={handleNavKeyDown} className={clsx(
        "app-sidebar w-[16.5rem] bg-white h-dvh flex flex-col shrink-0 z-30 transition-transform duration-200 ease-out",
        isRtl ? "border-l border-brand-border" : "border-r border-brand-border",
        "fixed md:relative inset-y-0",
        !isMobileMenuOpen && "invisible md:visible",
        isRtl ? "right-0" : "left-0",
        isMobileMenuOpen 
          ? "translate-x-0" 
          : isRtl ? "translate-x-full md:translate-x-0" : "-translate-x-full md:translate-x-0"
      )}>
        <div className="h-16 px-4 border-b border-brand-border flex items-center justify-between shrink-0">
          <Link to="/" className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 bg-brand-purple rounded-lg flex items-center justify-center text-white shadow-xs shrink-0">
              <Briefcase size={16} />
            </div>
            <div className="min-w-0">
              <span className="tracking-tight font-semibold text-slate-900 text-[15px] block leading-tight truncate">GCM Smart ERP</span>
              <span className="text-[11px] font-medium text-slate-500 block leading-tight truncate">{isRtl ? "منظومة الأعمال" : "Enterprise Suite"}</span>
            </div>
          </Link>
          <button 
            type="button"
            className="md:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            onClick={() => setIsMobileMenuOpen?.(false)}
            aria-label={isRtl ? "إغلاق القائمة" : "Close navigation"}
          >
            <X size={18} />
          </button>
        </div>
        
        {/* Authenticated User Role Badge (Read-Only Server-Assigned Role) */}
        <div className="px-3.5 py-3 border-b border-slate-100 bg-slate-50/60 shrink-0">
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-brand-purple" />
              <p className="text-[11px] font-medium text-slate-500">{t("common.active_role", "Authenticated Role")}</p>
            </div>
            <span className="text-[10px] font-mono font-semibold bg-indigo-50 text-brand-purple border border-indigo-100 px-1.5 py-0.2 rounded">RBAC</span>
          </div>
          <div
            data-testid="authenticated-role-badge"
            className="w-full text-xs font-semibold text-slate-800 bg-white border border-brand-border rounded-lg px-2.5 py-1.5 truncate"
          >
            {role}
          </div>
        </div>

        <nav aria-label={isRtl ? "التنقل الرئيسي" : "Main navigation"} data-testid="sidebar-nav" className="flex-1 overflow-y-auto px-3 pt-3.5 pb-10 space-y-4">
          {navGroups.map((group) => {
            const hasActiveChild = group.items.some((item) => item.path === activePath);
            const isCollapsed = !!collapsedGroups[group.name] && !hasActiveChild;

            return (
              <div key={group.name} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.name)}
                  aria-expanded={!isCollapsed}
                  className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600 uppercase tracking-wider transition-colors cursor-pointer"
                >
                  <span className="truncate">{group.label}</span>
                  <ChevronDown
                    size={13}
                    className={clsx("text-slate-400 transition-transform duration-150 shrink-0", isCollapsed && (isRtl ? "rotate-90" : "-rotate-90"))}
                  />
                </button>
                <div className={clsx("space-y-0.5", isCollapsed && "hidden")}>
                  {group.items.map((item) => {
                    const isActive = item.path === activePath;

                    return (
                      <Link 
                        key={item.path} 
                        to={item.path}
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => setIsMobileMenuOpen?.(false)}
                        className={clsx(
                          "app-nav-link relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] leading-5 transition-colors duration-150",
                          isActive 
                            ? "bg-indigo-50/90 text-brand-purple font-semibold" 
                            : "text-slate-600 font-medium hover:bg-slate-100/80 hover:text-slate-900"
                        )}
                      >
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className={clsx(
                              "absolute top-2 bottom-2 w-[3px] rounded-full bg-brand-purple",
                              isRtl ? "right-0" : "left-0"
                            )}
                          />
                        )}
                        <item.icon size={15} className={clsx("shrink-0", isActive ? "text-brand-purple" : "text-slate-400")} />
                        <span className="truncate">{item.name}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer Sign Out Button */}
        <div className="p-3 border-t border-slate-100 bg-white shrink-0">
          <button
            type="button"
            onClick={onLogout}
            className="w-full h-9 flex items-center justify-center gap-2 px-3 rounded-lg text-xs font-semibold text-slate-600 hover:text-rose-600 hover:bg-rose-50/80 border border-transparent hover:border-rose-200/80 transition-colors cursor-pointer"
          >
            <LogOut size={15} />
            <span>{t("common.sign_out", "Sign Out")}</span>
          </button>
        </div>
      </aside>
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
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [mobileViewport, setMobileViewport] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const [previewMode, setPreviewMode] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { language, toggleLanguage, isRtl, t } = useLanguage();
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setMobileViewport(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Global Cmd+K / Ctrl+K shortcut for instant module search
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, []);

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
    let active = true;
    const fetchCount = () => {
      axios
        .get("/api/dashboard/approvals-count")
        .then((res) => {
          if (active && typeof res.data?.actionRequiredCount === "number") {
            setPendingApprovalsCount(res.data.actionRequiredCount);
          }
        })
        .catch(() => {});
    };
    fetchCount();
    const timer = setInterval(fetchCount, 30000);
    const handleRefreshEvent = () => fetchCount();
    window.addEventListener("gcm:approvals-updated", handleRefreshEvent);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("gcm:approvals-updated", handleRefreshEvent);
    };
  }, [role, location.pathname]);

  useEffect(() => {
    setIsMobileMenuOpen(false);
    setIsMobileSearchOpen(false);
    setIsSearchOpen(false);
    setSearchQuery("");
  }, [location.pathname, location.search]);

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

  const filteredModules = searchNavigation(role, searchQuery, language);

  const handleSearchSelect = (path: string) => {
    navigate(path);
    setIsSearchOpen(false);
    setSearchQuery("");
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp"].includes(e.key) && filteredModules.length) {
      e.preventDefault(); setIsSearchOpen(true);
      setSearchIndex(index => (index + (e.key === "ArrowDown" ? 1 : -1) + filteredModules.length) % filteredModules.length);
    } else if (e.key === "Enter" && filteredModules.length > 0) {
      e.preventDefault(); handleSearchSelect(filteredModules[Math.min(searchIndex, filteredModules.length - 1)].path);
    } else if (e.key === "Escape") setIsSearchOpen(false);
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
    <div className="app-shell flex h-dvh bg-brand-bg text-brand-text-primary font-sans overflow-hidden" dir={isRtl ? "rtl" : "ltr"}>
      <a href="#main-content" className="skip-link">{isRtl ? "الانتقال إلى المحتوى" : "Skip to content"}</a>
      <Sidebar 
        role={role} 
        onLogout={onLogout} 
        onRoleChange={onRoleChange}
        isMobileMenuOpen={isMobileMenuOpen} 
        setIsMobileMenuOpen={setIsMobileMenuOpen} 
      />
      
      <div inert={mobileViewport && isMobileMenuOpen ? true : undefined} className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {previewMode && (
          <div
            data-testid="ephemeral-preview-banner"
            className="bg-amber-50 border-b border-amber-200 px-4 md:px-6 py-2 flex items-center justify-between gap-3 text-xs text-amber-950 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle size={14} className="text-amber-600 shrink-0" />
              <span className="font-semibold shrink-0">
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
        <header className="h-16 border-b border-brand-border bg-white/95 backdrop-blur-xs px-4 md:px-6 flex items-center justify-between gap-3 shrink-0 z-20">
          <div className="flex items-center gap-2 min-w-0 flex-1 max-w-md relative" ref={searchRef}>
            <button 
              type="button"
              className="md:hidden h-9 w-9 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
              onClick={() => setIsMobileMenuOpen(true)}
              id="main-menu-trigger"
              aria-label={isRtl ? "فتح القائمة" : "Open navigation"}
              aria-expanded={isMobileMenuOpen}
            >
              <Menu size={19} />
            </button>
            <button
              type="button"
              className="sm:hidden h-9 w-9 inline-flex items-center justify-center text-slate-500 hover:text-brand-purple rounded-lg hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
              onClick={() => {
                setIsMobileSearchOpen((v) => !v);
                setTimeout(() => searchInputRef.current?.focus(), 40);
              }}
              aria-label={isRtl ? "البحث في الوحدات والإجراءات" : "Find a module or action"}
              aria-expanded={isMobileSearchOpen}
            >
              <Search size={18} />
            </button>
            <div className="relative w-full hidden sm:block">
              <Search size={15} className={clsx("absolute top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none", isRtl ? "right-3" : "left-3")} />
              <input 
                ref={searchInputRef}
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-controls="module-search-results"
                aria-expanded={isSearchOpen && searchQuery.trim() !== ""}
                aria-activedescendant={isSearchOpen && filteredModules.length ? `module-search-${Math.min(searchIndex, filteredModules.length - 1)}` : undefined}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchIndex(0);
                  setIsSearchOpen(true);
                }}
                onFocus={() => setIsSearchOpen(true)}
                onKeyDown={handleSearchKeyDown}
                placeholder={isRtl ? "ابحث عن وحدة أو إجراء…" : "Find a module or action…"}
                aria-label={isRtl ? "البحث في الوحدات والإجراءات" : "Find a module or action"}
                className={clsx(
                  "w-full h-9 bg-slate-50/80 border border-brand-border rounded-lg text-xs font-medium text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all",
                  isRtl ? "pr-9 pl-12" : "pl-9 pr-12"
                )}
              />
              {!searchQuery && (
                <kbd
                  aria-hidden="true"
                  className={clsx(
                    "hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-400 bg-white border border-slate-200 rounded absolute top-1/2 -translate-y-1/2 pointer-events-none",
                    isRtl ? "left-2.5" : "right-2.5"
                  )}
                >
                  ⌘K
                </kbd>
              )}

              {/* Instant Quick-Jump Search Results Dropdown */}
              {isSearchOpen && searchQuery.trim() !== "" && (
                <div
                  className={clsx(
                    "absolute top-full mt-1.5 w-full md:w-[400px] bg-white border border-brand-border rounded-xl shadow-lg z-50 overflow-hidden animate-fade-in",
                    isRtl ? "right-0" : "left-0"
                  )}
                >
                  <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <span>{isRtl ? `الوصول السريع (${filteredModules.length})` : `Quick jump (${filteredModules.length})`}</span>
                    <span className="text-[10px] text-slate-400">{isRtl ? "اضغط Enter للفتح" : "Press Enter to open"}</span>
                  </div>
                  <div id="module-search-results" role="listbox" aria-label={isRtl ? "نتائج البحث" : "Module search results"} className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {filteredModules.length > 0 ? (
                      filteredModules.map((item, index) => (
                        <button
                          key={item.path}
                          id={`module-search-${index}`}
                          role="option"
                          aria-selected={index === searchIndex}
                          onMouseEnter={() => setSearchIndex(index)}
                          onClick={() => handleSearchSelect(item.path)}
                          className={clsx("w-full px-3.5 py-2.5 text-start flex items-center justify-between hover:bg-indigo-50/60 transition-colors group cursor-pointer", index === searchIndex && "bg-indigo-50/80")}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 group-hover:text-brand-purple truncate">{item.name}</p>
                            <p className="text-[11px] text-slate-400 font-mono truncate">{item.path}</p>
                          </div>
                          <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 group-hover:bg-indigo-100 group-hover:text-brand-purple shrink-0 ms-2">
                            {item.category}
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="p-4 text-center text-xs text-slate-500">
                        {isRtl ? "لا توجد وحدات مطابقة" : "No matching modules"}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Arabic / English Language Toggle */}
            <button
              type="button"
              onClick={toggleLanguage}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-brand-border bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              title={language === "en" ? "التبديل إلى اللغة العربية" : "Switch to English"}
            >
              <Globe size={14} className="text-brand-purple" />
              <span>{language === "en" ? "العربية" : "English"}</span>
            </button>

            <NotificationsPanel />

            <Link
              to="/dashboard/my?tab=approvals"
              data-testid="header-approvals-link"
              className={clsx(
                "relative inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-semibold transition-colors",
                (location.pathname === "/dashboard/my" && new URLSearchParams(location.search).get("tab") === "approvals") ||
                  location.pathname === "/dashboard/approvals"
                  ? "bg-indigo-50 text-brand-purple border border-indigo-200/80"
                  : "text-slate-600 hover:text-brand-purple hover:bg-slate-100/80"
              )}
              aria-label={isRtl ? "مركز الاعتمادات" : "Approvals Needed"}
            >
              <CheckCircle2 size={15} className="text-brand-purple shrink-0" />
              <span className="hidden lg:inline">{isRtl ? "الاعتمادات" : "Approvals"}</span>
              {pendingApprovalsCount > 0 && (
                <span
                  data-testid="header-approvals-badge"
                  className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-brand-purple text-white text-[10px] font-semibold tabular-nums"
                >
                  {pendingApprovalsCount > 99 ? "99+" : pendingApprovalsCount}
                </span>
              )}
            </Link>

            {["Admin","System Admin","MD / Executive Director","Manpower Manager","Fleet Manager","Procurement Manager","Finance Manager","Project Manager"].includes(role) && (
              <Link
                to="/resource-reviews"
                className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-brand-purple hover:bg-slate-100/80 transition-colors"
                aria-label="Resource request reviews"
              >
                <FolderOpen size={15} className="text-brand-purple" />
                <span className="hidden xl:inline">{isRtl ? "مراجعة الطلبات" : "Request reviews"}</span>
              </Link>
            )}
            <Link
              to="/account/security"
              className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-brand-purple hover:bg-slate-100/80 transition-colors"
              aria-label="Account security"
            >
              <ShieldCheck size={15} className="text-brand-purple" />
              <span className="hidden xl:inline">{isRtl ? "الأمان" : "Security"}</span>
            </Link>

            {/* Profile context & Sign Out */}
            <div className={clsx("hidden sm:flex items-center gap-2.5", isRtl ? "border-r border-brand-border pr-2.5 mr-1" : "border-l border-brand-border pl-2.5 ml-1")}>
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple font-semibold text-xs shrink-0">
                {initials}
              </div>
              <div className="hidden lg:block max-w-[140px]">
                <span className="text-xs font-semibold text-slate-900 block truncate leading-tight">{displayName}</span>
                <span className="text-[11px] text-slate-500 block truncate leading-tight">{displayEmail}</span>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-brand-border bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-600 text-xs font-semibold transition-colors cursor-pointer"
                title="Sign Out of GCM Smart ERP"
              >
                <LogOut size={14} />
                <span className="hidden md:inline">{t("common.sign_out", "Sign Out")}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Full-width Mobile Search Bar (outside header so backdrop-blur never constrains width) */}
        {isMobileSearchOpen && (
          <div className="sm:hidden bg-white border-b border-brand-border px-4 py-2.5 shadow-sm z-30 shrink-0 relative">
            <div className="relative w-full">
              <Search size={15} className={clsx("absolute top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none", isRtl ? "right-3" : "left-3")} />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchIndex(0);
                  setIsSearchOpen(true);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={isRtl ? "ابحث عن وحدة أو إجراء…" : "Find a module or action…"}
                aria-label={isRtl ? "البحث في الوحدات والإجراءات" : "Find a module or action"}
                className={clsx(
                  "w-full h-9 bg-slate-50 border border-brand-border rounded-lg text-xs font-medium text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple",
                  isRtl ? "pr-9 pl-9" : "pl-9 pr-9"
                )}
              />
              <button
                type="button"
                onClick={() => { setIsMobileSearchOpen(false); setSearchQuery(""); setIsSearchOpen(false); }}
                aria-label={isRtl ? "إغلاق البحث" : "Close search"}
                className={clsx("absolute top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700", isRtl ? "left-2" : "right-2")}
              >
                <X size={15} />
              </button>
            </div>
            {searchQuery.trim() !== "" && (
              <div className="mt-2 bg-white border border-brand-border rounded-xl shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100">
                {filteredModules.length > 0 ? (
                  filteredModules.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => {
                        handleSearchSelect(item.path);
                        setIsMobileSearchOpen(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-start flex items-center justify-between hover:bg-indigo-50/60 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{item.name}</p>
                        <p className="text-[11px] text-slate-400 font-mono truncate">{item.path}</p>
                      </div>
                      <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 shrink-0 ms-2">
                        {item.category}
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="p-3.5 text-center text-xs text-slate-500">
                    {isRtl ? "لا توجد وحدات مطابقة" : "No matching modules"}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Content area */}
        <main id="main-content" tabIndex={-1} className="app-content flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-[1520px] mx-auto w-full">
            {children}
          </div>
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
        className="p-8 max-w-lg mx-auto my-12 bg-white rounded-xl border border-rose-200 shadow-xs text-center"
      >
        <div className="w-11 h-11 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center mx-auto mb-3 border border-rose-100">
          <ShieldCheck size={22} />
        </div>
        <h3 className="text-base font-semibold text-slate-900">Access Restricted / غير مصرح</h3>
        <p className="text-xs text-slate-500 mt-1.5 mb-5 leading-relaxed">
          Your active role (<strong className="text-slate-800">{role}</strong>) does not hold authorization to access the {module.toUpperCase()} module.
        </p>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand-purple text-white rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors"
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
            <Route path="account/security" element={<AccountSecurity />} />
            <Route path="approvals" element={<Navigate replace to="/dashboard/my?tab=approvals" />} />
            <Route path="resource-reviews" element={<ProtectedRoute module="resource requests" role={role} allow={["Admin","System Admin","MD / Executive Director","Manpower Manager","Fleet Manager","Procurement Manager","Finance Manager","Project Manager"].includes(role)}><ResourceReviewInbox /></ProtectedRoute>} />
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
              <Route path="approvals" element={<UserDashboardPage role={role} activeTab="approvals" />} />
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
            <Route path="sales-orders" element={<Navigate replace to="/sales" />} />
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
            <Route path="projects" element={<ProtectedRoute module="projects" role={role}><ProjectsDashboard role={role} /></ProtectedRoute>} />
            <Route path="projects/list" element={<ProtectedRoute module="projects" role={role}><ProjectsList role={role} /></ProtectedRoute>} />
            <Route path="projects/new" element={<ProtectedRoute module="projects" action="create" role={role}><ProjectForm role={role} /></ProtectedRoute>} />
            <Route path="projects/:id/edit" element={<ProtectedRoute module="projects" action="edit" role={role}><ProjectForm isEdit role={role} /></ProtectedRoute>} />
            <Route path="projects/:id/*" element={<ProtectedRoute module="projects" role={role}><ProjectDetail role={role} /></ProtectedRoute>} />
            
            {/* Operational Logistics & Resource Modules */}
            <Route path="manpower/*" element={<ProtectedRoute module="manpower" role={role}><ManpowerModule /></ProtectedRoute>} />
            <Route path="payroll" element={<ProtectedRoute module="payroll" role={role}><PayrollModule /></ProtectedRoute>} />
            <Route path="payroll/*" element={<ProtectedRoute module="payroll" role={role}><PayrollModule /></ProtectedRoute>} />
            {/* Independent HR workspace; legacy portal URLs remain supported. */}
            <Route path="hr/payroll-policy" element={<ProtectedRoute module="hr" action="statutory" role={role}><PayrollPolicyWorkspace role={role}/></ProtectedRoute>} />
            <Route path="hr/*" element={<ProtectedRoute module="hr" role={role}><HrPortalModule /></ProtectedRoute>} />
            <Route path="hr-portal" element={<ProtectedRoute module="hr" role={role}><LegacyHrRedirect /></ProtectedRoute>} />
            <Route path="hr-portal/*" element={<ProtectedRoute module="hr" role={role}><LegacyHrRedirect /></ProtectedRoute>} />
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
            <Route path="admin/zatca" element={<ProtectedRoute module="admin" role={role} allow={hasPermission(role, "admin", "view") || role === "Finance Manager" || role === "MD / Executive Director"}><AdminModule /></ProtectedRoute>} />
            <Route path="admin/*" element={<ProtectedRoute module="admin" role={role}><AdminModule /></ProtectedRoute>} />
            <Route path="simulator" element={<ProtectedRoute module="admin" role={role}><AdminModule /></ProtectedRoute>} />
            <Route path="ai-copilot" element={<ProtectedRoute module="ai" role={role}><AiCopilotModule /></ProtectedRoute>} />
            <Route path="audit" element={<ProtectedRoute module="admin" role={role}><AuditLogs /></ProtectedRoute>} />
   
            {/* Finance & Invoices Module */}
            <Route path="treasury" element={<ProtectedRoute module="finance" role={role}><TreasuryGovernanceModule /></ProtectedRoute>} />
            <Route path="treasury/*" element={<ProtectedRoute module="finance" role={role}><TreasuryGovernanceModule /></ProtectedRoute>} />
            <Route path="invoice-requests" element={<ProtectedRoute module="finance" role={role}><InvoiceRequests /></ProtectedRoute>} />
            <Route path="finance/invoice-requests" element={<ProtectedRoute module="finance" role={role}><InvoiceRequests /></ProtectedRoute>} />
            <Route path="finance" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard /></ProtectedRoute>} />
            <Route path="finance/invoice-ready" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard defaultTab="invoice_ready" /></ProtectedRoute>} />
            <Route path="finance/invoices/new" element={<ProtectedRoute module="finance" action="create" role={role}><InvoiceForm /></ProtectedRoute>} />
            <Route path="finance/invoices/:id" element={<ProtectedRoute module="finance" role={role}><InvoiceDetail /></ProtectedRoute>} />
            <Route path="finance/invoices/:id/payment" element={<ProtectedRoute module="finance" action="edit" role={role}><InvoiceDetail /></ProtectedRoute>} />
            <Route path="finance/supplier-invoices/:id" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard defaultTab="supplier_invoices" /></ProtectedRoute>} />
            <Route path="finance/reports" element={<ProtectedRoute module="finance" role={role}><FinanceDashboard defaultTab="reports" /></ProtectedRoute>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
      )}
    </LanguageProvider>
  );
}
