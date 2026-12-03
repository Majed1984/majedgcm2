import { PROJECT_ACTIVE_ASSIGNMENT_STATUSES } from "../../lib/projectPersonnel";
import { useEffect, useState } from 'react';
import axios from 'axios';
import { ActionButton, FormError, FormSuccess, StatusBadge } from '../SharedComponents';
import { hasPermission } from '../../lib/erp-engines';
import { formatSafe } from '../../lib/dateUtils';
export default function ProjectPersonnelTimesheets({ project, role }: { project: any; role: string }) {
  const [roster, setRoster] = useState<any[]>([]), [history, setHistory] = useState<any[]>([]), [candidates, setCandidates] = useState<any[]>([]);
  const [search, setSearch] = useState(''), [workerId, setWorkerId] = useState(''), [workDate, setWorkDate] = useState(formatSafe(new Date(), 'yyyy-MM-dd'));
  const [assignmentStart, setAssignmentStart] = useState(formatSafe(new Date(), 'yyyy-MM-dd')), [assignmentEnd, setAssignmentEnd] = useState('');
  const [hours, setHours] = useState<Record<string, { selected: boolean; regular: string; overtime: string; notes: string }>>({});
  const [nextTimeCursor,setNextTimeCursor]=useState('');
  const [endAssignment,setEndAssignment]=useState(''),[endDate,setEndDate]=useState(formatSafe(new Date(),'yyyy-MM-dd')),[endNote,setEndNote]=useState('');
  const [error, setError] = useState<string | null>(null), [success, setSuccess] = useState<string | null>(null), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const canEdit = hasPermission(role, 'projects', 'edit');
  const canSubmitTime = hasPermission(role, 'projects', 'submit_time');
  const canReview = role === 'Project Manager' || hasPermission(role, 'projects', 'approve');
  const load = async () => {
    const [people, time] = await Promise.all([axios.get(`/api/projects/${project.id}/personnel`), axios.get(`/api/projects/${project.id}/timesheets`)]);
    setRoster(people.data); setHistory(time.data);setNextTimeCursor(time.headers?.["x-next-cursor"]||"");
  };
  useEffect(() => { let active = true; setLoading(true); setError(null);
    Promise.all([axios.get(`/api/projects/${project.id}/personnel`), axios.get(`/api/projects/${project.id}/timesheets`)]).then(([people, time]) => { if (active) { setRoster(people.data); setHistory(time.data);setNextTimeCursor(time.headers?.["x-next-cursor"]||""); } }).catch(e => { if (active) setError(e.response?.data?.error || 'Unable to load project personnel and time.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [project.id]);
  useEffect(() => {
    if (!canEdit) return;
    let active = true; const controller = new AbortController();
    const timer = setTimeout(() => axios.get(`/api/projects/${project.id}/personnel/candidates`, { signal: controller.signal, params: { search } }).then(r => { if (active) setCandidates(r.data); }).catch(e => { if (active) { setCandidates([]); setError(e.response?.data?.error || 'Unable to search assignable personnel.'); } }), 250);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [project.id, search, canEdit]);
  const run = async (action: () => Promise<any>, message: string) => {
    if (busy) return; setBusy(true); setError(null); setSuccess(null);
    try { await action(); await load(); setSuccess(message); } catch (e: any) { setError(e.response?.data?.error || 'Unable to confirm the change. Refresh before retrying.'); } finally { setBusy(false); }
  };
  const update = (id: string, key: string, value: any) => setHours(previous => ({ ...previous, [id]: { selected: false, regular: '8', overtime: '0', notes: '', ...previous[id], [key]: value } }));
  const submitTime = (event: React.FormEvent) => {
    event.preventDefault();
    const entries = Object.entries(hours).filter(([, value]) => value.selected).map(([assignmentId, value]) => ({ assignmentId, regularHours: Number(value.regular), overtimeHours: Number(value.overtime), notes: value.notes }));
    if (!entries.length) { setError('Select at least one assigned person.'); return; }
    run(async () => { await axios.post(`/api/projects/${project.id}/timesheets`, { workDate, entries }); setHours({}); }, 'Project time submitted. Department-linked manpower time is awaiting Manpower approval; other entries remain project operational time.');
  };
  return <section className="space-y-5" data-testid="project-personnel-timesheets">
    <div><h2 className="text-xl font-bold">Personnel & Timesheets</h2><p className="text-sm text-slate-600 mt-1">Record time for people assigned to this project. Company employee time does not compile hourly payroll or change approved monthly salaries. Correct a rejected project-only entry by submitting that person and date again. Department-linked corrections stay in the existing Manpower review workflow.</p></div>
    <FormError message={error} /><FormSuccess message={success} />
    {canEdit && <form onSubmit={event => { event.preventDefault(); run(async () => { await axios.post(`/api/projects/${project.id}/personnel`, { workerId, startDate: assignmentStart, endDate: assignmentEnd || null }); setWorkerId(''); }, 'Person assigned to project.'); }} className="border rounded-xl bg-white p-5 space-y-3">
      <h3 className="font-bold">Assign project personnel</h3><p className="text-sm text-slate-600">Search reviewed company employees or manpower workers. Personnel files remain in their owning module.</p>
      <fieldset disabled={busy} className="grid md:grid-cols-2 gap-3"><label>Search by name or code<input aria-label="Search project personnel" value={search} onChange={event => { setSearch(event.target.value); setWorkerId(''); }} className="block w-full border rounded p-2" /></label>
        <label>Person<select required aria-label="Person to assign" value={workerId} onChange={e => setWorkerId(e.target.value)} className="block w-full border rounded p-2"><option value="">Select a person (up to 50 matches)</option>{candidates.map(person => <option key={person.id} value={person.id}>{person.code} — {person.full_name} · {person.personnelDomain === 'COMPANY_EMPLOYEE' ? 'Company employee' : 'Manpower worker'}</option>)}</select></label>
        <label>Assignment start<input required aria-label="Project assignment start" type="date" value={assignmentStart} onChange={e => setAssignmentStart(e.target.value)} className="block w-full border rounded p-2" /></label><label>Assignment end (optional)<input aria-label="Project assignment end" type="date" min={assignmentStart} value={assignmentEnd} onChange={e => setAssignmentEnd(e.target.value)} className="block w-full border rounded p-2" /></label>
        <ActionButton type="submit" disabled={busy}>Assign to project</ActionButton>
      </fieldset>
    </form>}
    <form onSubmit={submitTime} className="border rounded-xl bg-white p-5 space-y-4"><div className="flex flex-wrap gap-4 items-end justify-between"><h3 className="font-bold">Assigned workers and employees</h3><label>Work date<input required aria-label="Project timesheet date" type="date" value={workDate} onChange={e => setWorkDate(e.target.value)} className="block border rounded p-2" /></label></div>
      {loading ? <p>Loading project personnel…</p> : !roster.length ? <p>No personnel assigned yet. Assign people here or mobilize them through the linked department request.</p> : <div className="overflow-x-auto"><table className="w-full text-sm text-start"><thead><tr>{['Select', 'Person / assignment', 'Record type', 'Regular hours', 'Overtime hours', 'Work notes'].map(label => <th key={label} scope="col" className="p-2 text-start">{label}</th>)}</tr></thead><tbody>{roster.map(assignment => <tr key={assignment.id} className="border-t"><td className="p-2"><input type="checkbox" aria-label={`Select ${assignment.worker.full_name}`} disabled={!canSubmitTime || busy || !PROJECT_ACTIVE_ASSIGNMENT_STATUSES.includes(assignment.status)} checked={hours[assignment.id]?.selected || false} onChange={e => update(assignment.id, 'selected', e.target.checked)} /></td><td className="p-2"><strong>{assignment.worker.full_name}</strong><p>{assignment.worker.code} · {assignment.code}</p><p className="text-xs">{formatSafe(assignment.start_date, 'yyyy-MM-dd')} — {assignment.end_date ? formatSafe(assignment.end_date, 'yyyy-MM-dd') : 'Ongoing'} · {assignment.status}</p></td><td className="p-2">{assignment.worker.personnelDomain === 'COMPANY_EMPLOYEE' ? 'Company employee · monthly payroll separate' : assignment.manpower_requirement_id ? 'Department-linked manpower' : 'Project-managed manpower'}</td>{(['regular', 'overtime'] as const).map(field => <td key={field} className="p-2"><input aria-label={`${assignment.worker.full_name} ${field} hours`} disabled={!canSubmitTime || busy} type="number" min="0" max="24" step="0.25" value={hours[assignment.id]?.[field] ?? (field === 'regular' ? '8' : '0')} onChange={e => update(assignment.id, field, e.target.value)} className="border rounded p-2 w-24" /></td>)}<td className="p-2"><input aria-label={`${assignment.worker.full_name} work notes`} disabled={!canSubmitTime || busy} value={hours[assignment.id]?.notes || ''} onChange={e => update(assignment.id, 'notes', e.target.value)} className="border rounded p-2" /></td></tr>)}</tbody></table></div>}
      {canSubmitTime && <ActionButton type="submit" disabled={busy || loading || !roster.length}>Submit selected timesheets</ActionButton>}
    </form>
    <div className="space-y-3"><div className="flex flex-wrap justify-between gap-3"><h3 className="font-bold">Submitted time — latest 200 entries</h3><ActionButton variant="outline" disabled={busy || loading} onClick={() => run(async () => {}, 'Project time refreshed.')}>Refresh personnel and time</ActionButton></div>
      {!history.length && !loading && <p>No project time submitted.</p>}
      {history.map(entry => <article key={entry.id} className="bg-white border rounded-xl p-4 space-y-2"><div className="flex justify-between gap-3 flex-wrap"><h4 className="font-bold">{entry.worker.full_name} · {formatSafe(entry.workDate, 'yyyy-MM-dd')}</h4><StatusBadge status={entry.nativeTimesheet?.status || entry.status} /></div><p>{entry.code} · Submitted regular {entry.regularHours}h · Submitted overtime {entry.overtimeHours}h</p><p>{entry.notes}</p>{entry.nativeTimesheet && ['APPROVED', 'PROCESSED'].includes(entry.nativeTimesheet.status) && <p>Approved regular {entry.nativeTimesheet.total_approved_regular_hours}h · Approved overtime {entry.nativeTimesheet.total_approved_overtime_hours}h</p>}<p className="text-sm text-slate-600">{entry.nativeTimesheet ? `Manpower approval: ${entry.nativeTimesheet.code}. Payroll/billing requires the existing department approval.` : 'Operational project record only. No automatic payroll or financial posting.'}</p>{entry.reviewNote && <p>Review: {entry.reviewNote}</p>}
        {canReview && !entry.nativeTimesheet && entry.status === 'SUBMITTED' && <div className="flex gap-2 flex-wrap"><input aria-label={`Review note ${entry.code}`} placeholder="Review note (different approver required)" value={reviewNotes[entry.id] || ''} onChange={e => setReviewNotes(previous => ({ ...previous, [entry.id]: e.target.value }))} className="border rounded p-2 grow" />{['APPROVED', 'REJECTED'].map(status => <ActionButton key={status} disabled={busy || !reviewNotes[entry.id]?.trim()} onClick={() => run(() => axios.post(`/api/projects/${project.id}/timesheets/${entry.id}/review`, { status, note: reviewNotes[entry.id] }), 'Project time reviewed.')}>{status === 'APPROVED' ? 'Approve time' : 'Reject time'}</ActionButton>)}</div>}
      </article>)}
    </div>
  {nextTimeCursor&&<ActionButton disabled={busy} onClick={async()=>{setBusy(true);try{const r=await axios.get(`/api/projects/${project.id}/timesheets`,{params:{cursor:nextTimeCursor}});setHistory(previous=>[...previous,...r.data]);setNextTimeCursor(r.headers?.['x-next-cursor']||'');}catch{setError('Unable to load older time entries.');}finally{setBusy(false);}}}>Load older time entries</ActionButton>}
    {canEdit&&<form className="bg-white border rounded-xl p-5 space-y-3" onSubmit={event=>{event.preventDefault();run(async()=>{await axios.post(`/api/projects/${project.id}/personnel/${endAssignment}/end`,{endDate,note:endNote});setEndAssignment('');setEndNote('');},'Project assignment ended; historical records retained.');}}>
      <h3 className="font-bold">End direct project assignment</h3><p className="text-sm text-slate-600">For a transfer, end the current assignment, then assign the person to the destination project from its Personnel workspace. Department-linked workers must be demobilized by Manpower.</p>
      <label className="block">Assignment<select required value={endAssignment} onChange={e=>setEndAssignment(e.target.value)} className="block border p-2 rounded w-full"><option value="">Select active direct assignment</option>{roster.filter(a=>!a.manpower_requirement_id&&PROJECT_ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).map(a=><option key={a.id} value={a.id}>{a.code} — {a.worker?.full_name}</option>)}</select></label>
      <label className="block">Effective end date<input required type="date" value={endDate} onChange={e=>setEndDate(e.target.value)} className="block border p-2 rounded"/></label><label className="block">Reason<textarea required value={endNote} onChange={e=>setEndNote(e.target.value)} className="block border p-2 rounded w-full"/></label><ActionButton type="submit" disabled={busy||!endAssignment}>End assignment</ActionButton>
    </form>}
    </section>;
}
