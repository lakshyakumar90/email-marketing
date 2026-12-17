import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Button, Input } from './ui';

export type Step = { body: string; days: number; opened: boolean };
export type Message = {email:string; subject:string; body:string; remaining?:Step[]; follow?:string; days?:number; opened?:boolean};

function steps(m: Message): Step[] {
  return m.follow == null ? [] : [{body:m.follow, days:m.days ?? 3, opened:!!m.opened}, ...(m.remaining ?? [])];
}
export function ready(m:Message) {
  return !!m.subject.trim() && m.subject.length<=300 && !/[\r\n]/.test(m.subject) &&
    !!m.body.trim() && m.body.length<=8192 && steps(m).every(s=>s.body.trim() && s.body.length<=8192 && Number.isInteger(s.days) && s.days>=1 && s.days<=30);
}

export function RecipientEditor({rows,change,compact}:{rows:Message[];compact?:boolean;change?:(rows:Message[])=>void}) {
  const [query,search]=useState('');
  const [index,pick]=useState(0);
  const [missing,filter]=useState(false);
  const [preview,show]=useState(false);
  const incomplete = rows.filter(m=>!ready(m)).length;
  const activeIndex = Math.min(index, rows.length - 1);
  const row = rows[activeIndex];
  const matches = useMemo(()=>rows.map((m,i)=>({m,i})).filter(({m})=>
    (!missing || !ready(m)) && (m.email+' '+m.subject).toLowerCase().includes(query.trim().toLowerCase())),[query,rows,missing]);
  if(!row) return null;
  const followups=steps(row);
  function patch(fields:Partial<Message>){
    change?.(rows.map(m=>m===row?{...m,...fields}:m));
  }
  function saveSteps(items:Step[]){
    const [first,...remaining]=items;
    patch({follow:first?.body, days:first?.days, opened:first?.opened, remaining});
  }
  const readOnly=!change || preview;
  return <section className={compact?"text-sm":"grid min-w-0 overflow-hidden rounded-xl border bg-card text-sm md:grid-cols-[minmax(210px,32%)_1fr]"}>
    {!compact && <aside className="min-w-0 border-b bg-muted/25 md:border-b-0 md:border-r">
      <div className="space-y-2 border-b p-3">
        <div className="flex items-center justify-between gap-2">
          <strong>{rows.length} recipients</strong>
          {change && <button type="button" aria-pressed={missing} className="text-xs underline underline-offset-4" onClick={()=>filter(!missing)}>{missing?'Show all':incomplete+' unfinished'}</button>}
        </div>
        <div className="relative"><Search className="absolute left-2 top-3 h-4 w-4 text-muted-foreground"/>
          <Input className="pl-8" aria-label="Search messages" placeholder="Email or subject" value={query} onChange={e=>search(e.target.value)}/>
        </div>
      </div>
      <div className="max-h-56 overflow-y-auto md:max-h-[560px]" aria-label="Campaign recipients">
        {!matches.length && <p className="p-4 text-muted-foreground">No matching recipients</p>}
        {matches.map(({m,i})=><button key={m.email} type="button" aria-current={m===row?'true':undefined} onClick={()=>pick(i)}
          className={'flex w-full items-center gap-2 border-b border-l-2 px-3 py-3 text-left '+(m===row?'border-l-emerald-600 bg-emerald-500/10':'border-l-transparent hover:bg-muted')}>
          <span className="min-w-0 flex-1"><span className="block truncate font-medium">{m.email}</span>
          <span className="block truncate text-xs text-muted-foreground">{m.subject||'Subject needed'}</span></span>
          {ready(m)?<Check size={16} className="text-emerald-600" aria-label="Ready"/>:<span className="text-xs text-amber-700">Draft</span>}
        </button>)}
      </div>
    </aside>}
    <div className="min-w-0 space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {compact ? <strong>Message</strong> : <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="icon-sm" aria-label="Previous recipient" disabled={!index} onClick={()=>pick(index-1)}><ChevronLeft size={16}/></Button>
          {activeIndex+1} of {rows.length}
          <Button type="button" variant="outline" size="icon-sm" aria-label="Next recipient" disabled={activeIndex>=rows.length-1} onClick={()=>pick(activeIndex+1)}><ChevronRight size={16}/></Button>
        </div>}
        {change && <Button type="button" size="sm" variant="outline" onClick={()=>show(!preview)}>{preview?'Edit message':'Preview'}</Button>}
      </div>
      {!compact && <p className="break-all"><span className="mr-3 text-muted-foreground">To</span>{row.email}</p>}
      {readOnly ? <article className="break-words border-y py-4"><h3 className="text-base font-semibold">{row.subject}</h3><p className="mt-4 whitespace-pre-wrap">{row.body}</p><div className="mt-8 border-t pt-4 text-center text-xs text-muted-foreground"><p>Don’t want to receive these emails anymore?</p><span className="mt-2 inline-flex rounded-md border px-3 py-1.5 font-medium">Unsubscribe</span><p className="mt-2">A tracked one-click link is added automatically when sent.</p></div></article> :
        <>
          <label className="block space-y-1">Subject<Input placeholder="Subject for this recipient" maxLength={300} value={row.subject} onChange={e=>patch({subject:e.target.value})}/></label>
          <label className="block space-y-1">Message<textarea className="block w-full rounded-lg border bg-background p-3 leading-relaxed" rows={8} maxLength={8192} value={row.body} placeholder="Write the complete email here" onChange={e=>patch({body:e.target.value})}/></label>
        </>}
      {followups.map((step,j)=>{
        const update=(fields:Partial<Step>)=>saveSteps(followups.map((s,k)=>j===k?{...s,...fields}:s));
        return <fieldset key={j} className="min-w-0 space-y-2 rounded-lg border p-3">
          <legend className="px-1 font-medium">Follow-up {j+1}</legend>
          {readOnly?<><div className="text-xs text-muted-foreground">After {step.days} days · {step.opened?'Human open required':'No open required'}</div><p className="whitespace-pre-wrap break-words">{step.body}</p></>:
          <><label>Days after previous email <input className="w-16 rounded border bg-background p-1" type="number" min={1} max={30} value={step.days} onChange={e=>update({days:Number(e.target.value)})}/></label>
          <label className="block"><input type="checkbox" checked={step.opened} onChange={e=>update({opened:e.target.checked})}/> Only after a human open</label>
          <textarea className="w-full rounded border bg-background p-2" aria-label={'Follow-up '+(j+1)} rows={3} maxLength={8192} value={step.body} onChange={e=>update({body:e.target.value})}/>
          <button type="button" className="text-destructive" onClick={()=>saveSteps(followups.filter((_,k)=>j!==k))}>Remove step</button></>}
        </fieldset>;
      })}
      {!readOnly && <div className="flex flex-wrap gap-3">
        {followups.length<5 && <Button variant="outline" size="sm" type="button" onClick={()=>saveSteps([...followups,{days:3,opened:false,body:''}])}>Add follow-up</Button>}
        {!compact && <button type="button" className="text-muted-foreground underline" onClick={()=>{pick(Math.max(0,activeIndex-1));change?.(rows.filter(m=>m!==row));}}>Remove recipient</button>}
      </div>}
    </div>
  </section>;
}

export function SavedMessages({id}:{id:string}){
  const [rows,setRows]=useState<Message[]>([]);
  const [error,setError]=useState('');
  const [more,setMore]=useState(true);
  const [loading,setLoading]=useState(false);
  async function load(after:string, signal?:AbortSignal){
    setLoading(true); setError('');
    try {
      const page=await apiFetch<{items:Message[];more:boolean}>('/campaigns/'+id+'/messages?after='+encodeURIComponent(after),{signal});
      if(signal?.aborted)return;
      setRows(prev=>after?[...prev,...page.items]:page.items); setMore(page.more);
    } catch { if(!signal?.aborted)setError('Could not load messages.'); }
    finally {if(!signal?.aborted)setLoading(false);}
  }
  useEffect(()=>{const ctrl=new AbortController();setRows([]);void load('',ctrl.signal);return ()=>ctrl.abort()},[id]);
  return <div className="space-y-3"><h2 className="font-semibold">Recipient messages</h2>
    <RecipientEditor key={id} rows={rows}/>
    {error && <p role="alert">{error}</p>}
    {more && <Button disabled={loading} variant="outline" onClick={()=>void load(rows.at(-1)?.email??'')}>{loading?'Loading…':'Load more messages'}</Button>}
  </div>;
}
