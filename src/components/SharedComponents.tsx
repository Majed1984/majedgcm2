import React from "react";
import { statusTone, statusLabel } from "../lib/statusPresentation";
import { Link } from "react-router-dom";
import { 
  Search, ShieldAlert, ShieldCheck, EyeOff, Loader2, AlertCircle, CheckCircle, Download, Trash2, FileText, 
  ChevronRight, Calendar, ArrowUpRight, ArrowDownRight, UploadCloud, X, Users 
} from "lucide-react";
import clsx from "clsx";
import { useLanguage, translateTerm } from "../lib/i18n";
import {
  APPROVAL_ROUTING_MATRIX,
  canRoleApproveWorkflow,
  formatRequiredRoles,
  type ApprovalWorkflowKey,
  type ResponsibleApprover,
} from "../lib/approvalRouting";

export function exportCsvSafe(filename: string, headers: string[], rows: unknown[][]): void {
  const sanitizeCell = (cell: unknown): string => {
    const raw = cell === null || cell === undefined ? "" : String(cell);
    const neutralized = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };
  const lines = [headers, ...rows].map((row) => row.map(sanitizeCell).join(","));
  const csvContent = `\uFEFF${lines.join("\n")}`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ==========================================
// 1. PageBreadcrumb
// ==========================================
export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface PageBreadcrumbProps {
  items?: BreadcrumbItem[];
}

export function PageBreadcrumb({ items }: PageBreadcrumbProps) {
  const { language, isRtl } = useLanguage();
  if (!items || items.length === 0) return null;
  return (
    <nav aria-label={isRtl ? "مسار التنقل" : "Breadcrumb"} className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500 mb-2">
      <Link to="/" className="hover:text-brand-purple transition-colors">
        {isRtl ? "الرئيسية" : "ERP"}
      </Link>
      {items.map((item, idx) => (
        <React.Fragment key={idx}>
          <ChevronRight size={12} className={clsx("text-slate-300 shrink-0", isRtl && "rotate-180")} />
          {item.href ? (
            <Link to={item.href} className="hover:text-brand-purple transition-colors">
              {translateTerm(item.label, language)}
            </Link>
          ) : (
            <span aria-current={idx === items.length - 1 ? "page" : undefined} className="text-slate-800 font-semibold">
              {translateTerm(item.label, language)}
            </span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

// ==========================================
// 2. ModuleHeader
// ==========================================
interface ModuleHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumb?: BreadcrumbItem[];
  actions?: React.ReactNode;
  icon?: React.ComponentType<any>;
  badge?: React.ReactNode;
}

export function ModuleHeader({ title, subtitle, breadcrumb, actions, icon: Icon, badge }: ModuleHeaderProps) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="min-w-0">
        <PageBreadcrumb items={breadcrumb} />
        <div className="flex items-center gap-3 flex-wrap">
          {Icon && (
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Icon size={18} />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl leading-tight font-semibold tracking-tight text-slate-900">
                {isRtl ? translateTerm(title, language) : title}
              </h1>
              {badge}
            </div>
            {subtitle && (
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                {isRtl ? translateTerm(subtitle, language) : subtitle}
              </p>
            )}
          </div>
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

// ==========================================
// 3. ModulePage
// ==========================================
interface ModulePageProps {
  title: string;
  subtitle?: string;
  breadcrumb?: BreadcrumbItem[];
  actions?: React.ReactNode;
  icon?: React.ComponentType<any>;
  badge?: React.ReactNode;
  children: React.ReactNode;
}

export function ModulePage({ title, subtitle, breadcrumb, actions, icon, badge, children }: ModulePageProps) {
  return (
    <div className="animate-fade-in space-y-6">
      <ModuleHeader title={title} subtitle={subtitle} breadcrumb={breadcrumb} actions={actions} icon={icon} badge={badge} />
      <div className="space-y-6">
        {children}
      </div>
    </div>
  );
}

// ==========================================
// 4. SummaryCard
// ==========================================
interface SummaryCardProps {
  title: string;
  value: string | number;
  icon?: React.ComponentType<any>;
  trend?: {
    value: string;
    isPositive: boolean;
  };
  color?: "purple" | "blue" | "green" | "amber" | "slate" | "rose";
  subtitle?: string;
}

export function SummaryCard({ title, value, icon: Icon, trend, color = "purple", subtitle }: SummaryCardProps) {
  const { language, isRtl } = useLanguage();
  const colorMap = {
    purple: {
      bg: "bg-indigo-50/90",
      text: "text-brand-purple",
      border: "border-indigo-100",
    },
    blue: {
      bg: "bg-blue-50/90",
      text: "text-brand-blue",
      border: "border-blue-100",
    },
    green: {
      bg: "bg-emerald-50/90",
      text: "text-emerald-600",
      border: "border-emerald-100",
    },
    amber: {
      bg: "bg-amber-50/90",
      text: "text-amber-600",
      border: "border-amber-100",
    },
    rose: {
      bg: "bg-rose-50/90",
      text: "text-rose-600",
      border: "border-rose-100",
    },
    slate: {
      bg: "bg-slate-100/90",
      text: "text-slate-700",
      border: "border-slate-200",
    },
  };

  const scheme = colorMap[color] || colorMap.purple;

  return (
    <div className="bg-white rounded-xl border border-brand-border p-4 sm:p-5 shadow-xs flex items-start justify-between gap-3 hover:border-slate-300 transition-colors min-w-0">
      <div className="space-y-1.5 min-w-0 flex-1">
        <span className="text-xs font-medium text-slate-500 block leading-snug">
          {translateTerm(title, language)}
        </span>
        <div className="text-lg sm:text-xl xl:text-[22px] font-semibold tabular-nums tracking-tight text-slate-900 leading-tight break-words" dir="ltr">
          {value}
        </div>

        {subtitle && !trend && (
          <p className="text-xs text-slate-500 leading-snug">{isRtl ? translateTerm(subtitle, language) : subtitle}</p>
        )}

        {trend && (
          <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
            {trend.isPositive ? (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-md">
                <ArrowUpRight size={12} className={clsx(isRtl && "rotate-90")} /> {trend.value}
              </span>
            ) : (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-100 px-2 py-0.5 rounded-md">
                <ArrowDownRight size={12} className={clsx(isRtl && "rotate-90")} /> {trend.value}
              </span>
            )}
          </div>
        )}
      </div>

      {Icon && (
        <div className={clsx("w-8 h-8 rounded-lg border flex items-center justify-center shrink-0", scheme.bg, scheme.text, scheme.border)}>
          <Icon size={16} />
        </div>
      )}
    </div>
  );
}

// ==========================================
// 5. SummaryCardGrid
// ==========================================
interface SummaryCardGridProps {
  children: React.ReactNode;
}

export function SummaryCardGrid({ children }: SummaryCardGridProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {children}
    </div>
  );
}

// ==========================================
// 6. ActionButton
// ==========================================
interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children?: React.ReactNode;
  label?: string;
  variant?: "primary" | "secondary" | "danger" | "outline" | "ghost";
  size?: "sm" | "md";
  icon?: React.ComponentType<any>;
  loading?: boolean;
}

export function ActionButton({ 
  children, 
  label,
  variant = "primary", 
  size = "md",
  icon: Icon, 
  loading, 
  className, 
  disabled, 
  ...props 
}: ActionButtonProps) {
  const { language, isRtl } = useLanguage();
  const sizeClass = size === "sm" ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-xs sm:text-[13px]";
  const baseStyle = "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";
  
  const variants = {
    primary: "bg-brand-purple hover:bg-indigo-700 text-white shadow-xs",
    secondary: "bg-slate-900 hover:bg-slate-800 text-white shadow-xs",
    outline: "border border-brand-border bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 hover:text-slate-900 shadow-2xs",
    ghost: "bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900",
    danger: "bg-rose-600 hover:bg-rose-700 text-white shadow-xs",
  };

  const rawText = label || (typeof children === "string" ? children : null);
  const content = rawText && isRtl ? translateTerm(rawText, language) : (label || children);

  return (
    <button
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(baseStyle, sizeClass, variants[variant], className)}
      {...props}
    >
      {loading ? (
        <Loader2 size={14} className="animate-spin" />
      ) : (
        Icon && <Icon size={14} />
      )}
      {content}
    </button>
  );
}

// ==========================================
// 7. SearchFilterBar
// ==========================================
interface FilterConfig {
  name: string;
  value: string;
  options: { label: string; value: string }[];
}

interface SearchFilterBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchPlaceholder?: string;
  filters?: FilterConfig[];
  onFilterChange?: (filterName: string, value: string) => void;
  actions?: React.ReactNode;
}

export function SearchFilterBar({
  searchQuery,
  onSearchChange,
  searchPlaceholder = "Search records...",
  filters,
  onFilterChange,
  actions
}: SearchFilterBarProps) {
  const { language, isRtl } = useLanguage();
  const displayPlaceholder = isRtl
    ? (searchPlaceholder === "Search records..." ? "بحث في السجلات..." : translateTerm(searchPlaceholder, language))
    : searchPlaceholder;

  return (
    <div className="bg-white rounded-xl border border-brand-border p-3.5 shadow-xs flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
      <div className="flex flex-col sm:flex-row gap-2.5 w-full lg:w-auto flex-1">
        <div className="relative flex-1 max-w-md">
          <Search size={15} className={clsx("absolute top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none", isRtl ? "right-3" : "left-3")} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={displayPlaceholder}
            className={clsx(
              "w-full h-9 border border-brand-border rounded-lg text-xs sm:text-[13px] font-medium text-slate-900 placeholder-slate-400 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all",
              isRtl ? "pr-9 pl-3" : "pl-9 pr-3"
            )}
          />
        </div>

        {filters && filters.map((filter) => (
          <select
            key={filter.name}
            value={filter.value}
            onChange={(e) => onFilterChange && onFilterChange(filter.name, e.target.value)}
            className="h-9 border border-brand-border rounded-lg px-3 text-xs sm:text-[13px] font-medium text-slate-700 bg-white hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple cursor-pointer transition-colors"
          >
            {filter.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {isRtl ? translateTerm(opt.label, language) : opt.label}
              </option>
            ))}
          </select>
        ))}
      </div>

      {actions && <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end shrink-0">{actions}</div>}
    </div>
  );
}

// ==========================================
// 8. DataTable
// ==========================================
interface DataTableProps {
  headers: string[];
  data: any[];
  renderRow: (row: any, index: number) => React.ReactNode;
  loading?: boolean;
  emptyMessage?: string;
}

export function DataTable({ headers, data, renderRow, loading, emptyMessage = "No matching records found." }: DataTableProps) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
      <div className="overflow-x-auto">
        <table aria-busy={loading || undefined} className="w-full text-start border-collapse">
          <thead>
            <tr className="bg-slate-50/90 border-b border-brand-border">
              {headers.map((header, idx) => (
                <th key={idx} scope="col" className="px-4 py-3 text-xs font-semibold text-slate-600 text-start whitespace-nowrap">
                  {isRtl ? translateTerm(header, language) : header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm text-slate-700">
            {loading ? (
              <tr>
                <td colSpan={headers.length} className="px-6 py-12 text-center">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <Loader2 className="animate-spin text-brand-purple shrink-0" size={22} />
                    <span className="text-xs font-medium text-slate-500">
                      {isRtl ? "جاري تحميل السجلات..." : "Loading records..."}
                    </span>
                  </div>
                </td>
              </tr>
            ) : data.length === 0 ? (
              <tr>
                <td colSpan={headers.length} className="px-6 py-12 text-center text-xs font-medium text-slate-500">
                  {isRtl ? translateTerm(emptyMessage, language) : emptyMessage}
                </td>
              </tr>
            ) : (
              data.map((row, idx) => renderRow(row, idx))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==========================================
// 9. StatusBadge
// ==========================================
interface StatusBadgeProps {
  status: string;
  variant?: "success" | "warning" | "error" | "info" | "purple" | "neutral";
}

export function StatusBadge({ status, variant }: StatusBadgeProps) {
  const { language, isRtl } = useLanguage();
  const tone = variant || statusTone(status);
  const styles = {
    success: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    warning: "bg-amber-50 text-amber-800 border-amber-200/80",
    error: "bg-rose-50 text-rose-700 border-rose-200/80",
    info: "bg-blue-50 text-blue-700 border-blue-200/80",
    purple: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
    neutral: "bg-slate-100 text-slate-700 border-slate-200",
  };
  const dotStyles = {
    success: "bg-emerald-500",
    warning: "bg-amber-500",
    error: "bg-rose-500",
    info: "bg-blue-500",
    purple: "bg-indigo-500",
    neutral: "bg-slate-400",
  };

  return (
    <span
      title={status}
      className={clsx(
        "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-tight border whitespace-nowrap",
        styles[tone] || styles.neutral
      )}
    >
      <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", dotStyles[tone] || dotStyles.neutral)} aria-hidden="true" />
      {isRtl ? translateTerm(status, language) : statusLabel(status)}
    </span>
  );
}

// ==========================================
// 10. PermissionGuard
// ==========================================
interface PermissionGuardProps {
  allowedRoles: string[];
  currentRole: string;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export function PermissionGuard({ allowedRoles, currentRole, children, fallback }: PermissionGuardProps) {
  const { isRtl } = useLanguage();
  const hasPermission = allowedRoles.includes(currentRole);
  if (!hasPermission) {
    if (fallback !== undefined) return <>{fallback}</>;
    return (
      <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-6 text-center max-w-lg mx-auto">
        <ShieldAlert className="text-rose-600 mx-auto mb-3" size={28} />
        <h3 className="text-sm font-semibold text-rose-950">
          {isRtl ? "الوصول محظور" : "Access Restricted"}
        </h3>
        <p className="text-xs text-rose-700 mt-1 leading-relaxed">
          {isRtl
            ? `دورك المعتمد الحالي (${currentRole}) لا يمتلك الصلاحية لعرض أو إدارة هذا القسم. تواصل مع مدير النظام لتحديث صلاحياتك.`
            : `Your authenticated role (${currentRole}) does not have permission to view or manage this module. Contact your System Administrator if you need additional access.`}
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

// ==========================================
// 11. RestrictedValue
// ==========================================
interface RestrictedValueProps {
  value: React.ReactNode;
  allowedRoles: string[];
  currentRole: string;
  mask?: string;
}

export function RestrictedValue({ value, allowedRoles, currentRole, mask = "[RESTRICTED]" }: RestrictedValueProps) {
  const { language, isRtl } = useLanguage();
  const hasPermission = allowedRoles.includes(currentRole);
  if (!hasPermission) {
    const displayMask = isRtl
      ? (mask === "[RESTRICTED]" ? "[محظور]" : translateTerm(mask, language))
      : mask;
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200/70">
        <EyeOff size={11} /> {displayMask}
      </span>
    );
  }
  return <>{value}</>;
}

// ==========================================
// 11b. SectionCard, SegmentedTabs & ModalDialog
// ==========================================
interface SectionCardProps {
  title?: string;
  subtitle?: string;
  icon?: React.ComponentType<any>;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function SectionCard({ title, subtitle, icon: Icon, actions, children, className, bodyClassName }: SectionCardProps) {
  const { language, isRtl } = useLanguage();
  return (
    <section className={clsx("bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden", className)}>
      {(title || actions) && (
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {Icon && (
              <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200/80 text-brand-purple flex items-center justify-center shrink-0">
                <Icon size={16} />
              </div>
            )}
            <div className="min-w-0">
              {title && (
                <h2 className="text-sm font-semibold text-slate-900 truncate">
                  {isRtl ? translateTerm(title, language) : title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {isRtl ? translateTerm(subtitle, language) : subtitle}
                </p>
              )}
            </div>
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={clsx("p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

export interface SegmentedTabItem {
  id: string;
  label: string;
  count?: number;
  icon?: React.ComponentType<any>;
}

export function SegmentedTabs({
  tabs,
  activeTab,
  onChange,
  className,
  ariaLabel,
  idPrefix,
}: {
  tabs: SegmentedTabItem[];
  activeTab: string;
  onChange: (id: string) => void;
  className?: string;
  ariaLabel?: string;
  idPrefix?: string;
}) {
  const { language, isRtl } = useLanguage();
  const autoId = React.useId();
  const prefix = idPrefix || autoId;
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (!tabs.length) return;
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") {
      nextIdx = isRtl ? (idx - 1 + tabs.length) % tabs.length : (idx + 1) % tabs.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = isRtl ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = tabs.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      onChange(tabs[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel || (isRtl ? "التبويبات" : "Tabs")}
      className={clsx(
        "inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full overflow-x-auto",
        className
      )}
    >
      {tabs.map((tab, idx) => {
        const active = tab.id === activeTab;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            id={`${prefix}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={`${prefix}-panel-${tab.id}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={clsx(
              "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer",
              active
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            )}
          >
            {Icon && <Icon size={14} />}
            <span>{isRtl ? translateTerm(tab.label, language) : tab.label}</span>
            {typeof tab.count === "number" && (
              <span
                className={clsx(
                  "px-1.5 py-0.2 rounded-full text-[11px] font-semibold tabular-nums",
                  active ? "bg-indigo-50 text-brand-purple" : "bg-slate-200/80 text-slate-600"
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const { language, isRtl } = useLanguage();
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className={clsx("w-full bg-white rounded-xl border border-brand-border shadow-xl overflow-hidden", maxWidth)}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 id={titleId} className="text-sm font-semibold text-slate-900 truncate">
              {isRtl ? translateTerm(title, language) : title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {isRtl ? translateTerm(subtitle, language) : subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isRtl ? "إغلاق" : "Close"}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "primary";
  busy?: boolean;
}) {
  const { language, isRtl } = useLanguage();
  const displayMessage = isRtl ? translateTerm(message, language) : message;
  const displayCancel = isRtl ? translateTerm(cancelLabel, language) : cancelLabel;
  const displayConfirm = busy
    ? (isRtl ? translateTerm("Processing...", language) : "Processing...")
    : (isRtl ? translateTerm(confirmLabel, language) : confirmLabel);

  return (
    <ModalDialog open={open} onClose={() => { if (!busy) onClose(); }} title={title} maxWidth="max-w-md">
      <div className="space-y-4">
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{displayMessage}</p>
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <ActionButton variant="outline" size="sm" onClick={onClose} disabled={busy}>
            {displayCancel}
          </ActionButton>
          <ActionButton variant={variant === "danger" ? "danger" : "primary"} size="sm" onClick={onConfirm} loading={busy}>
            {displayConfirm}
          </ActionButton>
        </div>
      </div>
    </ModalDialog>
  );
}

// ==========================================
// 11c. ApprovalAuthorityBanner
// ==========================================
export function ApprovalAuthorityBanner({
  workflowKey,
  requiredRoles,
  roleLabel,
  currentRole,
  responsibleApprovers,
  isMakerBlocked = false,
  blockerMessage,
  compact = false,
}: {
  workflowKey?: ApprovalWorkflowKey;
  requiredRoles?: readonly string[];
  roleLabel?: string;
  currentRole: string;
  responsibleApprovers?: ResponsibleApprover[];
  isMakerBlocked?: boolean;
  blockerMessage?: string | null;
  compact?: boolean;
}) {
  const { language, isRtl } = useLanguage();
  const rule = workflowKey ? APPROVAL_ROUTING_MATRIX[workflowKey] : null;
  const roles = requiredRoles && requiredRoles.length > 0 ? requiredRoles : (rule?.primaryRoles || []);
  const formattedRoles = roleLabel && !isRtl ? roleLabel : formatRequiredRoles(roles, language);
  const roleAuthorized = workflowKey
    ? canRoleApproveWorkflow(currentRole, workflowKey)
    : roles.includes(currentRole) || ["Admin", "System Admin", "MD / Executive Director"].includes(currentRole);
  const canApproveNow = roleAuthorized && !isMakerBlocked;

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold">
          <ShieldCheck size={11} className="shrink-0" />
          <span>{isRtl ? "الدور المطلوب للاعتماد:" : "Approver Role:"}</span>
          <span>{formattedRoles}</span>
        </span>
        {responsibleApprovers && responsibleApprovers.length > 0 && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-medium">
            <Users size={11} className="text-slate-500 shrink-0" />
            <span>
              {responsibleApprovers
                .slice(0, 2)
                .map((u) => u.name)
                .join(", ")}
              {responsibleApprovers.length > 2 ? ` +${responsibleApprovers.length - 2}` : ""}
            </span>
          </span>
        )}
        {blockerMessage && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-medium">
            {blockerMessage}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="approval-authority-banner"
      className={clsx(
        "rounded-xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
        canApproveNow
          ? "bg-emerald-50/60 border-emerald-200/80"
          : "bg-amber-50/70 border-amber-200/80"
      )}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={clsx(
            "w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border",
            canApproveNow
              ? "bg-emerald-100/80 text-emerald-700 border-emerald-200"
              : "bg-amber-100/80 text-amber-700 border-amber-200"
          )}
        >
          <ShieldCheck size={16} />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-900">
              {isRtl ? "الأدوار المخولة بالاعتماد:" : "Required Approver Role(s):"}
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-slate-200 text-xs font-semibold text-brand-purple">
              {formattedRoles}
            </span>
          </div>
          {responsibleApprovers && responsibleApprovers.length > 0 && (
            <p className="text-xs text-slate-600">
              <span className="font-medium text-slate-700">
                {isRtl ? "المسؤولون عن الاعتماد:" : "Responsible Approvers:"}{" "}
              </span>
              {responsibleApprovers.map((u) => `${u.name} (${isRtl ? translateTerm(u.role, "ar") : u.role})`).join(" • ")}
            </p>
          )}
          {!canApproveNow && (
            <p className="text-xs text-amber-800">
              {blockerMessage ||
                (isMakerBlocked
                  ? isRtl
                    ? `فصل المهام: لا يمكنك اعتماد طلب قمت بإنشائه. بانتظار معتمد مستقل من (${formattedRoles}).`
                    : `Segregation of Duties: You cannot approve your own request. Directed to an independent approver in (${formattedRoles}).`
                  : isRtl
                    ? `دورك الحالي (${translateTerm(currentRole, "ar")}) لا يملك صلاحية الاعتماد. يجب أن يعتمد هذا الطلب: ${formattedRoles}.`
                    : `Your active role (${currentRole}) is view-only for this gate. Approval must be granted by: ${formattedRoles}.`)}
            </p>
          )}
        </div>
      </div>
      <div className="shrink-0">
        <span
          className={clsx(
            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap",
            canApproveNow
              ? "bg-emerald-100 text-emerald-800 border-emerald-200"
              : "bg-amber-100 text-amber-900 border-amber-200"
          )}
        >
          {canApproveNow
            ? isRtl
              ? "مخول بالاعتماد"
              : "Authorized to Approve"
            : isMakerBlocked
              ? isRtl
                ? "بانتظار معتمد مستقل"
                : "Independent Approver Required"
              : isRtl
                ? "بانتظار صاحب الصلاحية"
                : "Awaiting Approver Role"}
        </span>
      </div>
    </div>
  );
}

// ==========================================
// 12. FullPageForm
// ==========================================
interface FullPageFormProps {
  title: string;
  onSubmit: (e: React.FormEvent) => void;
  children: React.ReactNode;
  actions?: React.ReactNode;
  onCancel?: () => void;
}

export function FullPageForm({ title, onSubmit, children, actions, onCancel }: FullPageFormProps) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="bg-brand-card rounded-xl border border-brand-border shadow-xs overflow-hidden w-full">
      <div className="border-b border-brand-border px-6 py-4 bg-slate-50">
        <h2 className="text-sm font-bold text-brand-text-primary">
          {isRtl ? translateTerm(title, language) : title}
        </h2>
      </div>
      <form onSubmit={onSubmit} className="p-6 space-y-5">
        {children}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-border">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary transition-colors cursor-pointer"
            >
              {isRtl ? "إلغاء" : "Cancel"}
            </button>
          )}
          {actions ? actions : (
            <ActionButton type="submit" variant="primary">
              {isRtl ? "حفظ التغييرات" : "Save Changes"}
            </ActionButton>
          )}
        </div>
      </form>
    </div>
  );
}

// ==========================================
// 13. LinkedRecordsPanel
// ==========================================
interface LinkedRecord {
  id: string | number;
  label: string;
  description?: string;
  link?: string;
  status?: string;
}

interface LinkedRecordsPanelProps {
  title: string;
  records: LinkedRecord[];
  icon?: React.ComponentType<any>;
  onRecordClick?: (record: LinkedRecord) => void;
}

export function LinkedRecordsPanel({ title, records, icon: Icon, onRecordClick }: LinkedRecordsPanelProps) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-secondary">
        {isRtl ? translateTerm(title, language) : title}
      </h3>
      {records.length === 0 ? (
        <p className="text-xs text-brand-text-secondary italic">
          {isRtl ? "لا توجد سجلات مرتبطة." : "No linked records found."}
        </p>
      ) : (
        <div className="divide-y divide-brand-border">
          {records.map((rec) => {
            const content = (
              <div className="flex items-center justify-between py-3 hover:bg-slate-50 px-2 rounded-lg transition-colors cursor-pointer">
                <div className="flex items-start gap-2.5">
                  {Icon && <Icon size={16} className="text-brand-purple mt-0.5 shrink-0" />}
                  <div>
                    <h4 className="text-xs font-bold text-brand-text-primary">{rec.label}</h4>
                    {rec.description && <p className="text-[11px] text-brand-text-secondary mt-0.5">{rec.description}</p>}
                  </div>
                </div>
                {rec.status && <StatusBadge status={rec.status} />}
              </div>
            );

            if (rec.link) {
              return (
                <Link key={rec.id} to={rec.link} className="block">
                  {content}
                </Link>
              );
            }

            return (
              <button
                key={rec.id}
                type="button"
                onClick={() => onRecordClick && onRecordClick(rec)}
                className="w-full text-start block cursor-pointer"
              >
                {content}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 14. DocumentPanel
// ==========================================
export interface DocItem {
  id: string;
  name: string;
  size?: string;
  date?: string;
  url?: string;
}

interface DocumentPanelProps {
  documents: DocItem[];
  onUpload?: (file: File) => void;
  onDelete?: (id: string) => void;
  onDownload?: (doc: DocItem) => void;
}

export function DocumentPanel({ documents, onUpload, onDelete, onDownload }: DocumentPanelProps) {
  const { language, isRtl } = useLanguage();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0] && onUpload) {
      onUpload(e.target.files[0]);
    }
  };

  return (
    <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-secondary">
          {isRtl ? translateTerm("Scope Documents & Blueprints", language) : "Scope Documents & Blueprints"}
        </h3>
        {onUpload && (
          <div>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              className="hidden"
            />
            <ActionButton
              variant="outline"
              icon={UploadCloud}
              onClick={() => fileInputRef.current?.click()}
            >
              Upload
            </ActionButton>
          </div>
        )}
      </div>

      {documents.length === 0 ? (
        <div className="border border-dashed border-brand-border rounded-xl p-8 text-center text-xs text-brand-text-secondary">
          {isRtl ? "لا توجد مستندات مرفقة. ارفع ملفاً للبدء." : "No documents attached. Upload a file to get started."}
        </div>
      ) : (
        <div className="space-y-2">
          {documents.map((doc) => (
            <div key={doc.id} className="flex items-center justify-between p-3 border border-brand-border rounded-lg bg-slate-50 hover:bg-white transition-all">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText size={18} className="text-brand-purple shrink-0" />
                <div className="min-w-0">
                  <span className="text-xs font-bold text-brand-text-primary block truncate">{doc.name}</span>
                  <div className="flex items-center gap-2 text-[10px] text-brand-text-secondary mt-0.5 font-medium">
                    {doc.size && <span>{doc.size}</span>}
                    {doc.size && doc.date && <span>•</span>}
                    {doc.date && <span>{doc.date}</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onDownload && (
                  <button
                    type="button"
                    onClick={() => onDownload(doc)}
                    className="p-1.5 hover:text-brand-blue text-brand-text-secondary transition-colors cursor-pointer"
                    title={isRtl ? "تحميل" : "Download"}
                    aria-label={isRtl ? "تحميل" : "Download"}
                  >
                    <Download size={14} />
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete(doc.id)}
                    className="p-1.5 hover:text-rose-600 text-brand-text-secondary transition-colors cursor-pointer"
                    title={isRtl ? "حذف" : "Delete"}
                    aria-label={isRtl ? "حذف" : "Delete"}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 15. TimelinePanel
// ==========================================
interface TimelineEvent {
  date: string;
  title: string;
  description?: string;
  icon?: React.ComponentType<any>;
  color?: string;
}

interface TimelinePanelProps {
  events: TimelineEvent[];
}

export function TimelinePanel({ events }: TimelinePanelProps) {
  const { language, isRtl } = useLanguage();

  return (
    <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-secondary font-sans">
        {isRtl ? "الجدول الزمني لأنشطة التدقيق" : "Audit Activity Timeline"}
      </h3>
      {events.length === 0 ? (
        <p className="text-xs text-brand-text-secondary italic">
          {isRtl ? "لا توجد أحداث في الجدول الزمني." : "No timeline events found."}
        </p>
      ) : (
        <div className={clsx(
          "relative border-brand-border space-y-6 py-2",
          isRtl ? "border-r-2 mr-2.5 pr-6" : "border-l-2 ml-2.5 pl-6"
        )}>
          {events.map((ev, idx) => {
            const Icon = ev.icon || Calendar;
            return (
              <div key={idx} className="relative">
                {/* Timeline Dot Icon */}
                <div className={clsx(
                  "absolute top-0.5 rounded-full p-1.5 border border-white shrink-0 text-white shadow-xs",
                  isRtl ? "-right-[35px]" : "-left-[35px]",
                  ev.color || "bg-brand-purple"
                )}>
                  <Icon size={12} />
                </div>
                <div>
                  <span className="text-[10px] font-mono font-bold text-brand-text-secondary block mb-0.5">{ev.date}</span>
                  <h4 className="text-xs font-extrabold text-brand-text-primary">
                    {isRtl ? translateTerm(ev.title, language) : ev.title}
                  </h4>
                  {ev.description && (
                    <p className="text-xs text-brand-text-secondary mt-1">
                      {isRtl ? translateTerm(ev.description, language) : ev.description}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 16. AuditTrailPanel
// ==========================================
interface AuditLogItem {
  id: string;
  action: string;
  user: string;
  timestamp: string;
  details?: string;
}

interface AuditTrailPanelProps {
  logs: AuditLogItem[];
}

export function AuditTrailPanel({ logs }: AuditTrailPanelProps) {
  const { language, isRtl } = useLanguage();
  return (
    <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
      <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-secondary">
        {isRtl ? translateTerm("Security & Compliance Audit Trail", language) : "Security & Compliance Audit Trail"}
      </h3>
      {logs.length === 0 ? (
        <p className="text-xs text-brand-text-secondary italic">
          {isRtl ? "لا توجد سجلات تدقيق." : "No audit records."}
        </p>
      ) : (
        <div className="space-y-3">
          {logs.map((log) => (
            <div key={log.id} className="text-xs border-s-2 border-brand-blue ps-3 py-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-brand-text-primary">
                  {isRtl ? translateTerm(log.action, language) : log.action}
                </span>
                <span className="text-[10px] text-brand-text-secondary font-mono tabular-nums">{log.timestamp}</span>
              </div>
              <p className="text-[11px] text-brand-text-secondary">
                {isRtl ? "بواسطة " : "By "}
                <span className="font-semibold text-brand-text-primary">{log.user}</span>
                {log.details && <span className="ms-1">• {log.details}</span>}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// 17. LoadingSkeleton
// ==========================================
interface LoadingSkeletonProps {
  rows?: number;
  cols?: number;
}

export function LoadingSkeleton({ rows = 4, cols = 4 }: LoadingSkeletonProps) {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 bg-slate-200 rounded w-1/4 mb-6"></div>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
        {[...Array(cols)].map((_, i) => (
          <div key={i} className="h-24 bg-slate-200 rounded-xl border border-slate-100"></div>
        ))}
      </div>
      <div className="h-12 bg-slate-200 rounded-xl border border-slate-100 w-full mt-6"></div>
      <div className="space-y-2">
        {[...Array(rows)].map((_, i) => (
          <div key={i} className="h-10 bg-slate-200 rounded-lg w-full"></div>
        ))}
      </div>
    </div>
  );
}

// ==========================================
// 18. EmptyState
// ==========================================
interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ComponentType<any>;
  action?: React.ReactNode;
}

export function EmptyState({ title, description, icon: Icon = FileText, action }: EmptyStateProps) {
  const { language, isRtl } = useLanguage();
  const displayTitle = (title === "No records found" || title === "No matching records found." || title === "No matching records found")
    ? (isRtl ? "لا توجد سجلات مطابقة" : title)
    : (isRtl ? translateTerm(title, language) : title);
  const displayDescription = description && isRtl ? translateTerm(description, language) : description;

  return (
    <div className="bg-brand-card rounded-xl border border-brand-border p-12 text-center max-w-xl mx-auto flex flex-col items-center justify-center space-y-4">
      <div className="p-4 rounded-full bg-slate-100 text-brand-text-secondary">
        <Icon size={36} />
      </div>
      <h3 className="text-sm font-bold text-brand-text-primary">{displayTitle}</h3>
      {displayDescription && <p className="text-xs text-brand-text-secondary max-w-md">{displayDescription}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

// ==========================================
// 19. ErrorPanel
// ==========================================
interface ErrorPanelProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorPanel({ message, onRetry }: ErrorPanelProps) {
  const { isRtl } = useLanguage();
  return (
    <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-5 flex items-start gap-3.5 max-w-2xl mx-auto">
      <ShieldAlert className="text-rose-600 shrink-0 mt-0.5" size={20} />
      <div className="flex-1 space-y-1">
        <h4 className="text-xs font-bold text-rose-950">
          {isRtl ? "حدث خطأ في النظام" : "System Error Occurred"}
        </h4>
        <p className="text-xs text-rose-700">{message}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="text-xs font-extrabold text-brand-purple hover:underline pt-1.5 block cursor-pointer"
          >
            {isRtl ? "إعادة المحاولة" : "Retry Request"}
          </button>
        )}
      </div>
    </div>
  );
}

// ==========================================
// Pagination Component
// ==========================================
export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ currentPage, totalPages, totalItems, pageSize, onPageChange }: PaginationProps) {
  const { isRtl } = useLanguage();
  if (totalItems === 0) return null;

  const startItem = (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <div className="flex flex-wrap gap-3 items-center justify-between px-5 py-3.5 border-t border-brand-border bg-white rounded-b-xl">
      <div className="text-xs text-slate-500">
        {isRtl ? (
          <>عرض <span className="font-semibold text-slate-900 tabular-nums">{startItem}</span> إلى <span className="font-semibold text-slate-900 tabular-nums">{endItem}</span> من أصل <span className="font-semibold text-slate-900 tabular-nums">{totalItems}</span> سجل</>
        ) : (
          <>Showing <span className="font-semibold text-slate-900 tabular-nums">{startItem}</span> to <span className="font-semibold text-slate-900 tabular-nums">{endItem}</span> of <span className="font-semibold text-slate-900 tabular-nums">{totalItems}</span> results</>
        )}
      </div>
      <div className="flex gap-2">
        <button
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage <= 1}
          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {isRtl ? "السابق" : "Previous"}
        </button>
        <button
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage >= totalPages}
          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {isRtl ? "التالي" : "Next"}
        </button>
      </div>
    </div>
  );
}

// ==========================================
// FormError & FormSuccess
// ==========================================
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-center gap-2.5 px-4 py-3 bg-rose-50 border border-rose-200/80 rounded-xl text-rose-700 text-xs font-medium">
      <AlertCircle size={15} className="shrink-0 text-rose-600" />
      <span>{message}</span>
    </div>
  );
}
export function FormSuccess({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="status" aria-live="polite" className="flex items-start gap-2.5 px-4 py-3 bg-emerald-50 border border-emerald-200/80 rounded-xl text-emerald-800 text-xs font-medium whitespace-pre-wrap select-text">
      <CheckCircle size={15} className="shrink-0 mt-0.5 text-emerald-600" />
      <div className="flex-1">{message}</div>
    </div>
  );
}

// ==========================================
// Enterprise Standard WorkflowStepper
// ==========================================
export interface WorkflowStep {
  id?: string;
  stepNumber?: number;
  label?: string;
  title?: string;
  subtitle?: string;
  description?: string;
  href?: string;
  onClick?: () => void;
  state?: "completed" | "current" | "upcoming" | "rejected";
  status?: string;
}

interface WorkflowStepperProps {
  steps: WorkflowStep[];
  currentStepId?: string;
  className?: string;
  title?: string;
}

export function WorkflowStepper({ steps, currentStepId, className, title }: WorkflowStepperProps) {
  const { language, isRtl } = useLanguage();
  const completedCount = steps.filter(s => s.state === "completed").length;
  const totalSteps = steps.length;

  return (
    <div className={clsx("w-full bg-white border border-brand-border rounded-xl p-4 shadow-xs", className)}>
      {title && (
        <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-100">
          <span className="text-xs font-semibold text-slate-600">
            {isRtl ? translateTerm(title, language) : title}
          </span>
          <span className="text-xs text-slate-500 font-medium tabular-nums">
            {completedCount} {isRtl ? "من أصل" : "of"} {totalSteps} {isRtl ? "خطوات مكتملة" : "Steps Complete"}
          </span>
        </div>
      )}
      <div className="w-full overflow-x-auto pb-0.5">
        <ol className="flex items-center min-w-max lg:min-w-0 gap-2 w-full">
          {steps.map((step, idx) => {
            const stepNum = step.stepNumber ?? (idx + 1);
            const rawStepText = step.label || step.title || (isRtl ? `خطوة ${stepNum}` : `Step ${stepNum}`);
            const rawStepSub = step.subtitle || step.description;
            const stepText = isRtl ? translateTerm(rawStepText, language) : rawStepText;
            const stepSub = rawStepSub ? (isRtl ? translateTerm(rawStepSub, language) : rawStepSub) : undefined;
            const stepState = step.state || (step.status) || "upcoming";
            const isCurrent = stepState === "current" || (currentStepId && step.id === currentStepId);
            const isCompleted = stepState === "completed";
            const isRejected = stepState === "rejected";
            const isUpcoming = !isCurrent && !isCompleted && !isRejected;

            const stateBadgeText = isCurrent
              ? (isRtl ? "الحالي" : "Active")
              : isCompleted
              ? (isRtl ? "مكتمل" : "Done")
              : isRejected
              ? (isRtl ? "مرفوض" : "Rejected")
              : (isRtl ? "خطوة" : "Step");

            const content = (
              <div
                className={clsx(
                  "flex items-center gap-2.5 px-3 py-2 rounded-lg border transition-all text-start",
                  isCurrent && "bg-indigo-50/70 border-brand-purple/60 ring-2 ring-indigo-500/15",
                  isCompleted && "bg-emerald-50/50 border-emerald-200/80 text-emerald-900 hover:bg-emerald-50",
                  isRejected && "bg-rose-50/60 border-rose-200 text-rose-900",
                  isUpcoming && "bg-slate-50/70 border-slate-200/80 text-slate-600 hover:bg-slate-100/80"
                )}
              >
                <div
                  className={clsx(
                    "w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0",
                    isCurrent && "bg-brand-purple text-white",
                    isCompleted && "bg-emerald-600 text-white",
                    isRejected && "bg-rose-600 text-white",
                    isUpcoming && "bg-white border border-slate-300 text-slate-500"
                  )}
                >
                  {isCompleted ? "✓" : isRejected ? "✕" : stepNum}
                </div>
                <div className="min-w-0 pe-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={clsx(
                        "text-xs font-semibold truncate",
                        isCurrent && "text-brand-purple",
                        isCompleted && "text-emerald-800",
                        isRejected && "text-rose-800",
                        isUpcoming && "text-slate-700"
                      )}
                    >
                      {stepText}
                    </span>
                    <span
                      className={clsx(
                        "px-1.5 py-0.2 text-[10px] font-semibold rounded-md",
                        isCurrent && "bg-indigo-100 text-brand-purple",
                        isCompleted && "bg-emerald-100 text-emerald-700",
                        isRejected && "bg-rose-100 text-rose-700",
                        isUpcoming && "bg-slate-200/70 text-slate-500"
                      )}
                    >
                      {stateBadgeText}
                    </span>
                  </div>
                  {stepSub && (
                    <p className="text-[11px] text-slate-500 truncate max-w-[180px] mt-0.5">
                      {stepSub}
                    </p>
                  )}
                </div>
              </div>
            );

            return (
              <li key={step.id || idx} aria-current={isCurrent ? "step" : undefined} className="flex items-center gap-2 flex-1 lg:min-w-0">
                {step.href ? (
                  <Link to={step.href} className="block w-full focus:outline-none focus:ring-2 focus:ring-brand-purple/30 rounded-lg">
                    {content}
                  </Link>
                ) : step.onClick ? (
                  <button type="button" onClick={step.onClick} className="block w-full text-start focus:outline-none focus:ring-2 focus:ring-brand-purple/30 rounded-lg cursor-pointer">
                    {content}
                  </button>
                ) : (
                  <div className="block w-full">{content}</div>
                )}
                {idx < steps.length - 1 && (
                  <ChevronRight size={14} className={clsx("text-slate-300 shrink-0 hidden lg:block", isRtl && "rotate-180")} />
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

// ==========================================
// WorkflowPrerequisiteBanner
// ==========================================
export function WorkflowPrerequisiteBanner({
  title,
  stageTitle,
  message,
  currentStatus,
  targetAction,
  actionLabel,
  actionHref
}: {
  title?: string;
  stageTitle?: string;
  message?: string;
  currentStatus?: string;
  targetAction?: string;
  actionLabel?: string;
  actionHref?: string;
}) {
  const displayTitle = stageTitle || title || "Prerequisite Required / مرحلة مسبقة مطلوبة";
  return (
    <div className="w-full bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4 flex items-start gap-3 text-amber-900 shadow-xs">
      <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
      <div className="text-xs flex-1">
        <h4 className="font-bold text-amber-800 text-sm mb-0.5">{displayTitle}</h4>
        <p className="text-amber-700">
          {message || `This workflow step is accessible for review and preparation. Action "${targetAction || 'submission'}" will be unlocked once prerequisite stages are completed.`}
          {currentStatus && <span className="block mt-1 font-semibold text-amber-900">Current Record Status: {currentStatus}</span>}
        </p>
        {actionLabel && actionHref && (
          <div className="mt-2">
            <Link to={actionHref} className="inline-flex items-center gap-1 font-bold text-amber-900 underline hover:text-amber-950">
              {actionLabel} →
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

// ==========================================
// Domain Workflow Helpers
// ==========================================
export function getRfqWorkflowSteps(rfqId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isDeclined = statusUpper === "DECLINED";

  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);

  let step2State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (isDeclined) {
    step2State = "rejected";
  } else if (statusUpper === "PENDING REVIEW") {
    step2State = "current";
  } else if (isAtLeast(["ACCEPTED", "ASSIGNED", "ON SOURCING", "PROPOSAL PREPARATION", "CLOSED WON", "CLOSED LOST"])) {
    step2State = "completed";
  }

  let step3State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "ACCEPTED") {
    step3State = "current";
  } else if (isAtLeast(["ASSIGNED", "ON SOURCING", "PROPOSAL PREPARATION", "CLOSED WON", "CLOSED LOST"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (["ASSIGNED", "ON SOURCING"].includes(statusUpper)) {
    step4State = "current";
  } else if (isAtLeast(["PROPOSAL PREPARATION", "CLOSED WON", "CLOSED LOST"])) {
    step4State = "completed";
  }

  let step5State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "PROPOSAL PREPARATION") {
    step5State = "current";
  } else if (isAtLeast(["CLOSED WON", "CLOSED LOST"])) {
    step5State = "completed";
  }

  let step6State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "CLOSED WON") {
    step6State = "completed";
  } else if (statusUpper === "PROPOSAL PREPARATION") {
    step6State = "current";
  }

  return [
    { id: "overview", stepNumber: 1, label: "Enquiry Intake", subtitle: "Specifications & Scope", href: `/rfqs/${rfqId}`, state: activeStepId === "overview" ? "current" : "completed" },
    { id: "review", stepNumber: 2, label: "Screening & Review", subtitle: "Acceptance & Qualification", href: `/rfqs/${rfqId}/review`, state: activeStepId === "review" ? "current" : step2State },
    { id: "assignment", stepNumber: 3, label: "Team Assignment", subtitle: "Lead & Technical Sourcing", href: `/rfqs/${rfqId}/assignment`, state: activeStepId === "assignment" ? "current" : step3State },
    { id: "sourcing", stepNumber: 4, label: "Sourcing & Estimation", subtitle: "Fleet, Labour & Materials", href: `/rfqs/${rfqId}/sourcing`, state: activeStepId === "sourcing" ? "current" : step4State },
    { id: "transaction", stepNumber: 5, label: "Quotation & Costing", subtitle: "Financial Margin Ledger", href: `/rfqs/${rfqId}/transaction`, state: activeStepId === "transaction" ? "current" : step5State },
    { id: "handover", stepNumber: 6, label: "Proposal Handover", subtitle: "Chat & Final Bid Package", href: `/rfqs/${rfqId}/create-proposal`, state: activeStepId === "handover" ? "current" : step6State },
  ];
}

export function getProposalWorkflowSteps(proposalId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isRejected = statusUpper === "REJECTED" || statusUpper === "LOST";

  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);

  let step3State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (isRejected && statusUpper === "REJECTED") {
    step3State = "rejected";
  } else if (["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING"].includes(statusUpper)) {
    step3State = "current";
  } else if (isAtLeast(["APPROVED", "READY_FOR_SUBMISSION", "SUBMITTED", "ACCEPTED", "WON", "CONVERTED", "CONVERTED_TO_CONTRACT"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (["APPROVED", "READY_FOR_SUBMISSION"].includes(statusUpper)) {
    step4State = "current";
  } else if (isAtLeast(["SUBMITTED", "ACCEPTED", "WON", "CONVERTED", "CONVERTED_TO_CONTRACT"])) {
    step4State = "completed";
  }

  let step5State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (statusUpper === "LOST") {
    step5State = "rejected";
  } else if (statusUpper === "SUBMITTED") {
    step5State = "current";
  } else if (isAtLeast(["ACCEPTED", "WON", "CONVERTED", "CONVERTED_TO_CONTRACT"])) {
    step5State = "completed";
  }

  let step6State: "completed" | "current" | "upcoming" = "upcoming";
  if (["REVISION_STAGE", "REVISION"].includes(statusUpper)) {
    step6State = "current";
  } else if (isAtLeast(["WON", "CONVERTED", "CONVERTED_TO_CONTRACT"])) {
    step6State = "completed";
  }

  let step7State: "completed" | "current" | "upcoming" = "upcoming";
  if (["WON", "ACCEPTED"].includes(statusUpper)) {
    step7State = "current";
  } else if (isAtLeast(["CONVERTED", "CONVERTED_TO_CONTRACT"])) {
    step7State = "completed";
  }

  return [
    { id: "overview", stepNumber: 1, label: "Draft & Overview", subtitle: "Commercial Dossier", href: `/proposals/${proposalId}`, state: activeStepId === "overview" ? "current" : "completed" },
    { id: "transaction", stepNumber: 2, label: "Quotation Ledger", subtitle: "Breakdown & Rate Card", href: `/proposals/${proposalId}/transaction`, state: activeStepId === "transaction" ? "current" : "completed" },
    { id: "approval", stepNumber: 3, label: "Internal Approval", subtitle: "Executive Risk & Pricing", href: `/proposals/${proposalId}/approval`, state: activeStepId === "approval" ? "current" : step3State },
    { id: "submission", stepNumber: 4, label: "Client Submission", subtitle: "Dispatch Formal Quotation", href: `/proposals/${proposalId}/submission`, state: activeStepId === "submission" ? "current" : step4State },
    { id: "follow-up", stepNumber: 5, label: "Follow-Up & Win/Loss", subtitle: "Negotiation & Outcome", href: `/proposals/${proposalId}/follow-up`, state: activeStepId === "follow-up" ? "current" : step5State },
    { id: "revision", stepNumber: 6, label: "Revisions & History", subtitle: "Version Snapshots", href: `/proposals/${proposalId}/revision`, state: activeStepId === "revision" ? "current" : step6State },
    { id: "convert", stepNumber: 7, label: "Convert to Contract", subtitle: "Binding Agreement Handover", href: `/proposals/${proposalId}/convert-to-contract`, state: activeStepId === "convert" ? "current" : step7State },
  ];
}

export function getContractWorkflowSteps(contractId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isRejected = statusUpper === "REJECTED";
  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);

  let step2State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (isRejected) {
    step2State = "rejected";
  } else if (["PENDING_APPROVAL", "SUBMITTED"].includes(statusUpper)) {
    step2State = "current";
  } else if (isAtLeast(["APPROVED", "ACTIVE", "COMPLETED"])) {
    step2State = "completed";
  }

  let step3State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "APPROVED") {
    step3State = "current";
  } else if (isAtLeast(["ACTIVE", "COMPLETED"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (isAtLeast(["ACTIVE", "COMPLETED"])) {
    step4State = "completed";
  }

  return [
    { id: "overview", stepNumber: 1, label: "Contract Draft & Terms", subtitle: "Legal Master & Clauses", href: `/contracts/${contractId}`, state: activeStepId === "overview" ? "current" : "completed" },
    { id: "approval", stepNumber: 2, label: "Legal & Exec Approval", subtitle: "Compliance Sign-off", href: `/contracts/${contractId}/approval`, state: activeStepId === "approval" ? "current" : step2State },
    { id: "activate", stepNumber: 3, label: "Contract Activation", subtitle: "Execution & Countersign", href: `/contracts/${contractId}/activate`, state: activeStepId === "activate" ? "current" : step3State },
    { id: "scope-routing", stepNumber: 4, label: "Scope Routing", subtitle: "Division Allocation", href: `/contracts/${contractId}/scope-routing`, state: activeStepId === "scope-routing" ? "current" : step4State },
    { id: "projects", stepNumber: 5, label: "Projects Handover", subtitle: "Generate Flight Operations", href: `/projects/new?contractId=${contractId}`, state: activeStepId === "projects" ? "current" : "upcoming" },
  ];
}

export function getInvoiceWorkflowSteps(invoiceId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);
  const isCancelled = statusUpper === "CANCELLED";
  const isIssuedOrBeyond = isAtLeast(["ISSUED", "CLEARED", "REPORTED", "UNPAID", "PARTIAL", "OVERDUE", "PAID"]);

  let step2State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (isCancelled) {
    step2State = "rejected";
  } else if (statusUpper === "DRAFT") {
    step2State = "current";
  } else if (isIssuedOrBeyond) {
    step2State = "completed";
  }

  let step3State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "ISSUED") {
    step3State = "current";
  } else if (isAtLeast(["CLEARED", "REPORTED", "UNPAID", "PARTIAL", "OVERDUE", "PAID"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "PAID") {
    step4State = "completed";
  } else if (isAtLeast(["UNPAID", "PARTIAL", "OVERDUE", "CLEARED", "REPORTED"])) {
    step4State = "current";
  }

  const step5State: "completed" | "current" | "upcoming" | "rejected" = isCancelled
    ? "rejected"
    : statusUpper === "PAID"
      ? "completed"
      : "upcoming";

  return [
    { id: "draft", stepNumber: 1, label: "Line Verification", subtitle: "Bill of Quantities Check", href: invoiceId ? `/finance/invoices/${invoiceId}` : undefined, state: activeStepId === "draft" ? "current" : "completed" },
    { id: "issue", stepNumber: 2, label: "Issuance & GL Posting", subtitle: "General Ledger Posting", href: invoiceId ? `/finance/invoices/${invoiceId}` : undefined, state: activeStepId === "issue" ? "current" : step2State },
    { id: "zatca", stepNumber: 3, label: "ZATCA Clearance & QR", subtitle: "Phase 2 Cryptographic TLV", href: invoiceId ? `/finance/invoices/${invoiceId}` : undefined, state: activeStepId === "zatca" ? "current" : step3State },
    { id: "payment", stepNumber: 4, label: "Payment Collection", subtitle: "Wire & Bank Reconciliation", href: invoiceId ? `/finance/invoices/${invoiceId}` : undefined, state: activeStepId === "payment" ? "current" : step4State },
    { id: "audit", stepNumber: 5, label: "Audit & Cancellation Control", subtitle: "Statutory SOCPA Trail", href: invoiceId ? `/finance/invoices/${invoiceId}` : undefined, state: activeStepId === "audit" ? "current" : step5State },
  ];
}

export function getManpowerRequirementWorkflowSteps(reqId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);

  let step2State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (statusUpper === "REJECTED") {
    step2State = "rejected";
  } else if (statusUpper === "PENDING_APPROVAL") {
    step2State = "current";
  } else if (isAtLeast(["APPROVED", "ACTIVE", "RESOURCE_MATCHING", "FULFILLED", "COMPLETED"])) {
    step2State = "completed";
  }

  let step3State: "completed" | "current" | "upcoming" = "upcoming";
  if (["APPROVED", "RESOURCE_MATCHING"].includes(statusUpper)) {
    step3State = "current";
  } else if (isAtLeast(["ACTIVE", "FULFILLED", "COMPLETED"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "ACTIVE") {
    step4State = "current";
  } else if (isAtLeast(["FULFILLED", "COMPLETED"])) {
    step4State = "completed";
  }

  return [
    { id: "overview", stepNumber: 1, label: "Requisition Overview", subtitle: "Demand Specs & Roles", href: `/manpower/requirements/${reqId}`, state: activeStepId === "overview" ? "current" : "completed" },
    { id: "approval", stepNumber: 2, label: "Approval Gate", subtitle: "Departmental Verification", href: `/manpower/requirements/${reqId}?tab=APPROVAL`, state: activeStepId === "approval" ? "current" : step2State },
    { id: "matching", stepNumber: 3, label: "Worker Matching & Selection", subtitle: "Skill & Availability Pool", href: `/manpower/requirements/${reqId}/matching`, state: activeStepId === "matching" ? "current" : step3State },
    { id: "mobilization", stepNumber: 4, label: "Mobilization", subtitle: "Transport & Gate Passes", href: `/manpower/requirements/${reqId}?tab=MOBILIZATION`, state: activeStepId === "mobilization" ? "current" : step4State },
    { id: "timesheet", stepNumber: 5, label: "Timesheets", subtitle: "Daily Tracking & Approval", href: `/manpower/requirements/${reqId}?tab=TIMESHEET`, state: activeStepId === "timesheet" ? "current" : (isAtLeast(["ACTIVE", "FULFILLED", "COMPLETED"]) ? "current" : "upcoming") },
    { id: "documents", stepNumber: 6, label: "Documents & Audit", subtitle: "Compliance & Approvals", href: `/manpower/requirements/${reqId}?tab=DOCUMENTS`, state: activeStepId === "documents" ? "current" : (isAtLeast(["ACTIVE", "FULFILLED", "COMPLETED"]) ? "completed" : "upcoming") },
  ];
}

export function getPoWorkflowSteps(poId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);

  let step2State: "completed" | "current" | "upcoming" | "rejected" = "upcoming";
  if (statusUpper === "REJECTED") {
    step2State = "rejected";
  } else if (["PENDING_APPROVAL", "DRAFT"].includes(statusUpper)) {
    step2State = statusUpper === "PENDING_APPROVAL" ? "current" : "upcoming";
  } else if (isAtLeast(["APPROVED", "ORDERED", "DISPATCHED", "GRN_PENDING", "FULLY_RECEIVED", "RECEIVED", "CLOSED"])) {
    step2State = "completed";
  }

  let step3State: "completed" | "current" | "upcoming" = "upcoming";
  if (["APPROVED"].includes(statusUpper)) {
    step3State = "current";
  } else if (isAtLeast(["ORDERED", "DISPATCHED", "GRN_PENDING", "FULLY_RECEIVED", "RECEIVED", "CLOSED"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (["ORDERED", "DISPATCHED", "GRN_PENDING"].includes(statusUpper)) {
    step4State = "current";
  } else if (isAtLeast(["FULLY_RECEIVED", "RECEIVED", "CLOSED"])) {
    step4State = "completed";
  }

  let step5State: "completed" | "current" | "upcoming" = "upcoming";
  if (["FULLY_RECEIVED", "RECEIVED"].includes(statusUpper)) {
    step5State = "current";
  } else if (isAtLeast(["CLOSED"])) {
    step5State = "completed";
  }

  return [
    { id: "draft", stepNumber: 1, label: "Draft & Line Items", subtitle: "Supplier & Item Breakdown", href: `/procurement/pos/${poId}`, state: activeStepId === "draft" ? "current" : "completed" },
    { id: "approval", stepNumber: 2, label: "Executive Approval", subtitle: "Internal Signature & Budget", href: `/procurement/pos/${poId}/approval`, state: activeStepId === "approval" ? "current" : step2State },
    { id: "dispatch", stepNumber: 3, label: "Supplier Dispatch", subtitle: "Formal Order Dispatch", href: `/procurement/pos/${poId}`, state: activeStepId === "dispatch" ? "current" : step3State },
    { id: "grn", stepNumber: 4, label: "Goods Received Note (GRN)", subtitle: "Warehouse Receipt & Verification", href: `/procurement/pos/${poId}/grn`, state: activeStepId === "grn" ? "current" : step4State },
    { id: "matching", stepNumber: 5, label: "3-Way Match & Vendor Invoice", subtitle: "0% Price / 5% Qty Tolerance", href: `/procurement/pos/${poId}`, state: activeStepId === "matching" ? "current" : step5State },
  ];
}

export function getMaterialWorkflowSteps(materialId: string, activeStepId: string): WorkflowStep[] {
  return [
    { id: "master", stepNumber: 1, label: "Material Master & Valuation", subtitle: "SKU, Category & Valuation", href: `/materials/${materialId}`, state: activeStepId === "master" ? "current" : "completed" },
    { id: "receive", stepNumber: 2, label: "Receive Stock Intake", subtitle: "Log Inbound Shipments", href: `/materials/${materialId}/receive`, state: activeStepId === "receive" ? "current" : "upcoming" },
    { id: "issue", stepNumber: 3, label: "Issue Stock Outtake", subtitle: "Job Allocation & Site Dispatch", href: `/materials/${materialId}/issue`, state: activeStepId === "issue" ? "current" : "upcoming" },
    { id: "history", stepNumber: 4, label: "Movement & Audit History", subtitle: "FIFO / Average Cost Ledger", href: `/materials/${materialId}`, state: activeStepId === "history" ? "current" : "upcoming" },
  ];
}

export function getPayrollBatchWorkflowSteps(batchId: string, currentStatus: string, activeStepId: string): WorkflowStep[] {
  const statusUpper = (currentStatus || "").toUpperCase();
  const isAtLeast = (target: string[]) => target.map(t => t.toUpperCase()).includes(statusUpper);

  let step2State: "completed" | "current" | "upcoming" = "upcoming";
  if (["DRAFT", "PENDING_APPROVAL"].includes(statusUpper)) {
    step2State = "current";
  } else if (isAtLeast(["APPROVED", "PAID", "DISBURSED"])) {
    step2State = "completed";
  }

  let step3State: "completed" | "current" | "upcoming" = "upcoming";
  if (statusUpper === "APPROVED") {
    step3State = "current";
  } else if (isAtLeast(["PAID", "DISBURSED"])) {
    step3State = "completed";
  }

  let step4State: "completed" | "current" | "upcoming" = "upcoming";
  if (isAtLeast(["APPROVED", "PAID", "DISBURSED"])) {
    step4State = "completed";
  }

  return [
    { id: "compile", stepNumber: 1, label: "Compile Timesheets", subtitle: "Attendance Aggregation", href: `/payroll/batches/${batchId}`, state: activeStepId === "compile" ? "current" : "completed" },
    { id: "approval", stepNumber: 2, label: "Review & Approval", subtitle: "GOSI & Deductions Check", href: `/payroll/batches/${batchId}`, state: activeStepId === "approval" ? "current" : step2State },
    { id: "payslips", stepNumber: 3, label: "Salary Disbursement & Payslips", subtitle: "Individual Worker Vouchers", href: `/payroll/batches/${batchId}/payslips`, state: activeStepId === "payslips" ? "current" : step3State },
    { id: "sif", stepNumber: 4, label: "Saudi WPS SIF Bank Export", subtitle: "MOL Compliant TXT File", href: `/payroll/batches/${batchId}/sif`, state: activeStepId === "sif" ? "current" : step4State },
  ];
}


