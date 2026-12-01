import { describe, it, expect } from 'vitest';
import { HR_SECTIONS, hrSectionPath, resolveHrSection, defaultHrSection } from './hrWorkspace';
describe('Independent HR workspace URL contract', () => {
  it('opens the appropriate workspace for HR managers, Finance and employees', () => {
    expect(defaultHrSection('HR / Payroll')).toBe('EMPLOYEES'); expect(defaultHrSection('Admin')).toBe('EMPLOYEES'); expect(defaultHrSection('Finance Manager')).toBe('GOSI_EOSB'); expect(defaultHrSection('Viewer')).toBe('PORTAL'); expect(defaultHrSection('Manpower Manager')).toBe('PORTAL');
  });
  it('supports every section as a stable reloadable deep link', () => {
    for (const section of Object.keys(HR_SECTIONS) as Array<keyof typeof HR_SECTIONS>) {
      expect(resolveHrSection(hrSectionPath(section))).toBe(section);
      expect(resolveHrSection(`${hrSectionPath(section)}/`)).toBe(section);
    }
  });
  it('keeps legacy HR URLs compatible without accepting unrelated or unknown routes', () => {
    expect(resolveHrSection('/hr')).toBe('PORTAL');
    expect(resolveHrSection('/hr-portal')).toBe('PORTAL');
    expect(resolveHrSection('/hr-portal/leaves')).toBe('LEAVES');
    expect(resolveHrSection('/payroll')).toBeNull();
    expect(resolveHrSection('/hr/unknown')).toBeNull();
    expect(resolveHrSection('/hr/contracts/unknown')).toBeNull();
  });
});

import { vi } from 'vitest';
import { canAccessHrSection, loadHrSectionData } from './hrWorkspace';
describe('HR section data and privilege boundaries', () => {
  it('loads only owned self-service data for an employee, without manager APIs', async () => {
    const get=vi.fn(async()=>({data:{worker:{id:'own-worker'}}}));
    const result=await loadHrSectionData('PORTAL','Viewer',get);
    expect(result.portal.worker.id).toBe('own-worker');
    expect(get.mock.calls).toEqual([['/api/hr/portal/me']]);
  });
  it('uses the independent HR worker lookup for Finance statutory data', async () => {
    const get=vi.fn(async()=>({data:[]}));
    await loadHrSectionData('GOSI_EOSB','Finance Manager',get);
    expect(get.mock.calls).toEqual([['/api/hr/gosi-report'],['/api/hr/workers']]);
    expect(canAccessHrSection('Finance Manager','CONTRACTS_PROVISION')).toBe(false);
  });
  it('rejects employee manager deep links before requesting private records', async () => {
    const get=vi.fn();
    await expect(loadHrSectionData('CONTRACTS_PROVISION','Viewer',get)).rejects.toThrow('Access denied');
    await expect(loadHrSectionData('GOSI_EOSB','Supervisor',get)).rejects.toThrow('Access denied');
    expect(get).not.toHaveBeenCalled();
  });
  it('keeps company registry and review deep links restricted to HR administrators', () => {
    for (const section of ['EMPLOYEES', 'REVIEW'] as const) {
      expect(canAccessHrSection('HR / Payroll', section)).toBe(true);
      expect(canAccessHrSection('Admin', section)).toBe(true);
      for (const role of ['Manpower Manager', 'Viewer', 'Supervisor', 'Finance Manager']) expect(canAccessHrSection(role, section)).toBe(false);
    }
  });
  it('shows required HR failures instead of silently reporting empty successful sections', async () => {
    const get=vi.fn(async()=>{throw new Error('HR database unavailable');});
    await expect(loadHrSectionData('LEAVES','Viewer',get)).rejects.toThrow('HR database unavailable');
  });
});
