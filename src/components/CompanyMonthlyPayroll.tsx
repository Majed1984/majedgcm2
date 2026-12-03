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
  return <div className="space-y-5" data-testid="company-monthly-payroll">
    <Link to="/payroll" className="text-brand-purple">← Payroll batches</Link>
    <h1 className="text-2xl font-bold">Company monthly salary run</h1>
    <p>HR prepares company employee salaries here. A different authorized approver reviews the draft before accrual and payment. Freelance manpower hours use the separate timesheet payroll flow.</p>
    <p className="p-3 bg-amber-50 rounded">Full monthly basic salary and allowances are shown. Review joiners, absences and proration through HR adjustments. Paid leave salary adjustments require policy review to prevent adding salary twice. No attendance hours are invented.</p>
    <FormError message={error} /><p><Link className="text-brand-purple" to="/hr/contracts">Review employment contracts and compensation</Link> · <Link className="text-brand-purple" to="/hr/loans-adjustments">Resolve leave-salary adjustments</Link></p>
    <label className="block">Salary month <input aria-label="Salary month" type="month" value={period} disabled={busy} onChange={e => { setPeriod(e.target.value); invalidate(); }} className="border rounded p-2" /></label>
    <div className="flex gap-3"><ActionButton variant="outline" disabled={busy} onClick={() => { setIds(old=>[...new Set([...old,...employees.map(e=>e.id)])]); invalidate(); }}>Select loaded employees</ActionButton><ActionButton variant="outline" disabled={busy} onClick={() => { setIds([]); invalidate(); }}>Clear selection</ActionButton><Link to="/hr/personnel-review" className="text-brand-purple">HR classification review</Link></div>
    <label className="block">Search company employees<input className="block border rounded p-2" value={search} onChange={e=>setSearch(e.target.value)} /></label>
    <p>{ids.length} selected. Selections remain when searching or loading more. Maximum 1,000 employees per run.</p>
    {cursor && <button className="border rounded p-2" disabled={busy} onClick={async()=>{try{const r=await axios.get("/api/payroll/company-monthly/employees",{params:{search,cursor}});setEmployees(old=>[...old,...r.data]);setCursor(r.headers["x-next-cursor"]||"");}catch{setError("Unable to load more employees.");}}}>Load more employees</button>}
    <div className="bg-white border rounded-xl overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-3 text-start">Select company employee</th><th>Monthly basic (SAR)</th></tr></thead><tbody>{employees.map(employee => <tr key={employee.id} className="border-t"><td className="p-3"><label><input type="checkbox" disabled={busy} checked={ids.includes(employee.id)} onChange={() => { setIds(ids.includes(employee.id) ? ids.filter(id => id !== employee.id) : [...ids, employee.id]); invalidate(); }} /> {employee.code} — {employee.full_name}</label></td><td className="text-center">{money(employee.base_salary)}</td></tr>)}</tbody></table>{employees.length === 0 && <p className="p-4">No eligible company employees. Register or review employees in HR first.</p>}</div>
    <ActionButton variant="primary" disabled={busy || !ids.length || ids.length>1000} onClick={review}>{busy ? 'Working…' : 'Preview selected salaries'}</ActionButton>
    {preview && <section className="bg-white p-5 border rounded-xl space-y-4"><h2 className="font-bold">Reviewed salary preview — {period}</h2>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Employee</th><th>Basic</th><th>Allowances</th><th>Leave encashment</th><th>Deductions</th><th>Net (SAR)</th></tr></thead><tbody>{preview.rows.map((row: any) => <React.Fragment key={row.workerId}><tr className="border-t"><td className="p-2">{row.code} — {row.name}</td><td>{money(row.basicSalary)}</td><td>{money(row.allowances)}</td><td>{money(row.leaveSalary)}</td><td>{money(row.deductions)}</td><td>{money(row.netSalary)}</td></tr><tr><td colSpan={6} className="p-2"><details><summary className="cursor-pointer">Review adjustments, loan installments and payroll provisions</summary><p>Compensation source: {row.compensationSource?.code || "Reviewed HR profile"}.</p><p>Employee contribution: SAR {money(row.gosiEmployee)}; employer contribution: SAR {money(row.gosiEmployer)}; monthly EOSB provision: SAR {money(row.eosbAccrual)}.</p><ul>{row.adjustments.map((adjustment: any) => <li key={adjustment.id}>{adjustment.type}: SAR {money(adjustment.amount)} — {adjustment.reason} (effective {String(adjustment.effectiveDate).slice(0, 10)})</li>)}{row.recoveries.map((loan: any) => <li key={loan.loanId}>Loan {loan.loanCode}: installment SAR {money(loan.installment)}</li>)}</ul>{!row.adjustments.length && !row.recoveries.length && <p>No pending adjustments or loan installments.</p>}</details></td></tr>{row.warnings.map((warning: string) => <tr key={warning}><td colSpan={6} className="text-amber-800 p-2">{warning.replace('JOINER_REVIEW: ', '')}</td></tr>)}</React.Fragment>)}</tbody></table></div>
      <p className="font-bold">Total net salary: SAR {money(preview.totalAmount)}</p>
      <label className="block">HR review note<textarea aria-label="HR salary review note" value={reviewNote} onChange={e => setReviewNote(e.target.value)} className="block w-full border rounded p-2" /></label>
      <label className="block"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I reviewed full-month eligibility, joiners, absences, adjustments and loan deductions.</label>
      <ActionButton variant="primary" disabled={busy || !confirmed || !reviewNote.trim()} onClick={compile}>Create draft for approval</ActionButton>
    </section>}
  </div>;
}
