import React,{useEffect,useState}from'react';import axios from'axios';import{ActionButton,ApprovalAuthorityBanner,FormError,StatusBadge}from'./SharedComponents';import{resolveResourceReviewRule}from'../lib/approvalRouting';
export default function ResourceReviewInbox(){const[rows,setRows]=useState<any[]>([]),[cursor,setCursor]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notes,setNotes]=useState<Record<string,string>>({}),[references,setReferences]=useState<Record<string,string>>({});const currentRole=localStorage.getItem('gcm_user_role')||'Viewer';
 async function load(next?:string){setBusy(true);setError(null);try{const r=await axios.get('/api/projects/resource-reviews',{params:{cursor:next}});setRows(previous=>next?[...previous,...r.data]:r.data);setCursor(r.headers?.['x-next-cursor']||'');}catch(e:any){setError(e.response?.data?.error||'Unable to load resource reviews.');}finally{setBusy(false);}}
 useEffect(()=>{load();},[]);
 async function decide(r:any,path:string,body:any){setBusy(true);setError(null);try{await axios.post(`/api/projects/${r.projectId}/requisitions/${r.id}/${path}`,body);await load();}catch(e:any){setError(e.response?.data?.error||'Review failed.');}finally{setBusy(false);}}
 return (
  <section className="space-y-5 animate-fade-in">
   <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
    <div className="space-y-1">
     <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">Resource request reviews</h1>
     <p className="text-xs sm:text-sm text-brand-text-secondary">
      Review changes and site issues for your responsible department. Project managers review their own project-managed requests here.
     </p>
    </div>
    <ActionButton variant="outline" size="sm" disabled={busy} onClick={() => load()}>
     Refresh reviews
    </ActionButton>
   </div>
   <FormError message={error} />
   {!busy && !rows.length && (
    <div className="bg-white rounded-xl border border-brand-border p-8 text-center text-sm text-brand-text-secondary shadow-xs">
     No pending resource reviews.
    </div>
   )}
   {rows.map(r => (
    <article key={r.id} className="border border-brand-border rounded-xl bg-white p-5 shadow-xs space-y-3.5">
     <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
       <h2 className="font-semibold text-base text-slate-900">
        {r.code} — {r.title}
       </h2>
       <p className="text-xs text-slate-500 mt-0.5">
        {r.project?.code} • {r.destination}
       </p>
       <ApprovalAuthorityBanner
        compact
        workflowKey={resolveResourceReviewRule(r.destination, r.fulfilmentMode).key}
        currentRole={currentRole}
       />
      </div>
      <StatusBadge status={r.status} />
     </div>
     <label className="block text-xs font-medium text-slate-700 space-y-1">
      <span>Review / corrective-action note</span>
      <textarea
       className="erp-input"
       rows={2}
       value={notes[r.id] || ''}
       onChange={e => setNotes({ ...notes, [r.id]: e.target.value })}
      />
     </label>
     {r.details.pendingChange && (
      <div className="p-4 rounded-lg bg-slate-50/80 border border-brand-border space-y-2.5">
       <p className="text-xs sm:text-sm text-slate-700">
        Requested {r.details.pendingChange.action.replaceAll('_', ' ')}: {r.details.pendingChange.note}
       </p>
       {r.details.pendingChange.title && (
        <p className="text-xs text-slate-500">
         Proposed: {r.details.pendingChange.title} • {r.details.pendingChange.startDate} to {r.details.pendingChange.endDate || 'open'}
        </p>
       )}
       <div className="flex flex-wrap gap-2.5">
        {['APPROVED', 'REJECTED'].map(decision => (
         <ActionButton
          key={decision}
          variant={decision === 'APPROVED' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy || !notes[r.id]?.trim()}
          onClick={() => decide(r, 'change-review', { changeId: r.details.pendingChange.id, decision, note: notes[r.id] })}
         >
          {decision === 'APPROVED' ? 'Approve change' : 'Reject change'}
         </ActionButton>
        ))}
       </div>
      </div>
     )}
     {(r.details.siteIssues || []).map((issue: any) => (
      <div key={issue.key} className="border-t border-slate-100 pt-3 space-y-2.5">
       <p className="text-xs sm:text-sm text-slate-700">
        Site {issue.decision.toLowerCase()} — {issue.reference}: {issue.note}
       </p>
       <label className="block text-xs font-medium text-slate-700 space-y-1">
        <span>Corrective-action / return reference</span>
        <input
         className="erp-input"
         value={references[issue.key] || ''}
         onChange={e => setReferences({ ...references, [issue.key]: e.target.value })}
        />
       </label>
       <div className="flex flex-wrap gap-2.5">
        {['CORRECTED', 'RETURNED'].map(resolution => (
         <ActionButton
          key={resolution}
          variant={resolution === 'CORRECTED' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy || !references[issue.key]?.trim() || !notes[r.id]?.trim()}
          onClick={() =>
           decide(r, 'resolve-site-issue', {
            issueKey: issue.key,
            resolution,
            reference: references[issue.key],
            note: notes[r.id],
           })
          }
         >
          {resolution === 'CORRECTED' ? 'Record correction' : 'Record verified return'}
         </ActionButton>
        ))}
       </div>
      </div>
     ))}
    </article>
   ))}
   {cursor && (
    <ActionButton variant="outline" size="sm" disabled={busy} onClick={() => load(cursor)}>
     Load more reviews
    </ActionButton>
   )}
  </section>
 );
}
