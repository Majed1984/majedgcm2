import { describe, it, expect } from 'vitest';
import { NAVIGATION_ITEMS, navigationGroups, visibleNavigation, activeNavigationPath, searchNavigation } from './navigation';
import { ROLES } from './erp-engines';
describe('organized role navigation', () => {
  it('keeps HR independent, limits invalid roles and leaves administrative routes restricted', () => {
    expect(visibleNavigation('HR / Payroll', true).map(item => item.path).sort()).toEqual(['/dashboard/my', '/hr', '/payroll', '/reports', '/ai-copilot'].sort());
    expect(visibleNavigation('not a role')).toEqual([]);
    expect(visibleNavigation('Viewer', true).some(item => ['/admin', '/admin/zatca', '/audit', '/dashboard/executive'].includes(item.path))).toBe(false);
    expect(visibleNavigation('Admin', true)).toHaveLength(27);
  });
  it('groups every visible sidebar entry once for all 17 canonical roles without empty groups', () => {
    expect(ROLES).toHaveLength(17);
    for (const role of ROLES) {
      const groups = navigationGroups(role), items = groups.flatMap(group => group.items);
      expect(groups.every(group => group.items.length > 0)).toBe(true);
      expect(new Set(items.map(item => item.path)).size).toBe(items.length);
      expect(items.map(item => item.path).sort()).toEqual(visibleNavigation(role, true).map(item => item.path).sort());
    }
    expect(NAVIGATION_ITEMS.every(item => item.arabicName && item.name)).toBe(true);
  });
  it('retains vendor/client context despite unrelated query parameters and child routes', () => {
    expect(activeNavigationPath('Admin', '/clients', '?page=2&type=VENDOR&search=steel')).toBe('/clients?type=VENDOR');
    expect(activeNavigationPath('Admin', '/clients/vendor-id/edit', '?type=VENDOR')).toBe('/clients?type=VENDOR');
    expect(activeNavigationPath('Admin', '/clients', '?type=SUBCONTRACTOR')).toBe('/clients?type=VENDOR');
    expect(activeNavigationPath('Admin', '/clients', '')).toBe('/clients?type=CLIENT');
    expect(activeNavigationPath('Admin', '/admin/zatca', '?tab=history')).toBe('/admin/zatca');
    expect(activeNavigationPath('Admin', '/projects/123', '?tab=requisitions')).toBe('/projects');
  });
  it('searches Arabic and English and does not advertise unauthorized mutations', () => {
    expect(searchNavigation('HR / Payroll', 'worker', 'en')).toEqual([]);
    expect(searchNavigation('HR / Payroll', 'موظف', 'ar').map(item => item.path)).toContain('/hr');
    expect(searchNavigation('Project Manager', 'usage', 'en').some(item => item.path.includes('action=log'))).toBe(false);
    expect(searchNavigation('Fleet Manager', 'usage', 'en').some(item => item.path.includes('action=log'))).toBe(true);
    expect(searchNavigation('Viewer', 'admin', 'en')).toEqual([]);
  });
});
