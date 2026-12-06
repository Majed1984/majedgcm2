import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ActionButton, FormError } from '../SharedComponents';
import { hasPermission } from '../../lib/erp-engines';
export default function IndependentRequestActions({ request, projectId, role, onUpdated }: { request: any; projectId: string; role: string; onUpdated: () => Promise<void> }) {
  const [note, setNote] = useState(''), [reference, setReference] = useState(''), [amounts, setAmounts] = useState<Record<number, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const key = useRef(crypto.randomUUID());
  useEffect(() => { key.current = crypto.randomUUID(); }, [amounts, note, reference]);
  const manage = role === 'Project Manager' || hasPermission(role, 'projects', 'approve');
  const review = async (decision: string) => {
    if (busy) return; setBusy(true); setError(null);
    try { await axios.post(`/api/projects/${projectId}/requisitions/${request.id}/review`, { decision, note }); await onUpdated(); setNote(''); } catch (e: any) { setError(e.response?.data?.error || 'Unable to review this independent request.'); } finally { setBusy(false); }
  };
  const fulfil = async () => {
    if (busy) return;
    const lines = Object.entries(amounts).filter(([, quantity]) => quantity !== '' && Number(quantity) > 0).map(([index, quantity]) => ({ itemIndex: Number(index), quantity: Number(quantity) }));
    if (!lines.length) { setError('Enter at least one fulfilment quantity.'); return; }
    setBusy(true); setError(null);
    try { await axios.post(`/api/projects/${projectId}/requisitions/${request.id}/fulfil`, { lines, note, reference }, { headers: { 'Idempotency-Key': key.current } }); await onUpdated(); setAmounts({}); setNote(''); setReference(''); } catch (e: any) { setError(e.response?.data?.error || 'Unable to confirm fulfilment. Refresh before retrying.'); } finally { setBusy(false); }
  };
  return <div className="border border-indigo-200/80 rounded-lg p-3.5 space-y-3 bg-indigo-50/30"><p className="text-xs sm:text-sm text-slate-700"><strong className="font-semibold text-slate-900">Project-managed request.</strong> No department record is created. Record fulfilment here; assign people in Personnel & Timesheets and post approved expenses through normal project cost controls.</p><FormError message={error} />
    {(request.details.fulfilments || []).map((item: any, index: number) => <p key={index} className="text-xs text-slate-700 bg-white border border-brand-border rounded-lg px-3 py-2">Reference {item.reference}: {item.lines.map((line: any) => `${line.quantity} × ${request.details.items[line.itemIndex]?.description}`).join(', ')} · {item.note}</p>)}
    {manage && ['SUBMITTED', 'APPROVED', 'PARTIALLY_FULFILLED'].includes(request.status) && <fieldset disabled={busy} className="space-y-3"><label className="block text-xs font-semibold text-slate-700">Decision / fulfilment note<textarea aria-label={`Project review note ${request.code}`} value={note} onChange={e => setNote(e.target.value)} className="mt-1 block w-full border border-brand-border rounded-lg px-3 py-2 text-xs bg-white" /></label>
      {request.status === 'SUBMITTED' && <div className="flex gap-2 flex-wrap"><ActionButton type="button" disabled={!note.trim() || busy} onClick={() => review('APPROVED')}>Approve project request</ActionButton><ActionButton type="button" variant="outline" disabled={!note.trim() || busy} onClick={() => review('REJECTED')}>Reject request</ActionButton></div>}
      {['APPROVED', 'PARTIALLY_FULFILLED'].includes(request.status) && <><div className="grid grid-cols-1 md:grid-cols-2 gap-3">{request.workflow.lines.map((line: any, index: number) => line.remaining > 0 && <label key={index} className="block text-xs font-semibold text-slate-700">{line.description} — {line.remaining} remaining<input aria-label={`Fulfil ${request.code} line ${index + 1}`} type="number" min="0" max={line.remaining} step={request.kind === 'MATERIAL' ? '0.01' : '1'} value={amounts[index] || ''} onChange={e => setAmounts(previous => ({ ...previous, [index]: e.target.value }))} className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs font-mono bg-white w-full" /></label>)}</div><label className="block text-xs font-semibold text-slate-700">Supporting reference<input aria-label={`Fulfilment reference ${request.code}`} placeholder="Delivery note, resource allocation or supplier reference" value={reference} onChange={e => setReference(e.target.value)} className="mt-1 block w-full border border-brand-border rounded-lg px-3 py-2 text-xs bg-white" /></label><ActionButton type="button" disabled={busy || !note.trim() || !reference.trim()} onClick={fulfil}>Record project fulfilment</ActionButton></>}
      {request.status === 'APPROVED' && <ActionButton type="button" variant="outline" disabled={busy || !note.trim()} onClick={() => review('CANCELLED')}>Cancel unfulfilled request</ActionButton>}
    </fieldset>}
  </div>;
}
