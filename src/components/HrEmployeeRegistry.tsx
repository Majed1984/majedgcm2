import HrEmployeeDocuments from "./HrEmployeeDocuments";
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { hasPermission } from '../lib/erp-engines';
import { ActionButton, ConfirmModal, FormError, FormSuccess } from './SharedComponents';

const blank = { first_name: '', last_name: '', job_title: '', trade: '', email: '', phone: '', hireDate: '',
  base_salary: '', housing_allowance: '', transportation_allowance: '', other_allowances: '', bank_name: '', iban: '', annualLeaveBalance: '' };
type EmployeeForm = typeof blank;
const numericFields = ['base_salary', 'housing_allowance', 'transportation_allowance', 'other_allowances', 'annualLeaveBalance'] as const;
export function employeeFormPayload(form: EmployeeForm) {
  const payload: Record<string, unknown> = {};
  for (const key of Object.keys(blank) as Array<keyof EmployeeForm>) {
    const value = form[key] ?? "";
    if ((numericFields as readonly string[]).includes(key)) {
      if (value.trim() !== '') {
        const amount = Number(value);
        if (!Number.isFinite(amount) || amount < 0) throw new Error(`${key.replace(/_/g, ' ')} must be a non-negative number.`);
        payload[key] = amount;
      }
    } else payload[key] = value.trim() || null;
  }
  if (!form.first_name.trim() || !form.last_name.trim()) throw new Error('First and last names are required.');
  return payload;
}
const rowsFrom = (data: any): any[] => Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
export default function HrEmployeeRegistry({ mode, role }: { mode: 'employees' | 'review'; role: string }) {
  const canManage = hasPermission(role, 'hr', 'manage');
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState<EmployeeForm>({ ...blank });
  const [editing, setEditing] = useState<string | null>(null);
  const [classifications, setClassifications] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmArchiveRow, setConfirmArchiveRow] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [nextCursor,setNextCursor] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [dossierEmployee, setDossierEmployee] = useState<any>(null);
  const load = async (cursor?: string) => {
    if (!canManage) return;
    setLoading(true); setError(null);
    try {
      const response = await axios.get(mode === 'review' ? '/api/hr/personnel-review' : '/api/hr/employees', { params: { search, cursor, pageSize: 50 } });
      setRows(previous => cursor ? [...previous,...rowsFrom(response.data)] : rowsFrom(response.data));
      setNextCursor(response.headers?.["x-next-cursor"] || "");
    } catch (e: any) { setRows([]); setError(e.response?.data?.error || 'Unable to load HR personnel records.'); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    let alive = true;
    setRows([]); setDossierEmployee(null); setEditing(null); setForm({ ...blank }); setError(null); setSuccess(null);
    if (!canManage) return;
    setLoading(true);
    axios.get(mode === 'review' ? '/api/hr/personnel-review' : '/api/hr/employees', { params: { search, pageSize: 50 } })
      .then(response => { if (alive) { setRows(rowsFrom(response.data)); setNextCursor(response.headers?.["x-next-cursor"] || ""); } })
      .catch(e => { if (alive) setError(e.response?.data?.error || 'Unable to load HR personnel records.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [mode, canManage, role, search]);
  if (!canManage) return <FormError message="HR personnel administration permission is required." />;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null); setSuccess(null);
    try {
      const payload = employeeFormPayload(form);
      if (editing) await axios.patch(`/api/hr/employees/${encodeURIComponent(editing)}`, payload);
      else await axios.post('/api/hr/employees', payload);
      setSuccess(editing ? 'Company employee updated.' : 'Company employee registered.');
      setEditing(null); setForm({ ...blank }); await load();
    } catch (e: any) { setError(e.response?.data?.error || e.message || 'Unable to save employee.'); }
    finally { setBusy(false); }
  };
  const archive = async (row: any) => {
    setConfirmArchiveRow(row);
  };
  const executeArchive = async () => {
    const row = confirmArchiveRow;
    if (!row) return;
    setBusy(true); setError(null); setSuccess(null);
    try {
      await axios.delete(`/api/hr/employees/${encodeURIComponent(row.id)}`);
      if (editing === row.id) { setEditing(null); setForm({ ...blank }); }
      setSuccess('Employee archived; historical records retained.'); setConfirmArchiveRow(null); await load();
    } catch (e: any) { setError(e.response?.data?.error || 'Unable to archive this employee.'); }
    finally { setBusy(false); }
  };
  const classify = async (row: any) => {
    const personnelDomain = classifications[row.id];
    if (!['COMPANY_EMPLOYEE', 'MANPOWER_WORKER'].includes(personnelDomain) || !reasons[row.id]?.trim()) return;
    setBusy(true); setError(null); setSuccess(null);
    try {
      await axios.post(`/api/hr/personnel-review/${encodeURIComponent(row.id)}/classify`, { personnelDomain, reason: reasons[row.id].trim() });
      setSuccess(`Personnel record classified as ${personnelDomain === 'COMPANY_EMPLOYEE' ? 'company employee' : 'manpower worker'}.`);
      await load();
    } catch (e: any) { setError(e.response?.data?.error || 'Unable to classify personnel; review any active operational records.'); }
    finally { setBusy(false); }
  };
  const filtered = rows.filter(row => {
    const term = `${row.code || ''} ${row.full_name || ''} ${row.job_title || ''}`.toLowerCase();
    const archived = ['ARCHIVED', 'INACTIVE', 'TERMINATED', 'EXITED'].includes(row.status);
    return term.includes(search.toLowerCase()) && (mode === 'review' || showArchived || !archived);
  });
  return (
    <div className="space-y-5 min-w-0" data-testid={mode === 'review' ? 'hr-personnel-review' : 'hr-employee-registry'}>
      <FormError message={error} />
      {nextCursor && (
        <ActionButton variant="outline" disabled={busy || loading} onClick={() => load(nextCursor)}>
          Load more personnel
        </ActionButton>
      )}
      <FormSuccess message={success} />
      <div className="rounded-xl border border-brand-border bg-white p-5 shadow-xs space-y-4">
        <div className="space-y-1">
          <h2 className="font-semibold text-base text-slate-900">
            {mode === 'review' ? 'Personnel classification review' : 'Company employee registry'}
          </h2>
          <p className="text-xs sm:text-sm text-brand-text-secondary leading-relaxed">
            {mode === 'review'
              ? 'Existing unclassified records require an explicit HR decision. No assignment is inferred from salary, nationality, trade or deployment. Review current operational links before classifying.'
              : 'Manage company-employed office, administration and engineering staff here. Manpower supply, freelance and hourly workforce records remain in the separate Manpower workspace.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            aria-label="Search personnel"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search name, code or job title"
            className="erp-input flex-1 min-w-[200px]"
          />
          {mode === 'employees' && (
            <label className="text-xs sm:text-sm font-medium text-slate-700 inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={e => setShowArchived(e.target.checked)}
                className="rounded border-slate-300 text-brand-purple focus:ring-brand-purple"
              />
              Show archived
            </label>
          )}
          <ActionButton variant="outline" size="sm" onClick={() => load()}>
            Refresh records
          </ActionButton>
        </div>
        {loading ? (
          <p className="text-xs text-slate-500 py-4">Loading personnel records...</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-brand-border">
            <table className="w-full text-sm text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3 text-start whitespace-nowrap">Employee</th>
                  <th className="px-4 py-3 text-start whitespace-nowrap">Job / status</th>
                  <th className="px-4 py-3 text-start whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(row => (
                  <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <strong className="font-semibold text-slate-900">{row.full_name}</strong>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">{row.code}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      <div>{row.job_title || row.trade || '-'}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{row.status || 'Unclassified'}</div>
                    </td>
                    <td className="px-4 py-3">
                      {mode === 'review' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Classification for ${row.code}`}
                            value={classifications[row.id] || ''}
                            onChange={e => setClassifications({ ...classifications, [row.id]: e.target.value })}
                            className="border border-brand-border rounded-lg px-3 py-1.5 text-xs bg-white text-slate-800 focus:outline-none focus:border-brand-purple"
                          >
                            <option value="">Choose classification...</option>
                            <option value="COMPANY_EMPLOYEE">Company employee</option>
                            <option value="MANPOWER_WORKER">Manpower worker</option>
                          </select>
                          <input
                            aria-label={`Classification reason for ${row.code}`}
                            value={reasons[row.id] || ''}
                            onChange={e => setReasons({ ...reasons, [row.id]: e.target.value })}
                            placeholder="Reason for this HR classification"
                            className="border border-brand-border rounded-lg px-3 py-1.5 text-xs bg-white text-slate-800 focus:outline-none focus:border-brand-purple min-w-[180px]"
                          />
                          <ActionButton
                            variant="primary"
                            size="sm"
                            disabled={busy || !classifications[row.id] || !reasons[row.id]?.trim()}
                            onClick={() => classify(row)}
                          >
                            Confirm classification
                          </ActionButton>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <ActionButton
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              const next = { ...blank };
                              for (const key of Object.keys(next) as Array<keyof EmployeeForm>) {
                                next[key] = row[key] == null ? '' : key === 'hireDate' ? String(row[key]).slice(0, 10) : String(row[key]);
                              }
                              setForm(next);
                              setEditing(row.id);
                              setError(null);
                              setSuccess(null);
                            }}
                          >
                            Edit
                          </ActionButton>
                          <ActionButton variant="outline" size="sm" onClick={() => setDossierEmployee(row)}>
                            Dossier files
                          </ActionButton>
                          {!['ARCHIVED', 'INACTIVE', 'TERMINATED', 'EXITED'].includes(row.status) && (
                            <ActionButton variant="outline" size="sm" disabled={busy} onClick={() => archive(row)}>
                              Archive
                            </ActionButton>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <p className="p-6 text-center text-xs font-medium text-brand-text-secondary">No matching records.</p>
            )}
          </div>
        )}
      </div>
      {mode === 'employees' && dossierEmployee && (
        <HrEmployeeDocuments key={dossierEmployee.id} employee={dossierEmployee} onClose={() => setDossierEmployee(null)} />
      )}
      {mode === 'employees' && (
        <form
          onSubmit={submit}
          className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4"
          data-testid="hr-employee-form"
        >
          <div className="space-y-1">
            <h3 className="font-semibold text-base text-slate-900">
              {editing ? 'Edit company employee' : 'Register company employee'}
            </h3>
            <p className="text-xs sm:text-sm text-brand-text-secondary">
              The company-employee classification is assigned by this HR registration flow. Portal accounts are managed separately under Contracts & Portal Access.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {Object.keys(blank).map(raw => {
              const key = raw as keyof EmployeeForm;
              const numeric = (numericFields as readonly string[]).includes(key);
              const label =
                ({
                  base_salary: 'Monthly basic salary (SAR)',
                  hireDate: 'Employment start date',
                  annualLeaveBalance: 'Annual leave balance (days)',
                  iban: 'IBAN',
                  first_name: 'First name',
                  last_name: 'Last name',
                  job_title: 'Job title',
                  housing_allowance: 'Housing allowance (SAR)',
                  transportation_allowance: 'Transport allowance (SAR)',
                  other_allowances: 'Other allowances (SAR)',
                } as Record<string, string>)[key] || key.replace(/_/g, ' ');
              return (
                <label key={key} className="text-xs font-medium text-slate-700 space-y-1 block">
                  <span>{label}</span>
                  <input
                    name={key}
                    value={form[key]}
                    onChange={e => setForm({ ...form, [key]: e.target.value })}
                    type={numeric ? 'number' : key === 'hireDate' ? 'date' : key === 'email' ? 'email' : 'text'}
                    min={numeric ? 0 : undefined}
                    step={numeric ? '0.01' : undefined}
                    required={key === 'first_name' || key === 'last_name'}
                    className="erp-input"
                  />
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2.5 pt-2">
            <ActionButton type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving...' : editing ? 'Save employee changes' : 'Register company employee'}
            </ActionButton>
            {editing && (
              <ActionButton
                variant="outline"
                onClick={() => {
                  setEditing(null);
                  setForm({ ...blank });
                }}
              >
                Cancel edit
              </ActionButton>
            )}
          </div>
        </form>
      )}
      <ConfirmModal
        open={Boolean(confirmArchiveRow)}
        onClose={() => setConfirmArchiveRow(null)}
        onConfirm={executeArchive}
        title="Archive Employee Record"
        message={confirmArchiveRow ? `Archive ${confirmArchiveRow.full_name || confirmArchiveRow.code}? Existing payroll and employment history will be retained.` : ""}
        confirmLabel="Archive"
        busy={busy}
      />
    </div>
  );
}
