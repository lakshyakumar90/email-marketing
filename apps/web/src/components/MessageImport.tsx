import { useState } from 'react';
import { parseCsvRecords } from '../../../../packages/shared/src/csv';
import { CustomMessageSchema } from '../../../../packages/shared/src/schemas';
import type { Message } from './RecipientEditor';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './ui';

type Sender = {id:string; label:string; name?:string};
type Batch = { messages:Message[]; name?:string; minDelaySeconds?:number; senderIds?:string[] };
const limit = 16 * 1024 * 1024;

function parseBatch(text:string, senders:Sender[]):Batch {
  const source=text.trim();
  if (!source) throw Error('Choose a file or paste messages first.');
  if (new Blob([source]).size>limit) throw Error('Choose a file smaller than 16 MB.');
  const json=/^[\[{]/.test(source);
  const data=json ? JSON.parse(source) : parseCsvRecords(source,true).rows;
  const payload=Array.isArray(data)?{messages:data}:data;
  if(!Array.isArray(payload?.messages) || !payload.messages.length || payload.messages.length>10000)
    throw Error('Provide 1–10,000 messages in a JSON array, a messages field or a CSV file.');
  const seen=new Map<string,number>();
  const messages=payload.messages.map((row:unknown,i:number)=>{
    const n=i+(json?1:2);
    if(!row || typeof row!=='object')throw Error('Row '+n+' must be a message.');
    const fields=Object.fromEntries(Object.entries(row).map(([k,v])=>[k.trim().toLowerCase(),v]));
    const parsed=CustomMessageSchema.safeParse({...fields,body:fields.body??fields.message});
    if(!parsed.success){
      const issue=parsed.error.issues[0];
      throw Error('Row '+n+' · '+(issue.path.join('.')||'message')+' · '+issue.message);
    }
    const {email}=parsed.data;
    if(seen.has(email))throw Error('Duplicate email '+email+' in rows '+seen.get(email)+' and '+n+'.');
    seen.set(email,n);
    return parsed.data;
  });
  const {name,minDelaySeconds,senderIds}=payload;
  if(name!==undefined && (typeof name!=='string'||!name.trim()||name.length>180))throw Error('Campaign name must contain 1–180 characters.');
  if(minDelaySeconds!==undefined && (!Number.isInteger(minDelaySeconds)||minDelaySeconds<5||minDelaySeconds>3600))
    throw Error('Use a delay of 5–3,600 whole seconds.');
  const batch:Batch={messages,name:name?.trim(),minDelaySeconds};
  if(senderIds!==undefined){
    if(!Array.isArray(senderIds)||!senderIds.length)throw Error('Provide sender IDs or omit senderIds to keep the form selection.');
    batch.senderIds=Array.from(new Set<string>(senderIds.map((key:unknown)=>{
      const matches=senders.filter(s=>typeof key==='string' && !!key.trim() &&
        [s.id,s.label,s.name].some(value=>value?.toLowerCase()===key.trim().toLowerCase()));
      if(matches.length!==1)throw Error('A sender is paused, unavailable or ambiguous. Check senderIds or omit it and choose senders on the form.');
      return matches[0].id;
    })));
  }
  if(new Blob([JSON.stringify(batch)]).size>limit-4096)throw Error('Messages exceed the draft size limit. Split them into smaller campaigns.');
  return batch;
}

export function MessageImport({existing,senders,apply}:{
  existing:Message[]; senders:Sender[]; apply:(batch:Batch)=>void;
}){
  const [open,toggle]=useState(false);
  const [source,setSource]=useState('');
  const [batch,preview]=useState<Batch>();
  const [error,report]=useState('');
  const [busy,setBusy]=useState(false);
  const [replace,setReplace]=useState(false);
  function reset(text=''){
    setSource(text); preview(undefined); report(''); setReplace(false);
  }
  function review(){
    try {preview(parseBatch(source,senders));report('');}
    catch(e){report(e instanceof SyntaxError?'Invalid JSON. Paste the complete JSON without Markdown fences.':String((e as Error).message));}
  }
  const current=new Set(existing.map(row=>row.email.toLowerCase()));
  const conflict=batch?.messages.find(row=>current.has(row.email));
  const blocked=!replace && (!!conflict || existing.length+(batch?.messages.length??0)>10000);
  return <Dialog open={open} onOpenChange={value=>{if(!busy){reset();toggle(value);}}}>
    <DialogTrigger asChild><Button type="button" variant="outline" size="sm">Import messages</Button></DialogTrigger>
    <DialogContent className="max-w-xl text-sm">
      <DialogHeader>
        <DialogTitle>Import personalized messages</DialogTitle>
        <DialogDescription>Use a campaign JSON payload, a message array or CSV with Email, Subject and Body. Extra spreadsheet columns are ignored.</DialogDescription>
      </DialogHeader>
      <label className="grid gap-2 font-medium">Upload JSON or CSV
        <input type="file" accept=".json,.csv,application/json,text/csv" disabled={busy} onChange={async e=>{
          const file=e.target.files?.[0];
          if(!file)return;
          reset();setBusy(true);
          try {
            if(file.size>limit)throw Error();
            const text=await file.text();
            setSource(text);
          } catch {report('Cannot read file. Use a UTF-8 JSON or CSV file up to 16 MB.');}
          finally {setBusy(false);}
        }}/>
      </label>
      <label className="grid min-w-0 gap-2 font-medium">Paste or edit JSON or CSV
        <textarea rows={5} spellCheck={false} disabled={busy} className="w-full rounded-md border bg-background p-3 font-mono text-xs" value={source} onChange={e=>reset(e.target.value)}/>
      </label>
      {error && <p role="alert" className="break-words text-destructive">{error}</p>}
      {batch && <div className="min-w-0 space-y-2 rounded-lg border p-3">
        <strong role="status">{batch.messages.length} unique messages ready</strong>
        {batch.name && <p className="break-words">{batch.name}</p>}
        <p>{batch.minDelaySeconds ? batch.minDelaySeconds+'s delay':'Keep current delay'} · {batch.senderIds?batch.senderIds.length+' enabled senders':'Keep current senders'}</p>
        <p className="truncate text-muted-foreground">First message · {batch.messages[0].email} · {batch.messages[0].subject}</p>
        {!!existing.length && <label className="flex gap-2"><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>Replace {existing.length} existing recipients instead of appending</label>}
        {blocked && <p role="alert">{conflict?conflict.email+' already exists.':'Combined list exceeds 10,000 recipients.'} Edit the input or select replace.</p>}
      </div>}
      <p className="text-muted-foreground">Only the listed recipients are included. Tracking stays as configured. Review and save the draft separately. Import never sends mail.</p>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>{reset();toggle(false);}}>Cancel</Button>
        {batch ? <Button type="button" disabled={blocked} onClick={()=>{
          apply({...batch,messages:replace?batch.messages:[...existing,...batch.messages]});reset();toggle(false);
        }}>Import {batch.messages.length} messages</Button> :
          <Button type="button" disabled={busy||!source.trim()} onClick={review}>Review import</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
