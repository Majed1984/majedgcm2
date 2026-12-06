import React,{useEffect,useState} from 'react';
import axios from 'axios';
import {hasPermission} from '../lib/erp-engines';
export default function PayrollPolicyWorkspace({role}:{role:string}) {
 const [policies,setPolicies]=useState<any[]>([]),[people,setPeople]=useState<any[]>([]),[cursor,setCursor]=useState(''),[search,setSearch]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [draft,setDraft]=useState({cohort:'LEGACY',wageBasis:'REGISTERED_WAGE',effectiveFrom:'',effectiveTo:'',employeeRate:'',employerRate:'',monthlyCap:'45000',sourceUrl:'https://www.gosi.gov.sa/'});
 const [selected,setSelected]=useState<any>(null),[cohort,setCohort]=useState('EXPAT'),[reference,setReference]=useState(''),[note,setNote]=useState(''),[wage,setWage]=useState(''),[approval,setApproval]=useState('');
 const canAuthor=hasPermission(role,'hr','manage'),canApprove=hasPermission(role,'finance','approve');
 const input = 'erp-input mt-1';
 async function load(next='',append=false){try {const [p,w]=await Promise.all([axios.get('/api/hr/payroll-policies',{params:{pageSize:100}}),axios.get('/api/hr/statutory-review',{params:{search,includeReviewed:true,pageSize:50,...(next?{cursor:next}:{})}})]);setPolicies(p.data);setPeople(old=>append?[...old,...w.data]:w.data);setCursor(w.headers['x-next-cursor']||'');}catch(e:any){setError(e.response?.data?.error||'Unable to load policy workspace.');}}
 useEffect(()=>{void load();},[search]);
 async function act(operation:()=>Promise<any>,message:string){setBusy(true);setError('');setNotice('');try{await operation();setNotice(message);await load();}catch(e:any){setError(e.response?.data?.error||'Operation failed. Refresh and retry.');}finally{setBusy(false);}}
 return (
  <section className="space-y-6 max-w-6xl min-w-0 animate-fade-in">
   <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs space-y-1.5">
    <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">Statutory payroll policies</h1>
    <p className="text-xs sm:text-sm text-brand-text-secondary leading-relaxed">
     HR verifies contribution categories using supporting records. A different Finance approver approves the effective rules. Existing employee classifications remain pending until reviewed. Rates shown here require official verification.
    </p>
   </div>
   {error && (
    <p role="alert" className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-medium">
     {error}
    </p>
   )}
   {notice && (
    <p role="status" className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-medium">
     {notice}
    </p>
   )}
   {canAuthor && (
    <form
     className="border border-brand-border rounded-xl bg-white p-5 shadow-xs grid grid-cols-1 sm:grid-cols-2 gap-4"
     onSubmit={e => {
      e.preventDefault();
      void act(
       () =>
        axios.post('/api/hr/payroll-policies', {
         ...draft,
         employeeRate: Number(draft.employeeRate) / 100,
         employerRate: Number(draft.employerRate) / 100,
         monthlyCap: Number(draft.monthlyCap),
        }),
       'Draft created. Finance must review and approve it.'
      );
     }}
    >
     <h2 className="font-semibold text-base text-slate-900 sm:col-span-2">Create policy draft</h2>
     <label className="text-xs font-medium text-slate-700">
      Contribution category
      <select className={input} value={draft.cohort} onChange={e => setDraft({ ...draft, cohort: e.target.value })}>
       <option value="LEGACY">Saudi — existing system</option>
       <option value="NEW_ENTRANT">Saudi — new entrant system</option>
       <option value="EXPAT">Non-Saudi employee</option>
      </select>
     </label>
     <label className="text-xs font-medium text-slate-700">
      Contributory wage basis
      <select className={input} value={draft.wageBasis} onChange={e => setDraft({ ...draft, wageBasis: e.target.value })}>
       <option value="REGISTERED_WAGE">Verified registered monthly wage</option>
       <option value="EARNED_WAGES">Earned basic salary and housing</option>
      </select>
     </label>
     {[
      ['effectiveFrom', 'First effective day', 'date'],
      ['effectiveTo', 'Last effective day', 'date'],
      ['employeeRate', 'Employee contribution (%)', 'number'],
      ['employerRate', 'Employer contribution (%)', 'number'],
      ['monthlyCap', 'Monthly wage cap (SAR)', 'number'],
      ['sourceUrl', 'Official GOSI source', 'url'],
     ].map(([key, label, type]) => (
      <label key={key} className="text-xs font-medium text-slate-700">
       {label}
       <input
        className={input}
        type={type}
        step={type === 'number' ? '0.0001' : undefined}
        required
        value={(draft as any)[key]}
        onChange={e => setDraft({ ...draft, [key]: e.target.value })}
       />
      </label>
     ))}
     <p className="text-xs text-slate-500 sm:col-span-2 leading-relaxed">
      Use whole calendar months, at most one year. Enter total employee/employer rates applicable to this category, including applicable branches. Do not infer new-system eligibility from company hire date.
     </p>
     <div className="sm:col-span-2">
      <button
       disabled={busy}
       className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
      >
       Save draft
      </button>
     </div>
    </form>
   )}
   <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-4">
    <h2 className="font-semibold text-base text-slate-900">Policy register</h2>
    <label className="block text-xs font-medium text-slate-700 max-w-md">
     Finance approval reference
     <input className={input} value={approval} onChange={e => setApproval(e.target.value)} />
    </label>
    <div className="space-y-3">
     {policies.map(p => (
      <article key={p.id} className="border border-brand-border rounded-xl p-4 bg-slate-50/40 space-y-2">
       <h3 className="font-semibold text-sm text-slate-900">
        {p.cohort} · {p.status}
       </h3>
       <p className="text-xs sm:text-sm text-slate-700 tabular-nums break-words">
        {p.effectiveFrom.slice(0, 10)} through {new Date(new Date(p.effectiveTo).getTime() - 86400000).toISOString().slice(0, 10)} · Employee {(p.employeeRate * 100).toFixed(3)}% · Employer {(p.employerRate * 100).toFixed(3)}% · Cap SAR {p.monthlyCap}
       </p>
       <p className="text-xs text-slate-500 break-words">
        {p.wageBasis} ·{' '}
        <a className="text-brand-purple underline hover:text-indigo-700" href={p.sourceUrl} target="_blank" rel="noreferrer">
         Official source
        </a>
       </p>
       {p.status === 'DRAFT' && canApprove && (
        <button
         disabled={busy || !approval.trim()}
         className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-3.5 py-1.5 text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
         onClick={() =>
          void act(
           () =>
            axios.post(`/api/hr/payroll-policies/${p.id}/approve`, {
             approvalReference: approval,
             expectedUpdatedAt: p.updatedAt,
            }),
           'Policy approved; its rules are immutable.'
          )
         }
        >
         Approve reviewed policy
        </button>
       )}
       {p.approvalReference && <p className="text-xs font-medium text-emerald-700">Approval: {p.approvalReference}</p>}
      </article>
     ))}
    </div>
   </div>
   <div className="border border-brand-border rounded-xl bg-white p-5 shadow-xs space-y-4">
    <h2 className="font-semibold text-base text-slate-900">Employee contribution review</h2>
    <label className="block text-xs font-medium text-slate-700 max-w-md">
     Search employee name or code
     <input className={input} value={search} onChange={e => setSearch(e.target.value)} />
    </label>
    <div className="space-y-2.5">
     {people.map(w => (
      <article key={w.id} className="border border-brand-border rounded-xl p-4 flex flex-wrap justify-between items-center gap-3 hover:bg-slate-50/50 transition-colors">
       <div className="min-w-0">
        <strong className="font-semibold text-sm text-slate-900 block break-words">
         {w.code} · {w.full_name}
        </strong>
        <p className="text-xs text-slate-500 mt-0.5 break-words">
         {w.nationality || 'Nationality requires review'} · {w.gosiCohort || 'Unreviewed'} · {w.gosiReviewReference || 'No supporting reference'}
        </p>
       </div>
       {canAuthor && (
        <button
         className="text-xs font-semibold text-brand-purple hover:text-indigo-700 underline cursor-pointer shrink-0"
         onClick={() => {
          setSelected(w);
          setCohort(w.gosiCohort || (w.isSaudiNational ? 'LEGACY' : 'EXPAT'));
          setReference(w.gosiReviewReference || '');
          setWage(w.gosiRegisteredWage?.toString() || '');
          setNote('');
         }}
        >
         Review category
        </button>
       )}
      </article>
     ))}
    </div>
    {cursor && (
     <button
      className="inline-flex items-center justify-center rounded-lg border border-brand-border bg-white hover:bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
      onClick={() => void load(cursor, true)}
     >
      Load more employees
     </button>
    )}
    {selected && (
     <form
      className="border-t border-brand-border pt-4 space-y-3"
      onSubmit={e => {
       e.preventDefault();
       void act(
        () => axios.post(`/api/hr/statutory-review/${selected.id}`, { cohort, reference, note, registeredWage: wage }).then(() => setSelected(null)),
        'Employee contribution category reviewed.'
       );
      }}
     >
      <h3 className="font-semibold text-sm text-slate-900">Review {selected.full_name}</h3>
      <label className="block text-xs font-medium text-slate-700">
       Verified category
       <select className={input} value={cohort} onChange={e => setCohort(e.target.value)}>
        <option value="LEGACY">Saudi — existing system</option>
        <option value="NEW_ENTRANT">Saudi — new entrant system</option>
        <option value="EXPAT">Non-Saudi employee</option>
       </select>
      </label>
      <label className="block text-xs font-medium text-slate-700">
       Supporting record reference
       <input className={input} required value={reference} onChange={e => setReference(e.target.value)} />
      </label>
      <label className="block text-xs font-medium text-slate-700">
       Registered monthly wage (SAR)
       <input className={input} type="number" min="0.01" step="0.01" value={wage} onChange={e => setWage(e.target.value)} />
      </label>
      <label className="block text-xs font-medium text-slate-700">
       Review note
       <textarea className={input} required value={note} onChange={e => setNote(e.target.value)} rows={2} />
      </label>
      <button
       disabled={busy}
       className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
      >
       Save contribution review
      </button>
     </form>
    )}
   </div>
  </section>
 );
}
