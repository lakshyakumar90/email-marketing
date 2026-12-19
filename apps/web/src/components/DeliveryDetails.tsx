import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { CampaignRecord } from '../lib/store';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Skeleton } from './ui';

const labels = { queued: 'Queued', failed: 'Failed', needs_review: 'Under review', skipped: 'Skipped' };
type Status = keyof typeof labels;
type Row = { id: string; email: string; senderEmail?: string; errorMessage?: string; waitReason?: string; nextAttemptAt?: string };
type Page = { items: Row[]; nextCursor: string | null };
const guidance: Record<Status, string> = {
  queued: 'Waiting for the campaign schedule, sender availability or verification.',
  failed: 'Submission failed. Resolve any sender limits or policy issues before retrying.',
  needs_review: 'The provider may have accepted the message. Check the sender’s Sent folder before taking action. These rows cannot be retried.',
  skipped: 'MailForge skipped these recipients before sending. Check the reason below. Retry all excludes skipped recipients.',
};

function reason(row: Row, status: Status) {
  if (status === 'queued') return (row.waitReason?.replaceAll('_', ' ') || 'Waiting for dispatch') +
    (row.nextAttemptAt ? ' · Next attempt ' + new Date(row.nextAttemptAt).toLocaleString() : '');
  const message = row.errorMessage;
  if (!message) return 'No reason was recorded.';
  if (message === 'SMTP rejected the submission (550)') return 'SMTP 550 · The original server explanation was not saved.';
  if (message === 'Verification failed: accept_all') return 'The server accepts random addresses, so this mailbox could not be verified.';
  if (message === 'Verification failed: smtp_unconfirmed') return 'Mailbox check inconclusive. No message was sent. This is not a bounce.';
  if (message === 'Verification failed: dns_pending') return 'The domain lookup did not finish.';
  return message.replace(/^Verification failed: (.+)$/, (_, code: string) => 'Verification failed · ' + code.replaceAll('_', ' '));
}

export function DeliveryDetails({ campaign, enabled, refresh }: {
  campaign: CampaignRecord; enabled: number; refresh: () => Promise<void>;
}) {
  const counts = { queued: campaign.pendingCount ?? 0, failed: campaign.failedCount ?? 0,
    needs_review: campaign.reviewCount ?? 0, skipped: campaign.skippedCount ?? 0 };
  const statuses = Object.keys(labels) as Status[];
  const [status, setStatus] = useState<Status | null>(null);
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const cursor = history.at(-1);
  const canQueue = (['running','paused','waiting_for_quota','needs_attention'].includes(campaign.status)
    || (campaign.status === 'completed' && campaign.audienceMode === 'snapshot'));
  const canRetry = counts.failed > 0 && canQueue;
  const recover = status === 'skipped' && canQueue && !!campaign.unconfirmedCount;

  function show(next: Status | null, ask = false) {
    if (busy) return;
    setStatus(next); setQuery(''); setHistory([]); setNotice(''); setConfirm(ask);
    setVersion(v => v + 1);
  }

  useEffect(() => {
    if (!status) return;
    setPage(undefined); setError('');
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ delivery: status, limit: '25', search: query.trim() });
      if (cursor) params.set('cursor', cursor);
      try {
        const data = await apiFetch<Page>(`/campaigns/${campaign.id}/recipients?${params}`, { signal: controller.signal });
        if (!controller.signal.aborted) setPage(data);
      } catch {
        if (!controller.signal.aborted) setError('Unable to load recipients. Refresh to try again.');
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [campaign.id, status, query, cursor, version]);

  async function retryAll() {
    if (busy || !(recover || (status === 'failed' && canRetry)) || !confirm) return;
    setBusy(true); setNotice('');
    try {
      const result = await apiFetch<{retried: number; excluded: number; paused: boolean}>(
        `/campaigns/${campaign.id}/retry-failed`, { method: 'POST', body: JSON.stringify(recover ? { recoverUnconfirmed: true } : { allFailed: true }) });
      setNotice(`${result.retried} queued. ${result.excluded} excluded by safety checks.` +
        (result.paused && result.retried ? ' Resume the campaign to send.' : ''));
      setHistory([]); setQuery('');
    } catch {
      setNotice('Could not confirm the retry. Check the refreshed queue before trying again.');
    } finally {
      setConfirm(false); setVersion(v => v + 1);
      await refresh(); setBusy(false);
    }
  }

  return <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="text-muted-foreground">{enabled} enabled senders</span>
      {statuses.map(key => <button key={key} type="button" onClick={() => show(key)}
        className="rounded-sm py-1 underline decoration-muted-foreground/40 underline-offset-4 hover:decoration-current">
        <strong className="tabular-nums">{counts[key]}</strong> {labels[key].toLowerCase()}
      </button>)}
      {canRetry && <Button size="sm" variant="outline" className="ml-auto" onClick={() => show('failed', true)}>
        <RotateCcw className="size-4"/> Retry all failed
      </Button>}
    </div>
    <Dialog open={!!status} onOpenChange={open => { if (!open) show(null); }}>
      {status && <DialogContent className="max-w-3xl gap-3 p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Delivery details</DialogTitle>
          <DialogDescription className="break-words pr-6">{campaign.name}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1 border-b pb-2">
          {statuses.map(key => <Button key={key} size="sm" variant={key === status ? 'secondary' : 'ghost'}
            disabled={busy} aria-pressed={status === key} onClick={() => show(key)}>
            {labels[key]} <span className="tabular-nums text-muted-foreground">{counts[key]}</span>
          </Button>)}
        </div>
        <p className="text-sm text-muted-foreground">{guidance[status]}</p>
        <div className="flex gap-2">
          <Input aria-label="Search recipients, senders or reasons" placeholder="Search recipient, sender or reason" value={query}
            disabled={busy} onChange={e => { setQuery(e.target.value); setHistory([]); setConfirm(false); }}/>
          <Button variant="outline" disabled={busy} onClick={() => { setVersion(v => v + 1); void refresh(); }}>Refresh</Button>
        </div>
        {notice && <p role="status" className="rounded-md bg-muted p-3 text-sm">{notice}</p>}
        {(recover || (status === 'failed' && canRetry)) && (confirm ?
          <div className="space-y-2 rounded-md border p-3 text-sm">
            {recover ? <p>Queue up to {campaign.unconfirmedCount} recipients skipped because the mailbox check was inconclusive? This covers all pages regardless of search. Sending can begin immediately after domain and safety checks. Individual mailboxes may still bounce. Other skips, bounces and suppressed contacts stay excluded.</p> :
              <p>Retry all eligible failures across all pages of this campaign? Search filters do not limit this action. Bounced, skipped, under-review, suppressed and previously submitted contacts stay excluded.</p>}
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={retryAll}>{busy ? 'Queuing…' : recover ? 'Confirm and queue' : 'Confirm retry all'}</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Cancel</Button>
            </div>
          </div> : <Button size="sm" variant="outline" className="justify-self-start" disabled={busy}
            onClick={() => setConfirm(true)}>{recover ? `Requeue unconfirmed (${campaign.unconfirmedCount})` : 'Retry all failed'}</Button>)}
        <div className="max-h-[40vh] min-h-24 divide-y overflow-y-auto rounded-md border text-sm">
          {error ? <p role="alert" className="p-4 text-destructive">{error}</p> :
            !page ? <div className="space-y-3 p-4">{[1,2,3].map(n => <Skeleton key={n} className="h-9"/>)}</div> :
            !page.items.length ? <p className="p-5 text-center text-muted-foreground">No matching recipients.</p> :
            page.items.map(row => <div key={row.id} className="grid gap-2 p-3 sm:grid-cols-2">
              <div className="break-all font-medium">{row.email}
                <div className="text-xs font-normal text-muted-foreground">From {row.senderEmail || 'unassigned sender'}</div>
              </div>
              <p className="break-words text-muted-foreground">{reason(row, status)}</p>
            </div>)}
        </div>
        <div className="flex items-center gap-2">
          <span className="mr-auto text-xs text-muted-foreground">Page {history.length + 1}</span>
          <Button size="sm" variant="outline" disabled={!history.length || busy} onClick={() => setHistory(h => h.slice(0,-1))}>Previous</Button>
          <Button size="sm" variant="outline" disabled={!page?.nextCursor || busy} onClick={() => page?.nextCursor && setHistory([...history,page.nextCursor])}>Next</Button>
        </div>
      </DialogContent>}
    </Dialog>
  </>;
}
