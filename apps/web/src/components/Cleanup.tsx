import {useState} from 'react';
import {apiFetch,viewUser} from '../lib/api';
type Preview={count:number;more:boolean;confirmation:string;sample:string[]};
export function Cleanup(){
 const [kind,choose]=useState('contacts');
 const [before,date]=useState('');
 const [search,query]=useState('');
 const [preview,show]=useState<Preview>();
 const [confirm,type]=useState('');
 const [busy,lock]=useState(false);
 const [note,say]=useState('');
 if(viewUser)return null;
 function reset(){show(undefined);type('');say('')}
 async function run(remove=false){
   lock(true);
   try{
     const result=await apiFetch<Preview>('/admin/cleanup',{method:'POST',body:JSON.stringify({kind,before:new Date(before+'T00:00:00').toISOString(),search,confirmation:remove?preview?.confirmation:undefined})});
     reset();
     if(remove)say('Deleted '+result.count+' records. Refresh other views to see the changes.');else show(result);
   }catch{reset();say('Unable to complete cleanup. Refresh and preview again.')}
   finally{lock(false)}
 }
 return <details className="rounded-xl border p-4 text-sm">
   <summary className="cursor-pointer font-semibold">Admin data cleanup</summary>
   <p className="my-3">Workspace-wide permanent deletion. Up to 1,000 matches per batch. Back up first. Removing contacts also removes their list memberships. Campaign deletion includes unsent message drafts.</p>
   <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-3" onChange={reset}>
     <select className="max-w-full rounded border bg-background p-2" aria-label="Data type" value={kind} onChange={e=>choose(e.target.value)}>
       <option value="contacts">Contacts without campaign or reply history</option><option value="lists">Empty unused lists</option><option value="templates">Unused unshared templates</option><option value="campaigns">Draft or cancelled campaigns without recipients</option><option value="imports">Expired CSV imports and reports</option>
     </select>
     <label>{kind==='templates'?'Updated':kind==='imports'?'Expired':'Created'} before <input className="rounded border bg-background p-2" type="date" value={before} onChange={e=>date(e.target.value)}/></label>
     <input className="rounded border bg-background p-2" placeholder={kind==='contacts'?'Email or domain':kind==='imports'?'Checksum contains':'Name contains'} value={search} onChange={e=>query(e.target.value)}/>
     <button disabled={!before} onClick={()=>void run()}>Preview matches</button>
   </fieldset>
   {preview&&<div className="mt-3 space-y-2"><b>{preview.count} records in this batch {preview.more?'· More matches remain':''}</b>
     <ul>{preview.sample.map((v,i)=><li key={i}>{v}</li>)}</ul>
     {!!preview.count&&<div className="flex gap-3"><input className="rounded border bg-background p-2" placeholder={'Type DELETE '+preview.count} value={confirm} onChange={e=>type(e.target.value)}/><button className="text-destructive disabled:opacity-50" disabled={busy||confirm!=='DELETE '+preview.count} onClick={()=>void run(true)}>Permanently delete batch</button></div>}
   </div>}
   <p role="status">{note}</p>
 </details>
}
