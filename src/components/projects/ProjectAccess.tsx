import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { ActionButton, FormError, FormSuccess } from '../SharedComponents';
export default function ProjectAccess({ projectId }: { projectId: string }) {
  const [data, setData] = useState<any>({ members: [], candidates: [] }), [userId, setUserId] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [success, setSuccess] = useState<string | null>(null);
  const [search,setSearch]=useState(''),[nextCursor,setNextCursor]=useState('');
  const [debouncedSearch,setDebouncedSearch]=useState('');
  const requestId=useRef(0);
  const load = async (cursor?: string) => {
    const current=++requestId.current;
    const response=await axios.get(`/api/projects/${projectId}/access`,{params:{search:debouncedSearch,cursor}});
    if(current!==requestId.current)return;
    setData((previous:any)=>cursor?{...response.data,members:[...previous.members,...response.data.members]}:response.data);
    setNextCursor(response.headers?.['x-next-cursor']||'');
  };
  useEffect(() => {
    const timer=setTimeout(()=>setDebouncedSearch(search),300);
    return ()=>clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    load().catch(() => { if(requestId.current>0) setError('Unable to load project access.'); });
    return ()=>{requestId.current++;};
  }, [projectId,debouncedSearch]);
  const change = async (id: string, revoke: boolean) => {
    if (revoke && !window.confirm('Revoke this user\'s project access?')) return;
    setBusy(true); setError(null); setSuccess(null);
    try { if (revoke) await axios.delete(`/api/projects/${projectId}/access/${id}`, { data: { note } }); else await axios.put(`/api/projects/${projectId}/access/${id}`, { note }); await load(); if (!revoke) setUserId(''); setSuccess(revoke ? 'Project access revoked.' : 'Project access assigned.'); }
    catch (e: any) { setError(e.response?.data?.error || 'Unable to change project access.'); } finally { setBusy(false); }
  };
  return <section className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-3"><h2 className="text-sm font-semibold text-slate-900">Assigned project access</h2><p className="text-xs text-slate-500">Project managers and supervisors require an explicit assignment. Displayed manager names do not grant access.</p><FormError message={error} /><FormSuccess message={success} /><label className="block text-xs font-semibold text-slate-700">Assignment or revocation reason<input aria-label="Project access reason" className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white w-full" value={note} onChange={e => setNote(e.target.value)} /></label><label className="block text-xs font-semibold text-slate-700">Find user<input aria-label="Find project access user" className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white w-full" value={search} onChange={e=>setSearch(e.target.value)} /></label>{data.candidatesMayHaveMore && <p className="text-xs text-slate-500">Refine the search to find additional users.</p>}<label className="block text-xs font-semibold text-slate-700">Active user<select aria-label="Project access user" className="mt-1 block border border-brand-border rounded-lg px-3 py-2 text-xs bg-white w-full" value={userId} onChange={e => setUserId(e.target.value)}><option value="">Choose user</option>{data.candidates.filter((u: any) => !data.members.some((m: any) => m.userId === u.id)).map((u: any) => <option key={u.id} value={u.id}>{u.name} — {u.role}</option>)}</select></label><ActionButton disabled={busy || !userId || !note.trim()} onClick={() => change(userId, false)}>Assign project access</ActionButton><ul className="divide-y divide-slate-100">{data.members.map((m: any) => <li key={m.id} className="flex flex-wrap gap-3 items-center justify-between py-2.5 text-xs text-slate-700"><span><strong className="font-semibold text-slate-900">{m.user.name}</strong> — {m.user.role}</span><ActionButton variant="outline" size="sm" disabled={busy || !note.trim()} onClick={() => change(m.userId, true)}>Revoke access</ActionButton></li>)}</ul>{nextCursor && <ActionButton disabled={busy} onClick={()=>load(nextCursor)}>Load more assignments</ActionButton>}</section>;
}
