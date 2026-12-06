import { useState } from 'react';
import axios from 'axios';
import { ActionButton, FormError } from './SharedComponents';

export default function HrCompensationReview({ record, kind, onUpdated }: { record: any; kind: 'contract' | 'leave'; onUpdated: () => void }) {
  const [open, setOpen] = useState(false), [note, setNote] = useState(''), [reference, setReference] = useState(''), [decision, setDecision] = useState(kind === 'contract' ? 'APPLY_COMPENSATION' : 'REGULAR_PAID_LEAVE'), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      await axios.post(kind === 'contract' ? `/api/hr/contracts/${record.id}/${decision === 'CLOSE_CONTRACT' ? 'close' : 'apply-compensation'}` : `/api/hr/adjustments/${record.id}/resolve`, { endDate, note, approvalReference: reference, decision, contractUpdatedAt: record.updatedAt });
      setOpen(false); setNote(''); setReference(''); onUpdated();
    } catch (e: any) { setError(e.response?.data?.error || 'Unable to confirm HR review.'); } finally { setBusy(false); }
  };
  return (
    <div className="w-full space-y-2 mt-2">
      <ActionButton variant="outline" size="sm" disabled={busy} onClick={() => setOpen(!open)}>
        {kind === 'contract' ? 'Review contract compensation or closure' : 'Resolve leave-salary adjustment'}
      </ActionButton>
      {open && (
        <fieldset disabled={busy} className="p-4 border border-brand-border rounded-xl bg-slate-50/60 space-y-3">
          <p className="text-xs text-slate-600 leading-relaxed">
            {kind === 'contract'
              ? 'Apply this current contract’s basic salary, housing and transport to the employee profile. Other allowances remain separate. Existing payroll runs retain their snapshots.'
              : 'Normal paid leave continues the monthly salary. Only a separately approved encashment should add an extra payment.'}
          </p>
          {kind === 'contract' && (
            <label className="block text-xs font-medium text-slate-700 space-y-1">
              <span>Contract action</span>
              <select
                aria-label={`Contract action ${record.code}`}
                value={decision}
                onChange={e => setDecision(e.target.value)}
                className="erp-input"
              >
                <option value="APPLY_COMPENSATION">Apply current contract compensation to employee profile</option>
                <option value="CLOSE_CONTRACT">Close this contract before a replacement</option>
              </select>
            </label>
          )}
          {kind === 'contract' && decision === 'CLOSE_CONTRACT' && (
            <label className="block text-xs font-medium text-slate-700 space-y-1">
              <span>Final contract date</span>
              <input
                type="date"
                aria-label={`Final contract date ${record.code}`}
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="erp-input"
              />
              <p className="text-xs font-normal text-slate-500">
                Retains the contract and all existing payroll snapshots. Employee registration and portal access are managed separately.
              </p>
            </label>
          )}
          {kind === 'leave' && (
            <label className="block text-xs font-medium text-slate-700 space-y-1">
              <span>Resolution</span>
              <select
                aria-label={`Leave resolution ${record.code}`}
                value={decision}
                onChange={e => setDecision(e.target.value)}
                className="erp-input"
              >
                <option value="REGULAR_PAID_LEAVE">Regular paid leave — cancel the extra salary adjustment</option>
                <option value="APPROVED_ENCASHMENT">Approved encashment — include as a separate payroll addition</option>
              </select>
            </label>
          )}
          <label className="block text-xs font-medium text-slate-700 space-y-1">
            <span>Approval reference</span>
            <input
              aria-label={`Approval reference ${record.code}`}
              maxLength={300}
              value={reference}
              onChange={e => setReference(e.target.value)}
              className="erp-input"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700 space-y-1">
            <span>Review note</span>
            <textarea
              aria-label={`Compensation review note ${record.code}`}
              maxLength={2000}
              value={note}
              onChange={e => setNote(e.target.value)}
              rows={2}
              className="erp-input"
            />
          </label>
          <FormError message={error} />
          <ActionButton size="sm" disabled={busy || !note.trim() || !reference.trim()} onClick={submit}>
            Confirm HR decision
          </ActionButton>
        </fieldset>
      )}
    </div>
  );
}
