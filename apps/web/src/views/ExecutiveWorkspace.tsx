import { Brand } from '../components/Brand';
import { contactName } from '../lib/store';
import { useEffect, useState } from 'react';
import {
  Button, Card, CardContent, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../components/ui';
import { ExecutiveOutreach } from './ExecutiveOutreach';
import { apiFetch } from '../lib/api';

interface Prospect {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  lists: string[];
}
interface List {
  id: string;
  name: string;
}
interface Page {
  items: Prospect[];
  nextCursor: string | null;
}

export function ExecutiveWorkspace() {
  const [section, setSection] = useState<'prospects' | 'campaigns' | 'replies'>('prospects');
  const [lists, setLists] = useState<List[]>([]);
  const [listId, setListId] = useState('all');
  const [search, setSearch] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState<Page>();
  const [revision, setRevision] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [preview, setPreview] = useState<{ importId: string; checksum: string; eligible: number; skipped: number }>();
  const [importJob, setImportJob] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<List[]>('/lists', { signal: controller.signal }).then(setLists, () => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (section !== 'prospects') return;
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (search.trim()) query.set('search', search.trim());
    if (listId !== 'all') query.set('listId', listId);
    if (cursor) query.set('cursor', cursor);
    setPage(undefined);
    setError('');
    void apiFetch<Page>(`/leads?${query}`, { signal: controller.signal }).then(
      setPage,
      () => { if (!controller.signal.aborted) setError('Could not load prospects.'); },
    );
    return () => controller.abort();
  }, [search, listId, cursor, revision, section]);

  useEffect(() => {
    if (!importJob) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const state = await apiFetch<{ status: string; progress?: { processed?: number }; result?: { imported: number; skipped: number; verificationPending?: number } }>(
          `/leads/import/csv/${importJob}`, { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (state.status === 'completed' && state.result) {
          const pending = state.result.verificationPending;
          setImportMessage(`Imported ${state.result.imported} � skipped ${state.result.skipped}${pending ? ` � ${pending} could not be verified by DNS` : ''}`);
          setImportBusy(false);
          setRevision(previous => previous + 1);
        } else if (state.status === 'failed') {
          setImportMessage('Import failed. Ask an administrator for the row report.');
          setImportBusy(false);
        } else {
          setImportMessage(`Verifying and importing contacts� ${state.progress?.processed ?? 0} rows checked.`);
          timer = setTimeout(() => void poll(), 1000);
        }
      } catch {
        if (!controller.signal.aborted) {
          setImportMessage('Could not check import progress.');
          setImportBusy(false);
        }
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [importJob]);

  async function previewFile(file?: File) {
    setPreview(undefined);
    setImportJob(null);
    setImportMessage('');
    if (!file) return;
    setImportBusy(true);
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('CSV exceeds 25 MiB.');
      setPreview(await apiFetch<NonNullable<typeof preview>>('/leads/import/csv/upload', {
        method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: file,
      }));
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : 'Could not preview this CSV.');
    } finally {
      setImportBusy(false);
    }
  }

  async function confirmImport() {
    if (!preview) return;
    setImportBusy(true);
    try {
      const { importId, checksum } = preview;
      const job = await apiFetch<{ jobId: string }>('/leads/import/csv', {
        method: 'POST',
        body: JSON.stringify({ importId, checksum, listIds: listId === 'all' ? [] : [listId] }),
      });
      setImportJob(job.jobId);
      setImportMessage('Verifying and importing contacts�');
    } catch {
      setImportMessage('Could not start the import.');
      setImportBusy(false);
    }
  }

  async function signOut() {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
      window.location.assign('/');
    } catch {
      setError('Could not sign out.');
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-6xl space-y-5 px-5 py-8">
      <header className="flex items-center justify-between gap-3">
        <Brand />
        <Button variant="ghost" onClick={() => void signOut()}>Sign out</Button>
      </header>
      <nav aria-label="Workspace" className="flex flex-wrap gap-2">
        <Button variant={section === 'prospects' ? 'default' : 'outline'} onClick={() => setSection('prospects')}>Prospects</Button>
        <Button variant={section === 'campaigns' ? 'default' : 'outline'} onClick={() => setSection('campaigns')}>Campaigns</Button>
        <Button variant={section === 'replies' ? 'default' : 'outline'} onClick={() => setSection('replies')}>Replies</Button>
      </nav>
      {section === 'prospects' ? <>
      <div className="flex flex-wrap items-center gap-3">
        <Input className="max-w-sm" value={search} maxLength={200}
          aria-label="Search prospects" placeholder="Search prospects"
          onChange={event => { setSearch(event.target.value); setCursor(null); }} />
        <Select value={listId} onValueChange={value => { setListId(value); setCursor(null); }}>
          <SelectTrigger className="w-48" aria-label="Assigned list"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All assigned prospects</SelectItem>
            {lists.map(list => <SelectItem key={list.id} value={list.id}>{list.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <Button variant="outline" onClick={() => setImportOpen(true)}>Import CSV</Button>
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import CSV</DialogTitle>
            <DialogDescription>{listId === 'all' ? 'Import prospects assigned to you.' : `Import into ${lists.find(list => list.id === listId)?.name ?? 'the selected list'}.`}</DialogDescription>
          </DialogHeader>
          <Input type="file" accept=".csv,text/csv" aria-label="CSV file" disabled={importBusy}
            onChange={event => void previewFile(event.target.files?.[0])} />
          {preview && !importJob && <p>{preview.eligible} eligible before workspace checks � {preview.skipped} skipped</p>}
          {importMessage && <p role="status">{importMessage}</p>}
          <p className="text-sm text-muted-foreground">The CSV must include an email column.</p>
          {!importJob && (
            <Button disabled={importBusy || !preview?.eligible} onClick={() => void confirmImport()}>Confirm import</Button>
          )}
        </DialogContent>
      </Dialog>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {page ? (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Contact</TableHead><TableHead>Email</TableHead>
                <TableHead>Company</TableHead><TableHead>Lists</TableHead></TableRow></TableHeader>
              <TableBody>
                {page.items.map(lead => (
                  <TableRow key={lead.id}>
                    <TableCell>{contactName(lead) || '—'}</TableCell>
                    <TableCell>{lead.email}</TableCell>
                    <TableCell>{lead.company || '—'}</TableCell>
                    <TableCell>{lead.lists.join(', ') || '—'}</TableCell>
                  </TableRow>
                ))}
                {!page.items.length && <TableRow><TableCell colSpan={4}>No assigned prospects found.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : !error && <p role="status">Loading prospects…</p>}
      <div className="flex gap-2">
        {cursor && <Button variant="outline" onClick={() => setCursor(null)}>First page</Button>}
        {page?.nextCursor && <Button variant="outline" onClick={() => setCursor(page.nextCursor)}>Next page</Button>}
      </div>
      </> : <ExecutiveOutreach key={section} mode={section} />}
    </main>
  );
}
