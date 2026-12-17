import {useState} from 'react';
import {apiFetch} from '../lib/api';
type Entry={id:string;email:string;campaign:string;opened:string};
export function OpenedList(){
  const [rows,setRows]=useState<Entry[]>([]);
  const [status,setStatus]=useState('');
  async function load(after?:string){
    setStatus('Loading…');
    try {
      const result=await apiFetch<Entry[]>('/campaigns/opened-unanswered'+(after?'?after='+after:''));
      setRows(after?[...rows,...result]:result);
      setStatus(!result.length&&!after?'No matching recipients':result.length===100?'More':'');
    }catch{setStatus('Unable to load recipients')}
  }
  return <details className="rounded border p-3 text-sm" onToggle={e=>{if(e.currentTarget.open)void load()}}>
    <summary className="cursor-pointer">Opened without a reply · All campaigns</summary>
    {rows.map(r=><div key={r.id} className="grid grid-cols-3 gap-2 border-t py-2"><span>{r.email}</span><span>{r.campaign}</span><span>{new Date(r.opened).toLocaleString()}</span></div>)}
    {status==='More'?<button onClick={()=>load(rows.at(-1)?.id)}>Load more</button>:status}
  </details>
}