/** URL contract for the independent HR workspace. Legacy URLs remain aliases. */
export const HR_WORKSPACE_BASE = '/hr';
export const HR_SECTIONS = {
  EMPLOYEES: 'employees',
  REVIEW: 'personnel-review',
  PORTAL: 'self-service',
  LEAVES: 'leaves',
  GOSI_EOSB: 'statutory-payroll',
  LOANS_ADJ: 'loans-adjustments',
  CONTRACTS_PROVISION: 'contracts',
} as const;
export type HrSection = keyof typeof HR_SECTIONS;
export function hrSectionPath(section: HrSection): string {
  return `${HR_WORKSPACE_BASE}/${HR_SECTIONS[section]}`;
}
export function resolveHrSection(pathname: string): HrSection | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/hr' || path === '/hr-portal') return 'PORTAL';
  const base = path.startsWith('/hr/') ? '/hr/' : path.startsWith('/hr-portal/') ? '/hr-portal/' : null;
  if (!base) return null;
  const slug = path.slice(base.length);
  return (Object.entries(HR_SECTIONS).find(([, value]) => value === slug)?.[0] as HrSection) ?? null;
}

import { hasPermission } from './erp-engines';
export function canAccessHrSection(role: string, section: HrSection): boolean {
  const action = ['CONTRACTS_PROVISION', 'EMPLOYEES', 'REVIEW'].includes(section) ? 'manage'
    : section === 'GOSI_EOSB' || section === 'LOANS_ADJ' ? 'statutory' : 'view';
  return hasPermission(role, 'hr', action);
}
export function defaultHrSection(role: string): HrSection {
  return hasPermission(role, 'hr', 'manage') ? 'EMPLOYEES' : hasPermission(role, 'hr', 'statutory') ? 'GOSI_EOSB' : 'PORTAL';
}
type Get = (url: string) => Promise<{ data: any }>;
export async function loadHrSectionData(section: HrSection, role: string, get: Get, workerId?: string): Promise<Record<string, any>> {
  if (!canAccessHrSection(role, section)) throw new Error('Access denied to this HR section.');
  const paths: Record<string, string> = {};
  const canManage = hasPermission(role, 'hr', 'manage');
  const canLookup = canManage || hasPermission(role, 'hr', 'statutory');
  const canInspect = canManage;
  if (workerId && !canInspect) throw new Error('Access denied to inspect another employee.');
  if (section === 'PORTAL' || section === 'LEAVES') {
    paths.portal = `/api/hr/portal/me${workerId ? `?workerId=${encodeURIComponent(workerId)}` : ''}`;
  }
  if (section === 'LEAVES') paths.leaves = '/api/hr/leaves';
  if (section === 'GOSI_EOSB') paths.gosi = '/api/hr/gosi-report';
  if (section === 'LOANS_ADJ') { paths.loans = '/api/hr/loans'; paths.adjustments = '/api/hr/adjustments'; }
  if (section === 'CONTRACTS_PROVISION') { paths.contracts = '/api/hr/contracts'; paths.conflicts = '/api/hr/email-conflicts'; }
  if (canLookup && ['PORTAL', 'LEAVES', 'GOSI_EOSB', 'LOANS_ADJ', 'CONTRACTS_PROVISION'].includes(section) && (!['PORTAL', 'LEAVES'].includes(section) || canManage)) paths.workers = '/api/hr/workers';
  const entries = await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, (await get(path)).data] as const));
  return Object.fromEntries(entries);
}
