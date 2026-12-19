import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { createPortal } from 'react-dom';
import { RecipientEditor, ready, type Message } from './RecipientEditor';
import { Button, Input } from './ui';
export { ready, SavedMessages, type Message } from './RecipientEditor';

export function CustomMessages({value, change, contacts, importAction}: {
  importAction?: React.ReactNode;
  value: Message[];
  change: (rows: Message[]) => void;
  contacts?: string[];
}) {
  const [query, search] = useState('');
  const [pending, filter] = useState(false);
  const [page, go] = useState(0);
  const [draft, edit] = useState<Message | null>(null);
  const [original, select] = useState('');
  const [error, report] = useState('');
  const [checks,setChecks]=useState<Record<string,string>>({});
  const [checking,setChecking]=useState(false);
  const [progress,setProgress]=useState('');
  async function verify(emails:string[]){
    if(checking)return;
    setChecking(true);
    setProgress('');
    try {
      for(let i=0;i<emails.length;i+=20){
        const results=await apiFetch<{email:string;valid?:boolean;result:string}[]>('/campaigns/check-addresses',{
          method:'POST',body:JSON.stringify({emails:emails.slice(i,i+20)})
        });
        setChecks(prev=>({...prev,...Object.fromEntries(results.map(row=>[row.email,row.result]))}));
        setProgress('Checked '+(i+results.length)+' of '+emails.length);
      }
    } catch {setProgress('Could not finish verification. Retry.');}
    finally {setChecking(false);}
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const open = !!draft;
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const unfinished = value.filter(m => !ready(m)).length;
  const term = query.trim().toLowerCase();
  const rows = value.filter(m => (!pending || !ready(m)) && (m.email+' '+m.subject).toLowerCase().includes(term));
  const last = Math.max(0, Math.ceil(rows.length / 20)-1);
  const current = Math.min(page,last);
  function start(row?: Message) {
    report('');
    select(row?.email ?? '');
    edit(row ?? {email:'',subject:'',body:''});
  }
  function close() {
    dialog.current?.close();
    edit(null);
  }
  async function save() {
    if (!draft) return;
    const email = draft.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return report('Enter a valid email address.');
    if (value.some(m=>m.email!==original && m.email.toLowerCase()===email)) return report('This email is already included.');
    if (!ready(draft)) return report('Complete the subject, message and any follow-ups. Use 1 to 30 days per follow-up.');
    setChecking(true);
    try {
      const [res] = await apiFetch<Array<{ email: string; valid?: boolean; result: string }>>('/campaigns/check-addresses', {
        method: 'POST',
        body: JSON.stringify({ emails: [email] }),
      });
      if (!res || res.email !== email) return report('Missing verification result. Retry.');
      setChecks((prev) => ({ ...prev, [email]: res.result }));
      if (res.valid !== true) {
        report(res.result);
        return;
      }
    } catch {
      report('Could not verify email MX record. Please retry.');
      return;
    } finally {
      setChecking(false);
    }
    const updated = {...draft,email};
    change(original ? value.map(m=>m.email===original ? updated : m) : [...value,updated]);
    if (!original) { search(''); filter(false); go(Math.floor(value.length/20)); }
    close();
  }
  return <section aria-labelledby="recipient-heading" className="rounded-xl border bg-card text-sm">
    <header className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div>
        <h2 id="recipient-heading" className="font-semibold">Recipients</h2>
        <p role="status" className="mt-1 text-muted-foreground">{value.length
          ? (value.length-unfinished)+' of '+value.length+' messages ready'
          : contacts ? 'No active contacts in this audience.' : 'Only the people you add here will receive this campaign.'}</p>
      </div>
      <div className="flex flex-wrap gap-2">{importAction}
      <Button type="button" size="sm" aria-haspopup="dialog" disabled={value.length>=10000} onClick={()=>start()}>Add recipient</Button></div>
    </header>
    {!!value.length && <>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <Button type="button" size="sm" variant="outline" disabled={checking} onClick={()=>verify(value.map(m=>m.email))}>Verify all emails</Button>
        <span role="status">{progress}</span>
        <Input className="min-w-0 flex-1" type="search" aria-label="Search recipients" placeholder="Search email or subject" value={query} onChange={e=>{search(e.target.value);go(0);}}/>
        <Button type="button" size="sm" variant="outline" aria-pressed={pending} onClick={()=>{filter(!pending);go(0);}}>{pending?'Show all':'Unfinished ('+unfinished+')'}</Button>
      </div>
      <ul aria-label="Campaign recipients" className="max-h-80 overflow-y-auto" key={current+query+pending}>
        {rows.slice(current*20,current*20+20).map(m=><li key={m.email} className="flex items-center gap-3 border-t px-4 py-3">
          <button type="button" className="min-w-0 flex-1 text-left" aria-haspopup="dialog" aria-label={'Edit message for '+m.email} onClick={()=>start(m)}>
            <strong className="block truncate font-medium">{m.email}</strong>
            {checks[m.email] && <span className={`block text-xs font-medium ${checks[m.email].startsWith('Mail domain') ? 'text-muted-foreground' : !checks[m.email].startsWith('Mailbox accepted') ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400'}`}>{checks[m.email]}</span>}
            <span className="block truncate text-xs text-muted-foreground">{m.subject || 'Write a message'}</span>
          </button>
          <span className="text-xs">{ready(m)?'Ready':'Draft'}</span>
          <Button type="button" size="sm" variant="outline" aria-label={'Remove '+m.email} onClick={()=>{
            if (!(m.subject || m.body) || confirm('Remove '+m.email+' and its message?')) change(value.filter(item=>item!==m));
          }}>Remove</Button>
        </li>)}
      </ul>
      {!rows.length && <p className="px-4 pb-3">No matching recipients.</p>}
      {last>0 && <div className="flex items-center justify-end gap-3 border-t p-3">
        <Button type="button" variant="outline" disabled={!current} onClick={()=>go(current-1)}>Previous</Button>
        <span aria-live="polite">{current+1} of {last+1}</span>
        <Button type="button" variant="outline" disabled={current===last} onClick={()=>go(current+1)}>Next</Button>
      </div>}
    </>}
    <p className="border-t px-4 py-3 text-xs text-muted-foreground">An unsubscribe button is added automatically to every email.</p>
    {draft && createPortal(<dialog ref={dialog} aria-labelledby="recipient-title" onCancel={close}
      className="m-auto max-h-[90dvh] w-[94vw] max-w-xl rounded-xl border bg-background text-foreground shadow-xl backdrop:bg-black/60">
      <form onSubmit={e=>{e.preventDefault();e.stopPropagation();void save();}} className="text-sm">
        <div className="space-y-3 border-b p-4">
          <h2 id="recipient-title" className="text-lg font-semibold">{original?'Edit recipient':'Add recipient'}</h2>
          <label className="block">Email address<Input autoFocus required type="email" value={draft.email} onChange={e=>edit({...draft,email:e.target.value})}/></label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!draft.email.trim() || checking} onClick={()=>verify([draft.email])}>{checking?'Checking…':'Verify email'}</Button>
            <span role="status">{checks[draft.email.trim().toLowerCase()] ?? (progress.startsWith('Could')?progress:'')}</span>
          </div>
          <p className="text-xs text-muted-foreground">Checks format and domain mail records. This cannot confirm the individual inbox exists.</p>
          <p className="text-xs text-muted-foreground">New addresses are saved to workspace contacts when you save the campaign.</p>
        </div>
        <RecipientEditor compact rows={[draft]} change={items=>edit(items[0])}/>
        <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t bg-background p-4">
          {error && <p role="alert" className="w-full text-destructive">{error}</p>}
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit">{original?'Save changes':'Save recipient'}</Button>
        </footer>
      </form>
    </dialog>,document.body)}
  </section>;
}
