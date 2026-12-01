import { canAccessExecutiveDashboard, hasPermission } from './erp-engines';
export type NavigationGroup = 'overview' | 'commercial' | 'operations' | 'supply' | 'people' | 'finance' | 'governance';
export const NAVIGATION_GROUPS: Array<{ id: NavigationGroup; name: string; arabicName: string }> = [
  { id: 'overview', name: 'Workspace', arabicName: 'مساحة العمل' },
  { id: 'commercial', name: 'Commercial & CRM', arabicName: 'الشؤون التجارية والعملاء' },
  { id: 'operations', name: 'Project Operations', arabicName: 'عمليات المشاريع' },
  { id: 'supply', name: 'Supply Chain', arabicName: 'سلسلة الإمداد' },
  { id: 'people', name: 'People & Payroll', arabicName: 'الموظفون والرواتب' },
  { id: 'finance', name: 'Finance & Compliance', arabicName: 'المالية والامتثال' },
  { id: 'governance', name: 'Governance & Services', arabicName: 'الحوكمة والخدمات' },
];
export interface NavigationItem { name: string; arabicName: string; path: string; group: NavigationGroup; module: string; modules?: string[]; icon: string; keywords: string[]; executiveOnly?: boolean; sidebar?: boolean; action?: string }
export const NAVIGATION_ITEMS: NavigationItem[] = [
  { name: 'Executive Dashboard', arabicName: 'لوحة الإدارة التنفيذية', path: '/dashboard/executive', group: 'overview', module: 'dashboard', icon: 'LayoutDashboard', executiveOnly: true, keywords: ['executive', 'kpi', 'overview', 'md'] },
  { name: 'My Dashboard', arabicName: 'لوحة أعمالي', path: '/dashboard/my', group: 'overview', module: 'dashboard', icon: 'LayoutDashboard', keywords: ['home', 'tasks', 'approvals', 'alerts'] },
  { name: 'Clients', arabicName: 'العملاء', path: '/clients?type=CLIENT', group: 'commercial', module: 'crm', icon: 'Users', keywords: ['customer', 'partner', 'crm'] },
  { name: 'Vendors & Suppliers', arabicName: 'الموردون', path: '/clients?type=VENDOR', group: 'commercial', module: 'crm', icon: 'Building2', keywords: ['vendor', 'supplier', 'subcontractor'] },
  { name: 'Enquiries & RFQs', arabicName: 'الاستفسارات وطلبات التسعير', path: '/rfqs', group: 'commercial', module: 'rfqs', icon: 'FileText', keywords: ['enquiry', 'inquiry', 'sourcing', 'leads'] },
  { name: 'Proposals', arabicName: 'العروض الفنية والمالية', path: '/proposals', group: 'commercial', module: 'proposals', icon: 'FileCode2', keywords: ['proposal', 'bid', 'tender'] },
  { name: 'Contracts & Scope', arabicName: 'العقود ونطاق العمل', path: '/contracts', group: 'commercial', module: 'contracts', icon: 'Briefcase', keywords: ['agreement', 'scope', 'routing'] },
  { name: 'Quotations', arabicName: 'عروض الأسعار', path: '/transactions', group: 'commercial', module: 'transactions', icon: 'Receipt', keywords: ['quote', 'quotation', 'transaction', 'pricing', 'boq'] },
  { name: 'Sales Orders & Delivery', arabicName: 'أوامر البيع والتسليم', path: '/sales', group: 'commercial', module: 'rfqs', modules: ['rfqs', 'finance'], icon: 'ShoppingBag', keywords: ['sales', 'order', 'delivery', 'price list', 'commission'] },
  { name: 'Point of Sale', arabicName: 'نقاط البيع', path: '/pos', group: 'commercial', module: 'finance', modules: ['finance', 'rfqs'], icon: 'CreditCard', keywords: ['pos', 'cashier', 'receipt', 'b2c', 'mada', 'shift'] },
  { name: 'Projects', arabicName: 'المشاريع', path: '/projects', group: 'operations', module: 'projects', icon: 'HardHat', keywords: ['project', 'site', 'wbs', 'milestone', 'requisition', 'cost'] },
  { name: 'Manpower', arabicName: 'تشغيل القوى العاملة', path: '/manpower', group: 'operations', module: 'manpower', icon: 'UserCog', keywords: ['worker', 'freelance', 'mobilization', 'timesheet', 'deployment'] },
  { name: 'Fleet & Equipment', arabicName: 'الأسطول والمعدات', path: '/fleet', group: 'operations', module: 'fleet', icon: 'Truck', keywords: ['fleet', 'machinery', 'equipment', 'fuel', 'maintenance'] },
  { name: 'Procurement', arabicName: 'المشتريات', path: '/procurement', group: 'supply', module: 'procurement', icon: 'ShoppingBag', keywords: ['purchase', 'po', 'grn', 'matching', 'material request'] },
  { name: 'Materials & Stock', arabicName: 'المواد والمخزون', path: '/materials', group: 'supply', module: 'materials', icon: 'Package', keywords: ['material', 'stock', 'catalog'] },
  { name: 'Warehouses & Valuation', arabicName: 'المستودعات وتقييم المخزون', path: '/inventory', group: 'supply', module: 'materials', modules: ['materials', 'finance', 'rfqs'], icon: 'Building2', keywords: ['warehouse', 'inventory', 'transfer', 'cycle count', 'wac', 'valuation'] },
  { name: 'Company HR & Employee Services', arabicName: 'الموارد البشرية وخدمات الموظفين', path: '/hr', group: 'people', module: 'hr', icon: 'UserCheck', keywords: ['hr', 'employee', 'engineer', 'portal', 'leave', 'loan', 'self service'] },
  { name: 'Payroll & Compensation', arabicName: 'الرواتب والتعويضات', path: '/payroll', group: 'people', module: 'payroll', icon: 'Banknote', keywords: ['salary', 'compensation', 'wps', 'batch', 'gosi', 'eosb'] },
  { name: 'Finance & Invoices', arabicName: 'المالية والفواتير', path: '/finance', group: 'finance', module: 'finance', icon: 'DollarSign', keywords: ['invoice', 'vat', 'zatca', 'tax', 'journal', 'general ledger'] },
  { name: 'Treasury & Fiscal', arabicName: 'الخزينة والفترات المالية', path: '/treasury', group: 'finance', module: 'finance', icon: 'Banknote', keywords: ['bank', 'pdc', 'cheque', 'cod', 'fx', 'currency', 'fiscal', 'budget'] },
  { name: 'Billing Requests', arabicName: 'طلبات الفوترة', path: '/invoice-requests', group: 'finance', module: 'finance', icon: 'Receipt', keywords: ['billing', 'invoice request', 'claim'] },
  { name: 'ZATCA Configuration', arabicName: 'إعدادات زاتكا', path: '/admin/zatca', group: 'finance', module: 'admin', icon: 'ShieldCheck', keywords: ['zatca', 'egs', 'csid', 'fatoora', 'clearance', 'compliance'] },
  { name: 'Documents', arabicName: 'المستندات', path: '/documents', group: 'governance', module: 'documents', icon: 'FolderOpen', keywords: ['document', 'file', 'attachment', 'drawing'] },
  { name: 'Reports & Analytics', arabicName: 'التقارير والتحليلات', path: '/reports', group: 'governance', module: 'reports', icon: 'History', keywords: ['report', 'analytics', 'kpi', 'export'] },
  { name: 'Administration', arabicName: 'إدارة النظام', path: '/admin', group: 'governance', module: 'admin', icon: 'Settings', keywords: ['admin', 'users', 'settings', 'roles', 'backup'] },
  { name: 'Audit Trail', arabicName: 'سجل التدقيق', path: '/audit', group: 'governance', module: 'admin', icon: 'History', keywords: ['audit', 'log', 'trail', 'socpa'] },
  { name: 'AI Copilot', arabicName: 'المساعد الذكي', path: '/ai-copilot', group: 'governance', module: 'ai', icon: 'Bot', keywords: ['ai', 'copilot', 'assistant', 'advisor'] },
  { name: 'Log Equipment Usage', arabicName: 'تسجيل استخدام المعدات', path: '/fleet?tab=usage&action=log', group: 'operations', module: 'fleet', icon: 'Truck', action: 'create', sidebar: false, keywords: ['usage', 'hours', 'equipment'] },
  { name: 'Pipeline Simulator & UAT', arabicName: 'محاكي العمليات والاختبار', path: '/admin/simulator', group: 'governance', module: 'admin', icon: 'Settings', sidebar: false, keywords: ['simulator', 'pipeline', 'uat', 'test', 'lifecycle'] },
];
export function visibleNavigation(role: string, sidebar = false) {
  return NAVIGATION_ITEMS.filter(item => (!sidebar || item.sidebar !== false) && (!item.executiveOnly || canAccessExecutiveDashboard(role)) && (item.modules || [item.module]).some(module => hasPermission(role, module, 'view')) && (!item.action || hasPermission(role, item.module, item.action)));
}
export function navigationGroups(role: string) {
  const items = visibleNavigation(role, true);
  return NAVIGATION_GROUPS.map(group => ({ ...group, items: items.filter(item => item.group === group.id) })).filter(group => group.items.length > 0);
}
export function searchNavigation(role: string, query: string, language: 'en' | 'ar') {
  const q = query.trim().toLocaleLowerCase(); if (!q) return [];
  return visibleNavigation(role).filter(item => [item.name, item.arabicName, item.path, ...item.keywords].some(value => value.toLocaleLowerCase().includes(q))).map(item => ({ ...item, name: language === 'ar' ? item.arabicName : item.name, category: NAVIGATION_GROUPS.find(group => group.id === item.group)![language === 'ar' ? 'arabicName' : 'name'] }));
}
export function partnerDirectoryType(value: unknown): 'CLIENT' | 'VENDOR' | 'SUBCONTRACTOR' { return value === 'VENDOR' || value === 'SUBCONTRACTOR' ? value : 'CLIENT'; }
export function activeNavigationPath(role: string, pathname: string, search: string) {
  if (pathname === '/') return canAccessExecutiveDashboard(role) ? '/dashboard/executive' : '/dashboard/my';
  const current = new URLSearchParams(search);
  return visibleNavigation(role, true).filter(item => {
    const [base, query] = item.path.split('?');
    if (pathname !== base && !pathname.startsWith(base + '/')) return false;
    return [...new URLSearchParams(query)].every(([key, value]) => ((key === 'type' && current.get(key) === 'SUBCONTRACTOR' && value === 'VENDOR') || (current.get(key) || (key === 'type' ? 'CLIENT' : '')) === value));
  }).sort((a, b) => b.path.split('?')[0].length - a.path.split('?')[0].length)[0]?.path;
}
