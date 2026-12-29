import { hasPermission, shouldMask } from './erp-engines';
import { runWithConcurrency } from './clientRequestCache';
type Get = (url: string) => Promise<{ data: any }>;
const empty = () => Promise.resolve({ data: [] });
export async function loadPayrollData(role: string, get: Get) {
  if (!hasPermission(role, 'payroll', 'view')) throw new Error('Payroll access denied');
  return Promise.all([
    get('/api/payroll/batches'),
    !shouldMask(role, 'payroll_salaries') ? get('/api/payroll/sources') : empty(),
    get('/api/payroll/readiness'),
  ]);
}
export async function loadFinanceData(role: string, get: Get) {
  if (!hasPermission(role, 'finance', 'view')) throw new Error('Finance access denied');
  const procurement = hasPermission(role, 'procurement', 'view');
  return runWithConcurrency([
    () => get('/api/finance/invoices'),
    () => get('/api/invoice-ready'),
    () => (procurement ? get('/api/procurement/pos') : empty()),
    () => get('/api/audit'),
    () => get('/api/finance/accounts'),
    () => get('/api/finance/journal-entries'),
    () => (procurement ? get('/api/procurement/vendor-bills') : empty()),
    () => get('/api/treasury/banks'),
    () => get('/api/finance/aging'),
  ], 3);
}
