import { describe, it, expect, vi } from 'vitest';
import { loadPayrollData, loadFinanceData } from './dashboardLoaders';
describe('Role-scoped dashboard dependencies', () => {
  it('loads Finance Manager payroll without requesting forbidden manpower data', async () => {
    const get = vi.fn(async (url: string) => ({data: url === '/api/payroll/batches' ? [{id:'batch'}] : {ready:true}}));
    const [batches,timesheets] = await loadPayrollData('Finance Manager',get);
    expect(batches.data).toEqual([{id:'batch'}]); expect(timesheets.data).toEqual([]);
    expect(get.mock.calls.flat()).not.toContain('/api/manpower/timesheets');
  });
  it('loads Collector invoices without requesting procurement data', async () => {
    const get = vi.fn(async (url: string) => ({data:[{url}]}));
    const [invoices,,pos,,,,bills] = await loadFinanceData('Collector',get);
    expect(invoices.data).toEqual([{url:'/api/finance/invoices'}]); expect(pos.data).toEqual([]);expect(bills.data).toEqual([]);
    expect(get.mock.calls.flat().some(x=>x.startsWith('/api/procurement/'))).toBe(false);
  });
  it('still loads authorized dependencies and surfaces required request failures', async () => {
    const get = vi.fn(async (url:string)=>{if(url==='/api/manpower/timesheets')throw new Error('service unavailable');return {data:[]};});
    await expect(loadPayrollData('HR / Payroll',get)).rejects.toThrow('service unavailable');
    const finance = vi.fn(async()=>{throw new Error('invoice outage');});
    await expect(loadFinanceData('Collector',finance)).rejects.toThrow('invoice outage');
  });
  it('rejects unknown roles before making requests', async () => {
    const get=vi.fn();await expect(loadPayrollData('unknown',get)).rejects.toThrow();await expect(loadFinanceData('unknown',get)).rejects.toThrow();expect(get).not.toHaveBeenCalled();
  });
});
