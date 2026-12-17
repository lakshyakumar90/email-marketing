import { LeadCounts } from './LeadCounts';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, CardContent } from '../components/ui';
import { apiFetch, scopedPath } from '../lib/api';

interface QualifiedLead {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  campaignName: string | null;
  qualifiedAt: string;
  markedBy?: string;
  subject: string | null;
  message: string | null;
  handoffStatus?: string;
  routedToEmail?: string | null;
  unsentCancelledCount?: number;
  priorSentCount?: number;
}

export function QualifiedLeadsView() {
  const [revision, setRevision] = useState(0);
  const [rows, setRows] = useState<QualifiedLead[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reverseId, setReverseId] = useState<string>();
  const [history, setHistory] = useState<Record<string, Array<{ action: string; occurred_at: string }>>>({});
  async function loadHistory(id: string) {
    try {
      const events = await apiFetch<Array<{ action: string; occurred_at: string }>>(`/unibox/qualified-leads/${id}/history`);
      setHistory(previous => ({ ...previous, [id]: events }));
    } catch {
      setError('Could not load qualification history.');
    }
  }

  async function reverse(id: string) {
    setError('');
    try {
      await apiFetch(`/unibox/qualified-leads/${id}/reverse`, {
        method: 'POST', body: JSON.stringify({ destination: 'admin-only' }),
      });
      setRevision(n => n + 1);
      setRows(previous => previous.filter(lead => lead.id !== id));
    } catch {
      setError('Could not reverse qualification.');
    } finally {
      setReverseId(undefined);
    }
  }



  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    void apiFetch<QualifiedLead[]>(`/unibox/qualified-leads${query}`, { signal: controller.signal })
      .then(page => {
        if (controller.signal.aborted) return;
        setRows(existing => cursor ? [...existing, ...page] : page);
        setHasMore(page.length === 100);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load qualified leads.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cursor]);

  return (
    <section className="space-y-4">
      <ConfirmDialog open={Boolean(reverseId)} title="Reverse qualification?"
        description="The prospect will return to the administrator-only workspace. Previously skipped outreach will stay skipped."
        confirmLabel="Reverse qualification" onCancel={() => setReverseId(undefined)}
        onConfirm={async () => { if (reverseId) await reverse(reverseId); }} />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Qualified leads</h1>
          <p className="text-sm text-muted-foreground">Filter by the person who marked the lead. The CSV includes every matching lead.</p>
        </div>
        <Button variant="outline" asChild><a href={'/api/v1' + scopedPath('/unibox/qualified-leads/export.csv')}>Export CSV</a></Button>
      </header>

      <LeadCounts revision={revision} />
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!loading && !error && !rows.length && <p className="text-muted-foreground">No qualified leads yet.</p>}
      {rows.map(lead => (
        <Card key={lead.id}>
          <CardContent className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{[lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.email}</h2>
              <div className="flex flex-wrap gap-1.5">
                {typeof lead.unsentCancelledCount === 'number' && lead.unsentCancelledCount > 0 && (
                  <Badge variant="outline">{lead.unsentCancelledCount} unsent stopped</Badge>
                )}
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {[lead.email, lead.company, lead.campaignName, lead.markedBy && 'Marked by ' + lead.markedBy, new Date(lead.qualifiedAt).toLocaleDateString()].filter(Boolean).join(' · ')}
            </p>
            {lead.message && (
              <details>
                <summary className="cursor-pointer">{lead.subject || 'Source reply'}</summary>
                <p className="mt-2 whitespace-pre-wrap text-sm">{lead.message}</p>
              </details>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void loadHistory(lead.id)}>View history</Button>
              <Button size="sm" variant="outline" onClick={() => setReverseId(lead.id)}>Reverse qualification</Button>
            </div>
            {history[lead.id] && (
              <ul className="space-y-1 text-sm">
                {history[lead.id].map((event, index) => (
                  <li key={index}>{event.action} - {new Date(event.occurred_at).toLocaleString()}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ))}
      {loading && <p role="status">Loading qualified leads...</p>}
      {hasMore && <Button disabled={loading} onClick={() => setCursor(rows[rows.length - 1]?.id)}>Load more</Button>}
    </section>
  );
}
