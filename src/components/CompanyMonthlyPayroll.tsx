import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Link, useNavigate } from 'react-router-dom';
import { ActionButton, FormError } from './SharedComponents';
export default function CompanyMonthlyPayroll() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState(() => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`; });
  const [search,setSearch]=useState(''),[cursor,setCursor]=useState('');
  const [employees, setEmployees] = useState<any[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<any>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = (v: any) => Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  useEffect(() => {
    let active = true;
    axios.get('/api/payroll/company-monthly/employees',{params:{search}}).then(r => { if (active) {setEmployees(r.data);setCursor(r.headers['x-next-cursor']||'');} })
      .catch(e => { if (active) setError(e.response?.data?.error || 'Unable to load company employees.'); });
    return () => { active = false; };
  }, [search]);
  const invalidate = () => { setPreview(null); setConfirmed(false); };
  const review = async () => {
    setBusy(true); setError(null); setPreview(null); setConfirmed(false);
    try { setPreview((await axios.post('/api/payroll/company-monthly/preview', { period, employeeIds: ids })).data); }
    catch (e: any) { setError(e.response?.data?.error || 'Unable to preview salaries.'); }
    finally { setBusy(false); }
  };
  const compile = async () => {
    if (!preview || !confirmed || !reviewNote.trim()) return;
    setBusy(true); setError(null);
    try {
      const result = await axios.post('/api/payroll/company-monthly', { period, employeeIds: ids, previewToken: preview.previewToken, acknowledgeReview: true, reviewNote: reviewNote.trim() });
      navigate(`/payroll/batches/${result.data.id}`);
    } catch (e: any) { setError(e.response?.data?.error || 'Unable to create salary run.'); setPreview(null); setConfirmed(false); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-5 min-w-0 animate-fade-in" data-testid="company-monthly-payroll">
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs space-y-2">
        <Link to="/payroll" className="inline-flex items-center text-xs font-semibold text-brand-purple hover:text-indigo-700 transition-colors">
          ← Payroll batches
        </Link>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">Company monthly salary run</h1>
        <p className="text-xs sm:text-sm text-brand-text-secondary leading-relaxed">
          HR prepares company employee salaries here. A different authorized approver reviews the draft before accrual and payment. Freelance manpower hours use the separate timesheet payroll flow.
        </p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs font-medium">
          <Link className="text-brand-purple hover:underline" to="/hr/contracts">
            Review employment contracts and compensation
          </Link>
          <span className="text-slate-300">·</span>
          <Link className="text-brand-purple hover:underline" to="/hr/loans-adjustments">
            Resolve leave-salary adjustments
          </Link>
        </div>
      </div>

      <p className="px-4 py-3 bg-amber-50/90 border border-amber-200/80 text-amber-900 text-xs sm:text-sm rounded-xl leading-relaxed">
        Full monthly basic salary and allowances are shown. Review joiners, absences and proration through HR adjustments. Paid leave salary adjustments require policy review to prevent adding salary twice. No attendance hours are invented.
      </p>

      <FormError message={error} />

      <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block text-xs font-medium text-slate-700 space-y-1">
            <span>Salary month</span>
            <input
              aria-label="Salary month"
              type="month"
              value={period}
              disabled={busy}
              onChange={e => {
                setPeriod(e.target.value);
                invalidate();
              }}
              className="erp-input"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700 space-y-1">
            <span>Search company employees</span>
            <input
              className="erp-input"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ActionButton
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setIds(old => [...new Set([...old, ...employees.map(e => e.id)])]);
              invalidate();
            }}
          >
            Select loaded employees
          </ActionButton>
          <ActionButton
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setIds([]);
              invalidate();
            }}
          >
            Clear selection
          </ActionButton>
          <Link to="/hr/personnel-review" className="text-xs font-semibold text-brand-purple hover:underline px-2 py-1">
            HR classification review
          </Link>
        </div>

        <p className="text-xs text-slate-500">
          {ids.length} selected. Selections remain when searching or loading more. Maximum 1,000 employees per run.
        </p>

        {cursor && (
          <ActionButton
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={async () => {
              try {
                const r = await axios.get('/api/payroll/company-monthly/employees', { params: { search, cursor } });
                setEmployees(old => [...old, ...r.data]);
                setCursor(r.headers['x-next-cursor'] || '');
              } catch {
                setError('Unable to load more employees.');
              }
            }}
          >
            Load more employees
          </ActionButton>
        )}

        <div className="bg-white border border-brand-border rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3 text-start">Select company employee</th>
                  <th className="px-4 py-3 text-end whitespace-nowrap">Monthly basic (SAR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map(employee => (
                  <tr key={employee.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <label className="inline-flex items-center gap-2.5 cursor-pointer text-slate-800">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={ids.includes(employee.id)}
                          onChange={() => {
                            setIds(ids.includes(employee.id) ? ids.filter(id => id !== employee.id) : [...ids, employee.id]);
                            invalidate();
                          }}
                          className="rounded border-slate-300 text-brand-purple focus:ring-brand-purple"
                        />
                        <span>
                          <span className="font-mono text-xs text-slate-500">{employee.code}</span> — <span className="font-medium text-slate-900">{employee.full_name}</span>
                        </span>
                      </label>
                    </td>
                    <td className="px-4 py-3 text-end font-mono font-medium text-slate-800 tabular-nums">
                      {money(employee.base_salary)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {employees.length === 0 && (
            <p className="p-6 text-center text-xs text-slate-500">
              No eligible company employees. Register or review employees in HR first.
            </p>
          )}
        </div>

        <div>
          <ActionButton variant="primary" disabled={busy || !ids.length || ids.length > 1000} onClick={review}>
            {busy ? 'Working…' : 'Preview selected salaries'}
          </ActionButton>
        </div>
      </div>

      {preview && (
        <section className="bg-white p-5 border border-brand-border rounded-xl shadow-xs space-y-4">
          <h2 className="font-semibold text-base text-slate-900">Reviewed salary preview — {period}</h2>
          <div className="overflow-x-auto rounded-lg border border-brand-border">
            <table className="w-full text-sm text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="px-3 py-2.5 text-start whitespace-nowrap">Employee</th>
                  <th className="px-3 py-2.5 text-end whitespace-nowrap">Basic</th>
                  <th className="px-3 py-2.5 text-end whitespace-nowrap">Allowances</th>
                  <th className="px-3 py-2.5 text-end whitespace-nowrap">Leave encashment</th>
                  <th className="px-3 py-2.5 text-end whitespace-nowrap">Deductions</th>
                  <th className="px-3 py-2.5 text-end whitespace-nowrap">Net (SAR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((row: any) => (
                  <React.Fragment key={row.workerId}>
                    <tr className="hover:bg-slate-50/60">
                      <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {row.code} — {row.name}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">{money(row.basicSalary)}</td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">{money(row.allowances)}</td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">{money(row.leaveSalary)}</td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">{money(row.deductions)}</td>
                      <td className="px-3 py-2.5 text-end font-mono font-semibold text-slate-900 tabular-nums">{money(row.netSalary)}</td>
                    </tr>
                    <tr className="bg-slate-50/40">
                      <td colSpan={6} className="px-3 py-2 text-xs text-slate-600">
                        <details>
                          <summary className="cursor-pointer font-medium text-brand-purple">
                            Review adjustments, loan installments and payroll provisions
                          </summary>
                          <div className="mt-2 space-y-1 ps-2">
                            <p>Compensation source: {row.compensationSource?.code || 'Reviewed HR profile'}.</p>
                            <p>
                              Employee contribution: SAR {money(row.gosiEmployee)}; employer contribution: SAR {money(row.gosiEmployer)}; monthly EOSB provision: SAR {money(row.eosbAccrual)}.
                            </p>
                            <ul className="list-disc ps-4 space-y-0.5">
                              {row.adjustments.map((adjustment: any) => (
                                <li key={adjustment.id}>
                                  {adjustment.type}: SAR {money(adjustment.amount)} — {adjustment.reason} (effective {String(adjustment.effectiveDate).slice(0, 10)})
                                </li>
                              ))}
                              {row.recoveries.map((loan: any) => (
                                <li key={loan.loanId}>
                                  Loan {loan.loanCode}: installment SAR {money(loan.installment)}
                                </li>
                              ))}
                            </ul>
                            {!row.adjustments.length && !row.recoveries.length && (
                              <p className="text-slate-500">No pending adjustments or loan installments.</p>
                            )}
                          </div>
                        </details>
                      </td>
                    </tr>
                    {row.warnings.map((warning: string) => (
                      <tr key={warning} className="bg-amber-50/70">
                        <td colSpan={6} className="text-amber-800 px-3 py-2 text-xs font-medium">
                          {warning.replace('JOINER_REVIEW: ', '')}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-sm font-semibold text-slate-900 tabular-nums">
            Total net salary: SAR {money(preview.totalAmount)}
          </p>

          <label className="block text-xs font-medium text-slate-700 space-y-1">
            <span>HR review note</span>
            <textarea
              aria-label="HR salary review note"
              value={reviewNote}
              onChange={e => setReviewNote(e.target.value)}
              rows={2}
              className="erp-input"
            />
          </label>

          <label className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={e => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-brand-purple focus:ring-brand-purple"
            />
            <span>I reviewed full-month eligibility, joiners, absences, adjustments and loan deductions.</span>
          </label>

          <ActionButton variant="primary" disabled={busy || !confirmed || !reviewNote.trim()} onClick={compile}>
            Create draft for approval
          </ActionButton>
        </section>
      )}
    </div>
  );
}
