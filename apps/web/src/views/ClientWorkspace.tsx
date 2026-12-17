import { useEffect, useState } from 'react';
import { Button, Card, CardContent } from '../components/ui';
import { apiFetch } from '../lib/api';

interface ClientQualifiedLead {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  campaignName: string | null;
  qualifiedAt: string;
  subject: string | null;
  message: string | null;
}

export function ClientWorkspace() {
  const [rows, setRows] = useState<ClientQualifiedLead[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    void apiFetch<ClientQualifiedLead[]>(`/unibox/qualified-leads${query}`, { signal: controller.signal })
      .then(page => {
        if (controller.signal.aborted) return;
        setRows(existing => cursor ? [...existing, ...page] : page);
        setHasMore(page.length === 100);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load interested leads.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cursor]);

  async function signOut() {
    await apiFetch('/auth/logout', { method: 'POST' });
    window.location.reload();
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-6 py-4">
        <div>
          <h1 className="text-lg font-semibold">ChimpMail Client Inbox</h1>
          <p className="text-xs text-muted-foreground">Interested leads routed to your account</p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" asChild>
            <a href="/api/v1/unibox/qualified-leads/export.csv">Export CSV</a>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 p-6">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!loading && !error && !rows.length && (
          <p className="text-muted-foreground">No interested leads have been routed to your inbox yet.</p>
        )}
        {rows.map(lead => (
          <Card key={lead.id}>
            <CardContent className="space-y-2 p-4">
              <h2 className="font-semibold">{[lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.email}</h2>
              <p className="text-sm text-muted-foreground">
                {[lead.email, lead.company, lead.campaignName, new Date(lead.qualifiedAt).toLocaleDateString()].filter(Boolean).join(' · ')}
              </p>
              {lead.message && (
                <details>
                  <summary className="cursor-pointer text-sm font-medium">{lead.subject || 'Reply message'}</summary>
                  <p className="mt-2 whitespace-pre-wrap text-sm">{lead.message}</p>
                </details>
              )}
            </CardContent>
          </Card>
        ))}
        {loading && <p role="status">Loading interested leads…</p>}
        {hasMore && <Button disabled={loading} onClick={() => setCursor(rows[rows.length - 1]?.id)}>Load more</Button>}
      </main>
    </div>
  );
}
