import { useState, type FormEvent } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Label } from '../components/ui';
import { apiFetch } from '../lib/api';

type Kind = 'sender' | 'template';
type Resource = { id: string; label: string };
type Member = { id: string; name: string; email: string; role: string; disabledAt: string | null };

export function CampaignGrantsDialog() {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('sender');
  const [members, setMembers] = useState<Member[]>([]);
  const [resources, setResources] = useState<{ senders: Resource[]; templates: Resource[] }>({ senders: [], templates: [] });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function show() {
    setOpen(true);
    setBusy(true);
    setStatus('');
    try {
      const [people, choices] = await Promise.all([
        apiFetch<Member[]>('/auth/members'), apiFetch<typeof resources>('/campaigns/resources'),
      ]);
      setMembers(people.filter(member => member.role === 'executive' && !member.disabledAt));
      setResources(choices);
    } catch {
      setStatus('Could not load grant options.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setStatus('');
    const enabled = fields.get('action') === 'grant';
    try {
      await apiFetch('/campaigns/resources/grant', {
        method: 'POST', body: JSON.stringify({
          memberId: fields.get('memberId'), resourceId: fields.get('resourceId'), kind, enabled,
        }),
      });
      setStatus(enabled ? 'Access granted.' : 'Access revoked.');
    } catch {
      setStatus('Could not save this grant.');
    } finally {
      setBusy(false);
    }
  }

  const choices = kind === 'sender' ? resources.senders : resources.templates;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => void show()}>Manage grants</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Campaign access grants</DialogTitle>
            <DialogDescription>Grant or revoke a sending mailbox or template for an executive.</DialogDescription>
          </DialogHeader>
          <form className="grid gap-2" onSubmit={submit}>
            <Label htmlFor="grant-member">Executive</Label>
            <select className="rounded-md border bg-background p-2" id="grant-member" name="memberId" required>
              {members.map(member => <option key={member.id} value={member.id}>{member.name} · {member.email}</option>)}
            </select>
            <Label htmlFor="grant-kind">Resource type</Label>
            <select className="rounded-md border bg-background p-2" id="grant-kind" value={kind} onChange={event => setKind(event.target.value as Kind)}>
              <option value="sender">Sending mailbox</option><option value="template">Template</option>
            </select>
            <Label htmlFor="grant-resource">Resource</Label>
            <select className="rounded-md border bg-background p-2" id="grant-resource" name="resourceId" required>
              {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
            </select>
            <Label htmlFor="grant-action">Action</Label>
            <select className="rounded-md border bg-background p-2" id="grant-action" name="action">
              <option value="grant">Grant access</option><option value="revoke">Revoke access</option>
            </select>
            {status && <p role="status">{status}</p>}
            <Button disabled={busy || !members.length || !choices.length} type="submit">Save grant</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
