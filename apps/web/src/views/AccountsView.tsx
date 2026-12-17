import { ConfirmDialog } from '../components/ConfirmDialog';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label,
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../components/ui';
import { apiFetch } from '../lib/api';

type Member = { id: string; name: string; email: string; role: string; disabledAt: string | null };
type CreatedMember = { email: string; initialPassword: string };

export function AccountsView() {
  const [members, setMembers] = useState<Member[]>();
  const [created, setCreated] = useState<CreatedMember>();
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [updating, setUpdating] = useState<string>();
  const [disableTarget, setDisableTarget] = useState<Member>();
  const [passwordTarget, setPasswordTarget] = useState<Member>();

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<Member[]>('/auth/members', { signal: controller.signal }).then(
      setMembers,
      () => { if (!controller.signal.aborted) setError('Could not load workspace accounts.'); },
    );
    return () => controller.abort();
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setCreating(true);
    setError('');
    setCreated(undefined);
    try {
      const account = await apiFetch<Omit<Member, 'disabledAt'> & CreatedMember>('/auth/members', {
        method: 'POST',
        body: JSON.stringify({
          name: fields.get('name'),
          email: fields.get('email'),
          role: 'executive',
          password: fields.get('password') || undefined,
        }),
      });
      const { id, name, email, role, initialPassword } = account;
      setMembers(rows => [...(rows ?? []), { id, name, email, role, disabledAt: null }]);
      setCreated({ email, initialPassword });
      form.reset();
    } catch (failure) {
      setError(failure instanceof Error && failure.message.startsWith('API 409')
        ? 'This email address is already registered.'
        : 'Could not create the account.');
    } finally {
      setCreating(false);
    }
  }

  async function toggle(member: Member) {
    const disabled = !member.disabledAt;
    setUpdating(member.id);
    setError('');
    try {
      const result = await apiFetch<{ disabled: boolean }>(`/auth/members/${member.id}`, {
        method: 'PATCH', body: JSON.stringify({ disabled }),
      });
      setMembers(rows => rows?.map(row => row.id === member.id
        ? { ...row, disabledAt: result.disabled ? new Date().toISOString() : null }
        : row));
    } catch {
      setError('Could not update the account.');
    } finally {
      setUpdating(undefined);
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!passwordTarget || updating) return;
    const { id } = passwordTarget;
    const fields = new FormData(event.currentTarget);
    setUpdating(id);
    setError('');
    setCreated(undefined);
    try {
      setCreated(await apiFetch<CreatedMember>(`/auth/members/${id}/reset-password`, {
        method: 'POST', body: JSON.stringify({ password: fields.get('password') || undefined }),
      }));
      setPasswordTarget(undefined);
    } catch {
      setError('Could not change the account password.');
      setPasswordTarget(undefined);
    } finally {
      setUpdating(undefined);
    }
  }

  const managed = members?.filter(member => member.role === 'executive');
  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Accounts</h1>
      <ConfirmDialog open={Boolean(disableTarget)} title="Disable account?"
        description={`${disableTarget?.email ?? 'This member'} will be signed out and lose access.`}
        confirmLabel="Disable account" onCancel={() => setDisableTarget(undefined)} onConfirm={async () => {
          if (disableTarget) await toggle(disableTarget);
          setDisableTarget(undefined);
        }} />
      <Dialog open={Boolean(passwordTarget)} onOpenChange={open => { if (!open && !updating) setPasswordTarget(undefined); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>Active sessions for {passwordTarget?.email} will end.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={resetPassword}>
            <Label htmlFor="replacement-password">New password</Label>
            <Input id="replacement-password" name="password" type="password" autoComplete="new-password"
              minLength={14} maxLength={128} placeholder="Leave blank to generate a password" />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={Boolean(updating)} onClick={() => setPasswordTarget(undefined)}>Cancel</Button>
              <Button type="submit" disabled={Boolean(updating)}>Change password</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Card>
        <CardHeader><CardTitle>Create executive account</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={create}>
            <div className="space-y-1.5">
              <Label htmlFor="account-name">Name</Label>
              <Input id="account-name" name="name" minLength={2} maxLength={120} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-email">Email</Label>
              <Input id="account-email" name="email" type="email" maxLength={254} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="account-password">Initial password</Label>
              <Input id="account-password" name="password" type="password" autoComplete="new-password"
                minLength={14} maxLength={128} placeholder="Leave blank to generate a password" />
            </div>
            <Button className="justify-self-start" type="submit" disabled={creating || !members}>
              {creating ? 'Creating...' : 'Create account'}
            </Button>
          </form>
          {created && (
            <div role="status" className="mt-4 space-y-2 rounded-md border p-3 text-sm">
              <p>Password issued for {created.email}. Share it through a secure channel.</p>
              <code className="block break-all">{created.initialPassword}</code>
              <Button size="sm" variant="outline" onClick={() => setCreated(undefined)}>Hide password</Button>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Workspace accounts</CardTitle></CardHeader>
        <CardContent>
          {!managed ? <p role="status">Loading accounts...</p> : managed.length === 0 ? (
            <p className="text-sm text-muted-foreground">No executive accounts yet.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead>
                <TableHead>Status</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {managed.map(member => (
                  <TableRow key={member.id}>
                    <TableCell>{member.name}</TableCell>
                    <TableCell>{member.email}</TableCell>
                    <TableCell><Badge variant="outline">{member.role}</Badge></TableCell>
                    <TableCell>{member.disabledAt ? 'Disabled' : 'Active'}</TableCell>
                    <TableCell className="space-x-2">
                      <Button size="sm" variant="outline" disabled={Boolean(updating)} onClick={() => setPasswordTarget(member)}>Change password</Button>
                      <Button size="sm" variant="outline" disabled={Boolean(updating)} onClick={() => member.disabledAt ? void toggle(member) : setDisableTarget(member)}>
                        {member.disabledAt ? 'Enable' : 'Disable'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
