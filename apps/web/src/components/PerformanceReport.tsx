import {useState,useEffect} from 'react';
import {apiFetch} from '../lib/api';
type Row=Record<string,string|number>;
export function PerformanceReport(){
  const [group,setGroup]=useState('sender');
  const [days,setDays]=useState('7');
  const [rows,setRows]=useState<Row[]>([]);
  const [status,setStatus]=useState('');
  const [revision,refresh]=useState(0);
  const [page,setPage]=useState(0);
  useEffect(()=>{
    let active=true;
    setPage(0);setRows([]);setStatus('Loading report…');
    apiFetch<Row[]>(group==='health'?'/analytics/performance/health':'/analytics/performance?group='+group+'&days='+days).then(data=>{
      if(active){setRows(data);setStatus(data.length?'':group==='health'?'No active mailboxes.':'No sends in this period.')}
    }).catch(()=>{if(active)setStatus('Report unavailable. Try refreshing.')});
    return ()=>{active=false};
  },[days,group,revision]);
  const columns=Object.keys(rows[0]??{});
  function download(){
    const cell=(v:unknown)=>'"'+String(v??'').replace(/^\s*[=+@-]/,s=>"'"+s).replace(/"/g,'""')+'"';
    const csv=[columns.join(','),...rows.map(r=>columns.map(k=>cell(r[k])).join(','))].join('\r\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    a.download='mailforge-'+group+'-'+days+'d.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  return <section className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="mr-auto font-semibold">Delivery and team performance</h2>
      <select aria-label="Group by" className="rounded border bg-background p-2" value={group} onChange={e=>setGroup(e.target.value)}>
        {['sender','employee','campaign','provider','date','health'].map(g=><option key={g} value={g}>By {g}</option>)}</select>
      <select hidden={group==='health'} aria-label="Period" className="rounded border bg-background p-2" value={days} onChange={e=>setDays(e.target.value)}>
        {[1,7,30,90].map(d=><option key={d} value={d}>Last {d*24} hours</option>)}</select>
      <button onClick={()=>refresh(v=>v+1)}>Refresh</button>
      <button disabled={!rows.length} className="rounded border px-3 py-2" onClick={download}>Export CSV</button>
    </div>
    {group==='health'?<p>Current mailbox checks. A DKIM lookup only checks configured selectors and cannot confirm signing. Missing sync pauses automated follow-ups.</p>:<p className="text-muted-foreground">Rates use sent emails. Delivery and complaints depend on provider feedback. Opens and clicks count recipients with likely human activity. Filtered counts nonhuman open events.</p>}
    {status || <><p>{rows.filter(r=>r.alerts).length} groups need review · {rows.length} groups</p>
    <div className="overflow-auto"><table className="w-full whitespace-nowrap text-left tabular-nums"><thead><tr>{columns.map(k=><th className="p-2 capitalize" key={k}>{k.replace('Percent',' %')}</th>)}</tr></thead>
    <tbody>{rows.slice(page*25,page*25+25).map((r,i)=><tr key={i} className="border-t">{columns.map(k=><td className={'p-2 '+(k==='alerts'?'text-destructive':'')} key={k}>{r[k]}</td>)}</tr>)}</tbody></table></div>
    <div className="flex gap-4"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>{page+1} / {Math.ceil(rows.length/25)}<button disabled={(page+1)*25>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div></>}
  </section>
}
