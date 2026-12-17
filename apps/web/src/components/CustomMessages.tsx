import { useState } from 'react';
import { RecipientEditor, type Message } from './RecipientEditor';
import { Button, Input } from './ui';
export { ready, SavedMessages, type Message } from './RecipientEditor';

export function CustomMessages({ value, change, contacts, onExtend }: {
  onExtend: () => void;
  value: Message[];
  change: (rows: Message[]) => void;
  contacts?: string[];
}) {
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');

  function addRecipient() {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setError('Enter a valid email address.');
      return;
    }
    if (value.some(row => row.email.toLowerCase() === normalized)) {
      setError('This recipient is already in the campaign.');
      return;
    }
    if (value.length >= 10000) {
      setError('Custom campaigns support up to 10,000 recipients.');
      return;
    }
    if (contacts && !contacts.includes(normalized)) onExtend();
    change([...value, { email: normalized, subject: '', body: '' }]);
    setEmail('');
    setError('');
    setAdding(false);
  }

  return <section className="min-w-0 space-y-3 text-sm" aria-labelledby="individual-messages-title">
    <div className="flex flex-wrap items-center gap-3">
      <h2 id="individual-messages-title" className="mr-auto font-semibold">Recipients and individual messages</h2>
      <span className="text-xs text-muted-foreground">{value.length.toLocaleString()} recipients · up to 10,000</span>
      <Button variant="outline" size="sm" type="button" onClick={() => { setAdding(open => !open); setError(''); }}>
        {adding ? 'Cancel' : 'Add recipient'}
      </Button>
    </div>

    {adding && <div role="group" aria-label="Add campaign recipient" className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-end">
      <label className="min-w-0 flex-1 space-y-1" htmlFor="custom-recipient-email">
        <span className="text-xs font-medium">Recipient email</span>
        <Input id="custom-recipient-email" name="email" type="email" autoComplete="email" required
          placeholder="person@example.com" value={email} onChange={event => setEmail(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addRecipient(); } }} />
      </label>
      <Button type="button" size="sm" onClick={addRecipient}>Add to campaign</Button>
    </div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}

    {contacts ? <p className="text-muted-foreground">
      Loaded {contacts.length.toLocaleString()} active contacts. Adding someone outside this audience keeps your drafts and switches to manual recipients.
    </p> : <p className="text-muted-foreground">
      Add recipients one at a time. New addresses are added to your workspace contacts when the campaign draft is saved.
    </p>}
    <p className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-muted-foreground">
      Open and click tracking are enabled by default. Every sent message gets a tracked unsubscribe link and one-click unsubscribe headers automatically.
    </p>
    {value.length
      ? <RecipientEditor rows={value} change={change} />
      : <div className="rounded-xl border border-dashed p-8 text-center">
          <h3 className="font-medium">Add the first recipient</h3>
          <p className="mt-1 text-sm text-muted-foreground">Choose a contact audience above or add an email address manually.</p>
          {!adding && <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => setAdding(true)}>Add recipient</Button>}
        </div>}
  </section>;
}
