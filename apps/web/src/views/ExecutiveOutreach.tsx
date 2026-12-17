import {loadWorkspaceContacts} from '../lib/store';
import {SequencePanel,SequenceTabs} from '../components/SequencePanel';
import {OpenedList} from '../components/OpenedList';
import { MessageImport } from '../components/MessageImport';
import { CustomMessages, ready, SavedMessages, type Message } from '../components/CustomMessages';
import { LeadCounts } from './LeadCounts';
import { ConfirmDialog } from '../components/ConfirmDialog';
import React, { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, CardContent, Input, Label, Textarea } from '../components/ui';
import { apiFetch } from '../lib/api';

interface Resource { id: string; label: string }
interface Campaign { enabledSenderCount?:number; audienceMode?:string; followParent?:string;templateId?:string; id: string; name: string; status: string; sentCount: number; totalRecipients: number; nextSendAt?: string }
interface Reply { id: string; subject: string; fromEmail: string; bodyText: string; isRead: boolean }

export function ExecutiveOutreach({ mode }: { mode: 'campaigns' | 'replies' }) {
  const formRef=React.useRef<HTMLFormElement>(null);
  const [followTab,setFollowTab]=useState(false);
  const [messages,setMessages] = useState<Message[] | null>(null);
  const [contacts,setContacts]=useState<string[] | null>(null);
  const [manualAudience,setManualAudience]=useState(true);
  const [detail,setDetail]=useState('');
  const custom=messages!==null;
  useEffect(()=>{
    if(!custom || manualAudience)return;
    const ctrl=new AbortController();
    loadWorkspaceContacts(ctrl.signal).then(items=>{
      if(ctrl.signal.aborted)return;
      const active=items.filter(l=>l.status==='active').map(l=>l.email.toLowerCase());
      setContacts(active);
      if(!manualAudience)setMessages(previous=>{
        if(previous===null)return previous;
        const saved=new Map(previous.map(message=>[message.email.toLowerCase(),message]));
        return active.map(email=>saved.get(email)??{email,subject:'',body:''});
      });
    },()=>{if(!ctrl.signal.aborted)setError('Cannot load contacts.');});
    return ()=>ctrl.abort();
  },[custom,manualAudience]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [resources, setResources] = useState<{ senders: Resource[]; templates: Resource[] }>({ senders: [], templates: [] });
  const [openReply, setOpenReply] = useState<Reply>();
  const [qualification, setQualification] = useState<{ id: string; interested: boolean }>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  async function reload() {
    if (mode === 'replies') setReplies(await apiFetch<Reply[]>('/unibox/replies'));
    else {
      const [rows, choices] = await Promise.all([
        apiFetch<Campaign[]>('/campaigns'),
        apiFetch<typeof resources>('/campaigns/resources'),
      ]);
      setCampaigns(rows);
      setResources(choices);
    }
  }

  useEffect(() => {
    const refresh = () => void reload().catch(() => setError('Could not load outreach.'));
    refresh();
    const timer = setInterval(refresh, 10_000);
    return () => clearInterval(timer);
  }, [mode]);

  async function change(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      await apiFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      await reload();
      return true;
    } catch {
      setError('Could not complete the action. Check your workspace access and try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await change('/campaigns', 'POST', {
      name: fields.get('name'), ...(messages ? { messages } : { templateId: fields.get('templateId') }),
      audienceMode: !messages ? 'live' : manualAudience || messages.some(m=>!contacts?.includes(m.email)) ? 'manual' : 'snapshot',
      minDelaySeconds: Number(fields.get('delay')),
      senderIds: fields.getAll('senderId'), targetAllLeads: true,
    })) { form.reset(); setManualAudience(true); setMessages(custom?[]:null); }
  }

  return (
    <section className="space-y-4">
      <ConfirmDialog open={Boolean(qualification)} title="Qualify prospect?"
        description="The prospect will move to the administrator�s Lead page, and pending outreach will stop."
        confirmLabel="Qualify prospect" onCancel={() => setQualification(undefined)} onConfirm={async () => {
          if (!qualification) return;
          const { id, interested } = qualification;
          if (await change(interested ? `/unibox/replies/${id}` : `/unibox/replies/${id}/qualify`,
            interested ? 'PATCH' : 'POST', interested ? { category: 'interested' } : undefined)) { setOpenReply(undefined); setRevision(n => n + 1); }
          setQualification(undefined);
        }} />
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {mode === 'campaigns' ? (
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={async()=>{
            setBusy(true);setError('');
            try {await reload();} catch {setError('Refresh failed.');} finally {setBusy(false);}
          }}>Refresh campaigns</Button>
          <nav className="flex gap-2" aria-label="Campaign type">
            {['Bulk campaigns','Custom campaigns'].map((label,i)=><Button key={label} variant={custom===!!i?'default':'outline'} onClick={()=>{
              if(custom===!!i || (messages?.length && !confirm('Discard unsaved messages?')))return;
              setFollowTab(false);setDetail('');setManualAudience(true);setMessages(i?[]:null);
            }}>{label}</Button>)}
          </nav>
          <OpenedList />
          <form ref={formRef} className="grid gap-2 rounded-md border p-4" onSubmit={createCampaign}>
            <Label htmlFor="campaign-name">Campaign name</Label>
            <Input id="campaign-name" name="name" required />
            {messages && <>
              <Label htmlFor="outreach-recipient-source">Recipient source</Label>
              <select id="outreach-recipient-source" aria-label="Recipient source" className="rounded-md border bg-background p-2"
                value={manualAudience?'manual':'audience'} onChange={event=>{
                  if(messages.some(m=>m.subject || m.body || m.follow) && !confirm('Switching audiences clears the current messages. Continue?'))return;
                  setMessages([]); setContacts(null); setManualAudience(event.target.value==='manual');
                }}>
                <option value="audience">My active contacts</option>
                <option value="manual">Add recipients manually</option>
              </select>
              {manualAudience || contacts ? <CustomMessages value={messages} change={setMessages} contacts={manualAudience?undefined:contacts ?? undefined}
                importAction={manualAudience && <MessageImport existing={messages} senders={resources.senders} apply={batch=>{
                  const form=formRef.current;
                  if(!form)return;
                  setMessages(batch.messages);
                  if(batch.name)form.querySelector<HTMLInputElement>('#campaign-name')!.value=batch.name;
                  if(batch.minDelaySeconds)form.querySelector<HTMLInputElement>('#campaign-delay')!.value=String(batch.minDelaySeconds);
                  if(batch.senderIds)form.querySelectorAll<HTMLInputElement>('input[name=senderId]').forEach(input=>{input.checked=batch.senderIds!.includes(input.value);});
                }}/>}
              /> : <p role="status">Loading contacts…</p>}
            </>}
            {messages === null && <><Label htmlFor="campaign-template">Template</Label>
            <select id="campaign-template" name="templateId" className="rounded-md border bg-background p-2" required>
              {resources.templates.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select></>}
            <Label>Sending mailboxes</Label>
            {resources.senders.map(item => <label key={item.id} className="flex gap-2 text-sm">
              <input type="checkbox" name="senderId" value={item.id} /> {item.label}
            </label>)}
            {!custom && <p className="text-sm">New eligible assignments join automatically until you mark the campaign complete. Daily limits still apply.</p>}
            <Label htmlFor="campaign-delay">Minimum seconds between campaign emails</Label>
            <Input type="number" id="campaign-delay" name="delay" min={5} max={3600} required defaultValue={5} />
            {!custom && <p className="text-sm text-muted-foreground">Only active contacts on your own master list can receive this campaign.</p>}
            <Button type="submit" disabled={busy || !resources.senders.length || (messages ? !messages.length || !messages.every(ready) : !resources.templates.length)}>{custom?'Save draft':'Create campaign'}</Button>
          </form>
          {custom && <SequenceTabs active={followTab} onChange={setFollowTab}/>}
          {campaigns.filter(item=>!!item.followParent===followTab && !item.templateId===custom).map(item => (
            <Card key={item.id}><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div><h2 className="font-medium">{item.name}</h2>{!item.templateId&&<SequencePanel id={item.id}/>}
                {item.enabledSenderCount===0 && !['completed','cancelled'].includes(item.status) && <p role="status">No enabled sender. Ask an administrator to enable an assigned mailbox.</p>}
                <p className="text-sm text-muted-foreground">{item.status} · {item.sentCount}/{item.totalRecipients} sent
                  {item.nextSendAt && <> · Next {new Date(item.nextSendAt).toLocaleString()}</>}</p></div>
              <div className="flex flex-wrap gap-2">
                {!item.templateId && <Button variant="outline" onClick={()=>setDetail(detail===item.id?'':item.id)}>{detail===item.id?'Close messages':'View messages'}</Button>}
                {item.audienceMode==='live' && ['running','paused','waiting_for_quota','needs_attention'].includes(item.status) &&
                  <Button disabled={busy} variant="outline" onClick={()=>{if(confirm('Permanently stop enrollment and pending sends? Submissions in progress may finish.'))void change('/campaigns/'+item.id+'/complete','POST')}}>Mark complete</Button>}
                {(item.status === 'draft' || item.status === 'scheduled') && <Button disabled={busy} onClick={() => void change(`/campaigns/${item.id}/launch`, 'POST')}>Launch</Button>}
                {item.status === 'paused' && <Button disabled={busy} onClick={() => void change(`/campaigns/${item.id}/resume`, 'POST')}>Resume</Button>}
                {['running','waiting_for_quota','needs_attention'].includes(item.status) && <Button disabled={busy} onClick={() => void change(`/campaigns/${item.id}/pause`, 'POST')}>Pause</Button>}
                {['running','paused','scheduled','waiting_for_quota','needs_attention'].includes(item.status) &&
                  <Button variant="outline" disabled={busy} onClick={() => void change(`/campaigns/${item.id}/cancel`, 'POST')}>Cancel</Button>}
              </div>
              {detail===item.id && <div className="w-full"><SavedMessages id={item.id}/></div>}
            </CardContent></Card>
          ))}
        </>
      ) : (
        <>
          <LeadCounts personal revision={revision} />
          {!replies.length && <p>No replies to your campaigns.</p>}
          {replies.map(reply => (
            <button key={reply.id} type="button" className="block w-full rounded-md border p-3 text-left"
              onClick={() => { setOpenReply(reply); setDraft(''); void change(`/unibox/replies/${reply.id}`, 'PATCH', { isRead: true }); }}>
              <span className={reply.isRead ? 'font-medium' : 'font-bold'}>{reply.subject || '(No subject)'}</span>
              <span className="ml-2 text-sm text-muted-foreground">{reply.fromEmail}</span>
            </button>
          ))}
          {openReply && replies.some(reply => reply.id === openReply.id) && (
            <Card><CardContent className="space-y-3 p-4">
              <h2 className="font-medium">{openReply.subject}</h2>
              <p className="whitespace-pre-wrap">{openReply.bodyText}</p>
              <div className="flex gap-2">
                <Button disabled={busy} onClick={() => setQualification({ id: openReply.id, interested: false })}>Mark as lead</Button>
                {['interested', 'not_interested', 'out_of_office', 'unsubscribe'].map(category => (
                  <Button key={category} variant="outline" disabled={busy} onClick={() => category === 'interested' ? setQualification({ id: openReply.id, interested: true }) : void change(`/unibox/replies/${openReply.id}`, 'PATCH', { category })}>
                    {category.replaceAll('_', ' ')}
                  </Button>
                ))}
              </div>
              <Textarea aria-label="Reply message" value={draft} onChange={event => setDraft(event.target.value)} />
              <Button disabled={busy || !draft.trim()} onClick={async () => {
                const escaped = draft.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
                if (await change(`/unibox/replies/${openReply.id}/respond`, 'POST', { bodyHtml: escaped })) setDraft('');
              }}>Send reply</Button>
            </CardContent></Card>
          )}
        </>
      )}
    </section>
  );
}
