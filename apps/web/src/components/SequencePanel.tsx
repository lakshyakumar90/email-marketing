import {useState} from 'react';
import {apiFetch} from '../lib/api';
type Entry={email:string;messages:string[];first:number;revision:string};
type Page={entries:Entry[];more:boolean;stopped:boolean};
export function SequencePanel({id}:{id:string}){
 const [page,setPage]=useState<Page>();
 const [selected,pick]=useState<Entry>();
 const [search,query]=useState('');
 const [busy,lock]=useState(false);
 const [note,say]=useState('');
 const [confirm,ask]=useState(false);
 const request=(payload:object)=>apiFetch<Page>('/campaigns/'+id+'/sequence',{method:'POST',body:JSON.stringify(payload)});
 async function act(op='list',after=''){
   lock(true);say('');
   try{
     if(op==='stop'){await request({op});window.location.reload();return}
     if(op==='edit'&&selected){
       await request({op,email:selected.email,messages:selected.messages,revision:selected.revision});
       say('Saved pending follow-ups for '+selected.email);
     }
     setPage(await request({op:'list',after,search}));pick(undefined);
   }catch{say('Could not apply this action. Refresh to check whether sending has started.')}
   finally{lock(false)}
 }
 return <div className="text-sm font-normal" onClick={e=>e.stopPropagation()}>
  <button type="button" className="underline underline-offset-4" disabled={busy} onClick={()=>void act()}>Manage follow-ups</button>
  {note && !page && <p>{note}</p>}
  {page && <dialog open aria-label="Follow-up sequence" className="fixed inset-0 z-50 m-auto max-h-[85vh] w-[min(94vw,640px)] overflow-auto whitespace-normal rounded-xl border bg-background p-5 text-foreground shadow-xl">
    <div className="flex justify-between"><strong>Follow-ups for this campaign</strong><button onClick={()=>{setPage(undefined);ask(false);say('')}}>Close</button></div>
    {page.stopped?<p className="mt-4">Follow-ups stopped.</p>:<>
      <div className="my-4 flex gap-2"><input className="flex-1 rounded border bg-background p-2" placeholder="Search recipient email" value={search} onChange={e=>query(e.target.value)}/><button disabled={busy} onClick={()=>void act()}>Search</button></div>
      <select className="w-full rounded border bg-background p-2" aria-label="Recipient" value={selected?.email??''} onChange={e=>pick(page.entries.find(r=>r.email===e.target.value))}>
        <option value="">Choose a recipient</option>{page.entries.map(r=><option key={r.email} value={r.email}>{r.email} · {r.messages.length} pending</option>)}
      </select>
      {!page.entries.length&&<p>No matching follow-ups.</p>}
      {page.more&&<button disabled={busy} onClick={()=>void act('list',page.entries.at(-1)?.email)}>Next 50</button>}
      {selected?.messages.map((text,i)=><label key={i} className="mt-3 block">Follow-up {selected.first+i}
       <textarea className="block w-full rounded border bg-background p-2" maxLength={8192} rows={4} value={text} onChange={e=>pick({...selected,messages:selected.messages.map((v,j)=>i===j?e.target.value:v)})}/>
      </label>)}
      {!!selected?.messages.length && <button className="my-3 rounded bg-primary px-3 py-2 text-primary-foreground" disabled={busy||selected.messages.some(v=>!v.trim())} onClick={()=>void act('edit')}>Save recipient messages</button>}
      <div className="mt-4 border-t pt-3">{confirm?<><p>Stop all remaining steps for every recipient? Initial emails will continue. Submissions already in progress may finish. This cannot be undone.</p>
      <button disabled={busy} className="mr-5 text-destructive" onClick={()=>void act('stop')}>Confirm stop</button><button onClick={()=>ask(false)}>Keep running</button></>:<button className="text-destructive" onClick={()=>ask(true)}>Stop all follow-ups</button>}</div>
    </>}
    <p role="status">{note}</p>
  </dialog>}
 </div>
}
export function SequenceTabs({active,onChange}:{active:boolean;onChange:(v:boolean)=>void}){
 return <div className="flex gap-2">{['Initial campaigns','Follow-up campaigns'].map((label,i)=><button key={label} type="button" aria-pressed={active===!!i} onClick={()=>onChange(!!i)} className={'rounded-md px-3 py-2 text-sm '+(active===!!i?'bg-primary text-primary-foreground':'border')}>{label}</button>)}</div>
}
