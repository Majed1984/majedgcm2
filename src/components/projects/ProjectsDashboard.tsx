import {getAuthenticatedRole as sessionRoleValue} from "../../lib/authUtils";
import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, CalendarDays, ChevronDown, ClipboardList, Download, List, Plus, RefreshCw, Search, X } from "lucide-react";
import axios from "axios";
import { Pagination } from "../SharedComponents";
import { hasPermission, shouldMask } from "../../lib/erp-engines";
import { useLanguage } from "../../lib/i18n";
import { dateLabel, deadline, portfolioCsv, scheduleScale, type PortfolioProject } from "./portfolio";
import "./portfolio.css";

type Result = {items:PortfolioProject[]; total:number; today:string; through:string};
type Action = {id:string; title:string; project:{id:string;code:string}; targetDate:string; status:string; kind:string; owner:string};
type Summary = {totalProjects:number;activeProjects:number;projectsOnHold:number;projectsClosing:number;
  projectsNotStarted:number;finishedProjects:number;averageProgress:number;budgetUtilizationPct:number|null;
  deadlines:{overdue:number;due:number;undated:number}};
const pageSize=12;

export default function ProjectsDashboard({role:provided}:{role?:string}={}) {
  const role=provided || sessionRoleValue() || "Viewer";
  const {isRtl}=useLanguage();
  const t=(en:string,ar:string)=>isRtl?ar:en;
  const finance=!shouldMask(role,"projects");
  const [params,setParams]=useSearchParams();
  const origin={portfolio:"/projects?"+params.toString()};
  const query=params.get("q")||"", status=params.get("status")||"ALL", due=params.get("deadline")||"";
  const sort=params.get("sort")||"recent", timeline=params.get("view")==="schedule";
  const page=Math.max(1,Math.min(100000,parseInt(params.get("page")||"1",10)||1));
  const [data,setData]=useState<Result|null>(null);
  const [summary,setSummary]=useState<Summary|null>(null);
  const [actions,setActions]=useState<Action[]|null>(null);
  const [loading,setLoading]=useState(true), [failed,setFailed]=useState(false);
  const [refresh,reload]=useState(0), [summaryBusy,setSummaryBusy]=useState(true);
  const change=(patch:Record<string,string>,replace=false)=>{
    const next=new URLSearchParams(params);
    if (!("page" in patch) && !("view" in patch)) next.delete("page");
    for (const [key,value] of Object.entries(patch)) value ? next.set(key,value) : next.delete(key);
    setParams(next,{replace});
  };
  useEffect(()=>{
    const c=new AbortController();
    setSummaryBusy(true);setSummary(null);setActions(null);
    const get=(path:string)=>axios.get("/api/projects/"+path,{signal:c.signal}).then(r=>r.data).catch(()=>null);
    Promise.all([get("dashboard/stats"),get("actions")]).then(([stats,queue])=>{
      if(c.signal.aborted)return;
      setSummary(stats);setActions(queue?.items??null);setSummaryBusy(false);
    });
    return ()=>c.abort();
  },[refresh,role]);

  useEffect(()=>{
    const c=new AbortController();
    setLoading(true);setFailed(false);
    const timer=setTimeout(async()=>{
      try {
        const res=await axios.get<Result>("/api/projects",{signal:c.signal,params:{
          page,pageSize,search:query.trim(),status,sort,deadline:due||undefined,view:"portfolio"
        }});
        if(c.signal.aborted)return;
        if(page>1 && !res.data.items.length) {
          setParams(old=>{const next=new URLSearchParams(old);next.delete("page");return next;},{replace:true});
          return;
        }
        setData(res.data);
      } catch {
        if(!c.signal.aborted){setFailed(true);setData(null);}
      } finally {if(!c.signal.aborted)setLoading(false);}
    },query?200:0);
    return ()=>{clearTimeout(timer);c.abort();};
  },[page,query,status,sort,due,role,refresh]);

  const reset=()=>change({q:"",status:"",deadline:"",sort:""});
  const rows=data?.items||[];
  const scale=data && timeline ? scheduleScale(rows,data.today) : null;
  const exportPage=()=>{
    const url=URL.createObjectURL(new Blob([portfolioCsv(rows,finance)],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download="projects-page-"+page+".csv";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const phases:[string,string,number?][]=[
    ["ALL",t("All projects","كل المشاريع"),summary?.totalProjects],
    ["PLANNED",t("Planning","التخطيط"),summary?.projectsNotStarted],
    ["ACTIVE",t("Active","قيد التنفيذ"),summary?.activeProjects],
    ["ON_HOLD",t("On hold","متوقف"),summary?.projectsOnHold],
    ["CLOSING",t("Handover","التسليم"),summary?.projectsClosing],
    ["FINISHED",t("Completed & archived","المكتملة والمؤرشفة"),summary?.finishedProjects]
  ];
  const labels:Record<string,string>={...Object.fromEntries(phases),DRAFT:t("Draft","مسودة"),PLANNING:phases[1][1],
    NOT_STARTED:t("Not started","لم يبدأ"),IN_PROGRESS:phases[2][1],COMPLETED:t("Completed","مكتمل"),
    CLOSED:t("Closed","مغلق"),ARCHIVED:t("Archived","مؤرشف"),CANCELLED:t("Cancelled","ملغى")};
  const metrics:[string,string,number|undefined,string][]=[
    ["",t("Total projects","إجمالي المشاريع"),summary?.totalProjects,"#5662c9"],
    ["overdue",t("Past target","تجاوز الموعد"),summary?.deadlines?.overdue,"#be4351"],
    ["due",t("Due within 14 days","تستحق خلال ١٤ يومًا"),summary?.deadlines?.due,"#b37419"],
    ["undated",t("No target date","دون تاريخ مستهدف"),summary?.deadlines?.undated,"#627388"]
  ];
  const filtered=!!(query||due||status!=="ALL");
  const money=(v:number|null)=>v==null?"—":v.toLocaleString(isRtl?"ar-SA":"en-US",{maximumFractionDigits:2});
  return <div className="pm-portfolio" dir={isRtl?"rtl":"ltr"}>
    <header className="pm-split">
      <div><p className="pm-kicker">{t("Operations","العمليات")}</p><h1>{t("Project portfolio","محفظة المشاريع")}</h1></div>
      <div className="pm-tools">
        <button className="pm-button" aria-label={t("Refresh portfolio","تحديث المحفظة")} onClick={()=>reload(n=>n+1)}><RefreshCw size={15}/></button>
        {hasPermission(role,"finance","view") && <Link className="pm-button" to="/invoice-requests">{t("Invoice requests","طلبات الفوترة")}</Link>}
        {hasPermission(role,"projects","create") && <Link className="pm-button pm-primary" to="/projects/new"><Plus size={16}/>{t("New project","مشروع جديد")}</Link>}
      </div>
    </header>
    <section className="pm-summary" aria-label={t("Portfolio totals","إجماليات المحفظة")}>
      {metrics.map(([key,label,count,color])=><button key={key} style={{"--tone":color} as React.CSSProperties}
        aria-pressed={due===key && !query && status==="ALL"} onClick={()=>change({deadline:key,status:"",q:"",sort:key?"target":""})}>
        <span>{label}</span><b>{count??"—"}</b>
      </button>)}
      <div className="pm-progress">
        <span>{t("Average progress","متوسط الإنجاز")}</span>
        <b>{summary?Math.round(summary.averageProgress)+"%":"—"}</b>
        <progress aria-label={t("Average progress","متوسط الإنجاز")} max="100" value={summary?.averageProgress||0}/>
        {finance && summary?.budgetUtilizationPct!=null && <small>{t("Budget used","المستخدم من الميزانية")} · {summary.budgetUtilizationPct}%</small>}
      </div>
    </section>
    {!summaryBusy&&!summary&&<p role="alert">{t("Portfolio totals are unavailable. Refresh to retry.","تعذر تحميل إجماليات المحفظة. أعد التحديث.")}</p>}
    {!summaryBusy && (actions===null ? <p role="alert">{t("Your action list is unavailable.","تعذر تحميل قائمة الإجراءات.")}</p> :
      actions.length>0 && <details className="pm-actions"><summary><ClipboardList size={17}/>{t("My project actions","إجراءات مشاريعي")}
        <span>{actions.length===10?"10+":actions.length}</span><ChevronDown size={16}/></summary>
        {actions.map(a=><Link state={origin} key={a.id} to={"/projects/"+a.project.id+"?tab=controls"}>
          <b>{a.project.code}</b><span>{a.title}</span><small>{a.status==="SUBMITTED"?t("Submitted for review","مقدم للمراجعة"):t("Open","مفتوح")} · {dateLabel(a.targetDate,isRtl)}</small><ArrowUpRight size={15}/>
        </Link>)}</details>)}
    <section className="pm-panel">
      <div className="pm-split pm-top">
        <div className="pm-switch">
          <button aria-pressed={!timeline} onClick={()=>change({view:""})}><List size={15}/>{t("Register","السجل")}</button>
          <button aria-pressed={timeline} onClick={()=>change({view:"schedule"})}><CalendarDays size={15}/>{t("Schedule","الجدول الزمني")}</button>
        </div>
        <button className="pm-button" disabled={loading||!rows.length} onClick={exportPage}><Download size={15}/>{t("Export page","تصدير الصفحة")}</button>
      </div>
      <div className="pm-tabs">{phases.map(([key,label,count])=><button key={key} aria-pressed={key===status}
        onClick={()=>change({status:key==="ALL"?"":key})}>{label} <small>{count??"—"}</small></button>)}</div>
      <div className="pm-tools pm-filter">
        <label><Search size={16}/><input type="search" maxLength={200} aria-label={t("Search projects","بحث المشاريع")}
          placeholder={t("Search by code, title, client, PM, or location...","ابحث بالرمز أو المشروع أو العميل أو المدير أو الموقع")}
          value={query} onChange={e=>change({q:e.target.value},true)}/></label>
        <select aria-label={t("Deadline","الموعد المستهدف")} value={due} onChange={e=>change({deadline:e.target.value})}>
          <option value="">{t("All deadlines","جميع المواعيد")}</option>
          {metrics.slice(1).map(([key,title])=><option key={key} value={key}>{title}</option>)}
        </select>
        <select aria-label={t("Sort projects","ترتيب المشاريع")} value={sort} onChange={e=>change({sort:e.target.value})}>
          <option value="recent">{t("Newest first","الأحدث أولاً")}</option><option value="target">{t("Earliest target","الأقرب موعدًا")}</option>
          <option value="progress">{t("Lowest progress","الأقل إنجازًا")}</option><option value="name">{t("Project name","اسم المشروع")}</option>
        </select>
        {filtered&&<button className="pm-button" onClick={reset}><X size={14}/>{t("Clear","مسح")}</button>}
      </div>
      <div aria-live="polite" aria-busy={loading}>
      {loading?<div className="pm-empty">{t("Loading projects…","جارٍ تحميل المشاريع…")}</div>:
       failed?<div className="pm-empty" role="alert">{t("Projects could not be loaded.","تعذر تحميل المشاريع.")} <button onClick={()=>reload(n=>n+1)}>{t("Try again","إعادة المحاولة")}</button></div>:
       !rows.length?<div className="pm-empty">{filtered?t("No matching projects.","لا توجد مشاريع مطابقة."):t("No projects assigned.","لا توجد مشاريع مسندة.")} {filtered&&<button onClick={reset}>{t("Clear filters","مسح عوامل التصفية")}</button>}</div>:
       <><div className="pm-scroll"><table>
         <thead><tr><th>{t("Project / client","المشروع والعميل")}</th><th>{t("Phase","المرحلة")}</th>
           {scale?<th className="pm-range"><div className="pm-split"><span>{dateLabel(scale.from,isRtl)}</span><span>{t("Planned dates","التواريخ المخططة")}</span><span>{dateLabel(scale.to,isRtl)}</span></div></th>:
           <><th>{t("Manager / site","المدير والموقع")}</th><th>{t("Progress","الإنجاز")}</th>
           {finance&&<th>{t("Actual / budget · SAR","الفعلي والميزانية · ر.س")}</th>}</>}
           <th>{t("Target finish","الانتهاء المستهدف")}</th><th>{t("Open","فتح")}</th></tr></thead>
         <tbody>{rows.map(p=>{
           const flag=deadline(p,data!.today,data!.through);
           const start=scale?.position(p.startDate)??NaN, end=scale?.position(p.targetEndDate)??NaN;
           const pct=Math.max(0,Math.min(100,Math.round(p.progress)));
           const link="/projects/"+p.id;
           return <tr key={p.id}>
             <td className="pm-title"><small><bdi>{p.code}</bdi>{["HIGH","URGENT","CRITICAL"].includes(p.priority)&&<em>{t("High priority","أولوية عالية")}</em>}</small>
               <Link state={origin} to={link}>{p.title}</Link><small>{p.client?.name||p.contract?.client?.name||"—"}
               {p.contract&&hasPermission(role,"contracts","view")&&<> · <Link to={"/contracts/"+p.contract.id}>{p.contract.code}</Link></>}</small></td>
             <td><span className="pm-phase" data-phase={p.status}>{labels[p.status]||p.status}</span></td>
             {scale?<td className="pm-range">
               <div className="pm-track"><i style={{insetInlineStart:scale.position(data!.today)+"%"}} title={t("Today","اليوم")}/>
               {Number.isFinite(start+end)&&end>=start&&<div style={{insetInlineStart:start+"%",width:Math.max(0.5,end-start)+"%"}}><span style={{width:pct+"%"}}/></div>}</div>
               <small>{dateLabel(p.startDate,isRtl)} – {dateLabel(p.targetEndDate,isRtl)} · {pct}%</small></td>:
               <><td>{p.projectManager||t("Unassigned","غير مسند")}<small>{p.site||p.location||"—"}</small></td>
               <td><b>{pct}%</b><progress value={pct} max="100" aria-label={p.title}/></td>
               {finance&&<td className="pm-money"><strong>{money(p.actualCost)}</strong><small>/ {money(p.estimatedCost)}</small>
                 {!!p.estimatedCost && Number(p.actualCost)>p.estimatedCost&&<em>{t("Over budget","تجاوز الميزانية")}</em>}</td>}</>}
             <td className="pm-date" data-flag={flag}>{dateLabel(p.targetEndDate,isRtl)}
               <small>{flag==="overdue"?t("Past target","متأخر"):flag==="due"?t("Due soon","قريب"):flag==="undated"?t("Not scheduled","غير مجدول"):""}</small></td>
             <td><Link className="pm-button" aria-label={t("Open ","فتح ")+p.title} state={origin} to={link+(timeline?"?tab=planning":"")}><ArrowUpRight size={16}/></Link></td>
           </tr>;
         })}</tbody>
       </table></div>
       {scale&&<p className="pm-legend">{t("Line marks today. Dark bars show physical progress within each planned period.","الخط يحدد اليوم واللون الداكن يمثل الإنجاز الفعلي ضمن مدة المشروع.")}</p>}
       <Pagination currentPage={page} totalPages={Math.ceil(data!.total/pageSize)} totalItems={data!.total} pageSize={pageSize} onPageChange={n=>change({page:String(n)})}/></>}
      </div>
    </section>
  </div>;
}
