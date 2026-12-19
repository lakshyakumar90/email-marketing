import { isBuiltInContactColumn, normalizeContactColumns } from '../../../../packages/shared/src/csv';
import React, { useEffect, useState } from 'react';
import {
  Columns3,
  Download,
  FolderPlus,
  Globe,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui';
import { apiFetch, scopedPath, viewUser } from '../lib/api';
import { contactName, mapLead, useWorkspace, useListCounts, type ApiLead, type LeadRecord } from '../lib/store';

const builtInColumns = ['Contact', 'Email', 'Company', 'Website', 'Phone', 'List Assignment', 'Last Template', 'Status', 'Edit'];

export function LeadsListsView() {
  const {
    customLeadColumns,
    setCustomLeadColumns,
    lists: workspaceLists,
    setLists: setWorkspaceLists,
    templates,
  } = useWorkspace();

  const [pool, setPool] = useState<'bulk' | 'custom'>('bulk');
  const [poolLists, setPoolLists] = useState(workspaceLists);
  const lists = pool === 'bulk' ? workspaceLists : poolLists;
  const setLists = pool === 'bulk' ? setWorkspaceLists : setPoolLists;

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const [listFilter, setListFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [owners, setOwners] = useState<Array<{ id: string; name: string; email: string; role: string }>>([]);
  const [templateFilter, setTemplateFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Add / Edit Contact Dialog
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [leadFormError, setLeadFormError] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [website, setWebsite] = useState('');
  const [phone, setPhone] = useState('');
  const [targetListMode, setTargetListMode] = useState<string>('unassigned');
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  // Custom Columns Manager Dialog
  const [columnsModalOpen, setColumnsModalOpen] = useState(false);
  const [newColumnName, setNewColumnName] = useState('');
  const [columnError, setColumnError] = useState('');

  // Add List Dialog
  const [listModalOpen, setListModalOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListDesc, setNewListDesc] = useState('');

  // Bulk Assign
  const [assignListTarget, setAssignListTarget] = useState<string>('');

  const [ownershipOpen, setOwnershipOpen] = useState(false);
  const [ownershipMembers, setOwnershipMembers] = useState<Array<{ id: string; name: string; email: string; disabledAt: string | null }>>([]);
  const [newOwner, setNewOwner] = useState('admin-only');
  const [ownershipList, setOwnershipList] = useState('none');
  const [ownershipStatus, setOwnershipStatus] = useState('');
  const [ownershipBusy, setOwnershipBusy] = useState(false);

  const [verifyingList, setVerifyingList] = useState(false);
  const [verifySummary, setVerifySummary] = useState('');

  async function handleVerifyMailingList() {
    if (verifyingList) return;
    setVerifyingList(true);
    setVerifySummary('Verifying mailing list...');
    let cursor: string | undefined;
    let totalChecked = 0;
    let totalValid = 0;
    let totalBounced = 0;
    const selectedListId =
      listFilter !== 'all' && listFilter !== 'unassigned'
        ? lists.find((l) => l.name === listFilter)?.id
        : undefined;
    const leadIds = selectedIds.size > 0 && selectedIds.size <= 50 ? [...selectedIds] : undefined;

    try {
      do {
        const res = await apiFetch<{
          checked: number;
          valid: number;
          bounced: number;
          nextCursor: string | null;
          hasMore: boolean;
        }>('/leads/verify', {
          method: 'POST',
          body: JSON.stringify({
            pool,
            ...(selectedListId ? { listId: selectedListId } : {}),
            ...(leadIds ? { leadIds } : {}),
            ...(cursor ? { cursor } : {}),
            limit: 25,
          }),
        });
        totalChecked += res.checked;
        totalValid += res.valid;
        totalBounced += res.bounced;
        setVerifySummary(
          `Checked ${totalChecked} contact(s). ${totalValid} passed, ${totalBounced} suppressed, ${totalChecked - totalValid - totalBounced} unconfirmed${res.hasMore ? '…' : '.'}`,
        );
        cursor = res.hasMore && res.nextCursor && !leadIds ? res.nextCursor : undefined;
      } while (cursor);
      setRevision((r) => r + 1);
    } catch {
      setVerifySummary('Could not complete mailing list verification. Please retry.');
    } finally {
      setVerifyingList(false);
    }
  }

  function openOwnership() {
    setOwnershipOpen(true);
    setOwnershipStatus('');
    void apiFetch<typeof ownershipMembers>('/auth/members').then(setOwnershipMembers,
      () => setOwnershipStatus('Could not load workspace members.'));
  }

  async function assignOwner() {
    setOwnershipBusy(true);
    setOwnershipStatus('');
    try {
      const result = await apiFetch<{ assigned: number }>('/leads/assign', {
        method: 'POST',
        body: JSON.stringify({
          leadIds: [...selectedIds],
          ownerId: newOwner === 'admin-only' ? null : newOwner,
          listId: ownershipList === 'none' ? undefined : ownershipList,
        }),
      });
      setOwnershipStatus(`Assigned ${result.assigned} prospect(s).`);
      setSelectedIds(new Set());
    } catch (error) {
      setOwnershipStatus(error instanceof Error ? error.message : 'Could not assign prospects.');
    } finally {
      setOwnershipBusy(false);
    }
  }

  const [exportOpen, setExportOpen] = useState(false);
  const [exportList, setExportList] = useState('all');
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvList, setCsvList] = useState('none');
  const [csvPreview, setCsvPreview] = useState<{ importId: string; checksum: string; total: number; eligible: number; skipped: number }>();
  const [csvJob, setCsvJob] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvError, setCsvError] = useState('');
  const [csvProgress, setCsvProgress] = useState(0);
  const [csvResult, setCsvResult] = useState<{ imported: number; skipped: number; verificationPending?: number }>();

  useEffect(() => {
    if (!csvJob || csvResult) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await apiFetch<{ status: string; progress?: { processed?: number }; result: typeof csvResult }>(
          `/leads/import/csv/${csvJob}`,
        );
        if (cancelled) return;
        setCsvProgress(result.progress?.processed ?? 0);
        if (result.status === 'completed' && result.result) {
          setCsvResult(result.result);
          void apiFetch<string[] | null>('/leads/columns').then(columns => {
            if (columns) setCustomLeadColumns(normalizeContactColumns(columns));
          }, () => {});
        }
        else if (result.status === 'failed') setCsvError('Import failed.');
        else timer = setTimeout(() => void poll(), 1000);
      } catch {
        if (!cancelled) setCsvError('Could not check import progress.');
      }
    }
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [csvJob, csvResult, setCustomLeadColumns]);

  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [contactsError, setContactsError] = useState('');
  const [revision, setRevision] = useState(0);
  const masterCounts = useListCounts(revision, csvResult, pool);
  useEffect(() => {
    const ctrl = new AbortController();
    void apiFetch<typeof poolLists>(`/lists?pool=${pool}`, { signal: ctrl.signal }).then(
      (rows) => {
        if (ctrl.signal.aborted) return;
        const mapped = rows.map((l) => ({ leadCount: l.leadCount, pool: l.pool, id: l.id, name: l.name, description: l.description ?? '' }));
        if (pool === 'bulk') setWorkspaceLists(mapped);
        else setPoolLists(mapped);
      },
      () => {},
    );
    return () => ctrl.abort();
  }, [pool, revision, csvResult, setWorkspaceLists]);
  useEffect(() => {
    void apiFetch<Array<{ id: string; name: string; email: string; role: string }>>('/leads/owners').then(setOwners, () => {});
  }, []);
  const listId = lists.find(list => list.name === listFilter)?.id;
  const filters = new URLSearchParams({ limit: '50', pool });
  if (debouncedSearch) filters.set('search', debouncedSearch);
  if (listId) filters.set('listId', listId);
  if (listFilter === 'unassigned') filters.set('unassigned', 'true');
  if (statusFilter !== 'all') filters.set('status', statusFilter);
  if (ownerFilter !== 'all') filters.set('ownerId', ownerFilter);
  if (templateFilter !== 'all') filters.set('template', templateFilter);
  const filterKey = filters.toString();
  const [pagination, setPagination] = useState<{ key: string; cursors: string[] }>({ key: '', cursors: [] });
  const cursors = pagination.key === filterKey ? pagination.cursors : [];
  const cursor = cursors.at(-1);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingContacts(true);
    setContactsError('');
    setSelectedIds(new Set());
    async function loadPage() {
      const query = new URLSearchParams(filterKey);
      if (cursor) query.set('cursor', cursor);
      try {
        const page = await apiFetch<{ items: ApiLead[]; nextCursor: string | null }>(`/leads?${query}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setLeads(page.items.map(mapLead));
        setNextCursor(page.nextCursor);
      } catch {
        if (!controller.signal.aborted) setContactsError('Could not load contacts.');
      } finally {
        if (!controller.signal.aborted) setLoadingContacts(false);
      }
    }
    void loadPage();
    return () => controller.abort();
  }, [filterKey, cursor, revision, csvResult]);

  const filteredLeads = loadingContacts || contactsError ? [] : leads;
  const hasActiveFilters =
    search.trim() !== '' ||
    listFilter !== 'all' ||
    statusFilter !== 'all' ||
    ownerFilter !== 'all' ||
    templateFilter !== 'all';

  const resetFilters = () => {
    setSearch('');
    setListFilter('all');
    setStatusFilter('all');
    setOwnerFilter('all');
    setTemplateFilter('all');
  };

  const openAddLead = () => {
    setEditingLeadId(null);
    setLeadFormError('');
    setEmail('');
    setName('');
    setCompany('');
    setWebsite('');
    setPhone('');
    setTargetListMode('unassigned');
    setCustomValues({});
    setLeadModalOpen(true);
  };

  const openEditLead = (lead: LeadRecord) => {
    setEditingLeadId(lead.id);
    setLeadFormError('');
    setEmail(lead.email);
    setName(contactName(lead));
    setCompany(lead.company);
    setWebsite(lead.website);
    setPhone(lead.phone);
    setTargetListMode(lead.lists[0] ?? 'unassigned');
    setCustomValues({ ...(lead.customFields ?? {}) });
    setLeadModalOpen(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@')) return;

    const cleanedCustom: Record<string, string> = { ...customValues };
    for (const col of customLeadColumns) {
      if (customValues[col]?.trim()) {
        cleanedCustom[col] = customValues[col].trim();
      } else delete cleanedCustom[col];
    }
    const previous = leads.find(lead => lead.id === editingLeadId);
    const [givenName = '', ...remainingNames] = name.trim().split(/\s+/);
    const firstName = previous && contactName(previous) === name.trim() ? previous.firstName : givenName;
    const lastName = previous && contactName(previous) === name.trim() ? previous.lastName : remainingNames.join(' ');
    if (cleanedCustom.full_name !== undefined) {
      if (name.trim()) cleanedCustom.full_name = name.trim();
      else delete cleanedCustom.full_name;
    }
    const listIds =
      targetListMode === 'unassigned'
        ? []
        : lists.filter((l) => l.name === targetListMode).map((l) => l.id);
    const payload = {
      ...(editingLeadId ? {} : { pool }),
      email: cleaned,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      company: company.trim(),
      website: website.trim(),
      phone: phone.trim(),
      customFields: cleanedCustom,
      listIds,
    };

    setLeadFormError('');
    try {
      await apiFetch(
        editingLeadId ? `/leads/${editingLeadId}` : '/leads',
        { method: editingLeadId ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
      );
      setRevision(value => value + 1);
      setLeadModalOpen(false);
    } catch (error) {
      setLeadFormError(error instanceof Error ? error.message : 'Could not save contact.');
    }
  };

  const handleAddColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const col = newColumnName.trim();
    if (!col) return;
    if (isBuiltInContactColumn(col) || normalizeContactColumns([...customLeadColumns, col]).length === customLeadColumns.length) {
      setColumnError('This column already exists.');
      return;
    }
    setColumnError('');
    try {
      const saved = await apiFetch<string[]>('/leads/columns', {
        method: 'POST', body: JSON.stringify({ columns: [...customLeadColumns, col] }),
      });
      setCustomLeadColumns(saved);
    } catch {
      setColumnError('Could not save column.');
      return;
    }
    setNewColumnName('');
  };

  const handleRemoveColumn = async (col: string) => {
    try { const next = customLeadColumns.filter(c => c !== col); await apiFetch("/leads/columns", {method: "POST", body: JSON.stringify({columns: next})}); setCustomLeadColumns(next); } catch { window.alert("Could not remove column"); }
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    try {
      const created = await apiFetch<{ id: string; name: string; description: string | null }>(
        '/lists',
        { method: 'POST', body: JSON.stringify({ name, description: newListDesc.trim(), pool }) },
      );
      setLists((prev) => [
        ...prev,
        { id: created.id, leadCount: 0, name: created.name, description: created.description ?? '' },
      ]);
      setNewListName('');
      setNewListDesc('');
      setListModalOpen(false);
    } catch {
      // Leave the form open if the API is unavailable.
    }
  };

  const handleDeleteList = async (id: string, name: string) => {
    if (!window.confirm(`Delete list "${name}"? Leads will not be deleted.`)) return;
    try {
      await apiFetch(`/lists/${id}`, { method: 'DELETE' });
      setLists((prev) => prev.filter((l) => l.id !== id));
      setLeads((prev) => prev.map((l) => ({ ...l, lists: l.lists.filter((n) => n !== name) })));
    } catch {
      // Leave the list in place if deletion fails.
    }
  };

  const toggleAllVisible = (checked: boolean) => {
    setSelectedIds(checked ? new Set(filteredLeads.map((l) => l.id)) : new Set());
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkAssign = async (target: string) => {
    if (!target || selectedIds.size === 0) return;
    try {
      for (const lead of leads.filter(l => selectedIds.has(l.id))) {
        const names = target === '__unassigned__' ? [] : [...new Set([...lead.lists, target])];
        await apiFetch(`/leads/${lead.id}`, {method: 'PATCH', body: JSON.stringify({listIds: lists.filter(l => names.includes(l.name)).map(l => l.id)})});
        setLeads(prev => prev.map(l => l.id === lead.id ? {...l, lists: names} : l));
      }
      setAssignListTarget(''); setSelectedIds(new Set()); setRevision(r=>r+1);
    } catch { window.alert('Could not save list assignment. Please retry.'); }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const ids = [...selectedIds];
    if (!window.confirm(`Delete ${ids.length} selected lead(s)? This cannot be undone.`)) return;
    try {
      await apiFetch('/leads/bulk', { method: 'DELETE', body: JSON.stringify({ ids }) });
      setLeads((prev) => prev.filter((l) => !ids.includes(l.id))); setRevision(r=>r+1);
      setSelectedIds(new Set());
    } catch {
      // Leave the leads in place if deletion fails.
    }
  };

  const handleCsvUpload = async (file?: File) => {
    setCsvPreview(undefined);
    setCsvError('');
    if (!file) return;
    setCsvBusy(true);
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('CSV exceeds 25 MiB');
      const preview = await apiFetch<{ importId: string; checksum: string; total: number; eligible: number; skipped: number }>(`/leads/import/csv/upload?pool=${pool}`, {
        method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: file,
      });
      setCsvPreview(preview);
    } catch (error) {
      setCsvError(error instanceof Error ? error.message : 'Could not read CSV.');
    } finally {
      setCsvBusy(false);
    }
  };

  const confirmCsvImport = async () => {
    if (!csvPreview) return;
    setCsvBusy(true);
    setCsvError('');
    try {
      const job = await apiFetch<{ jobId: string }>('/leads/import/csv', {
        method: 'POST',
        body: JSON.stringify({ importId: csvPreview.importId, checksum: csvPreview.checksum, listIds: csvList === 'none' ? [] : [csvList] }),
      });
      setCsvProgress(0);
      setCsvResult(undefined);
      setCsvJob(job.jobId);
    } catch (error) {
      setCsvError(error instanceof Error ? error.message : 'Could not start import.');
    } finally {
      setCsvBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Contacts &amp; Lists</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {lists.length} lists �{' '}
            {customLeadColumns.length} custom columns
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={pool === 'bulk' ? 'default' : 'ghost'}
              onClick={() => {
                setPool('bulk');
                setListFilter('all');
                setSelectedIds(new Set());
                setVerifySummary('');
              }}
            >
              Bulk Master List
            </Button>
            <Button
              type="button"
              size="sm"
              variant={pool === 'custom' ? 'default' : 'ghost'}
              onClick={() => {
                setPool('custom');
                setListFilter('all');
                setSelectedIds(new Set());
                setVerifySummary('');
              }}
            >
              Custom Master List
            </Button>
          </div>
          <Button variant="outline" size="sm" disabled={verifyingList} onClick={() => void handleVerifyMailingList()}>
            <ShieldCheck className="h-4 w-4" /> {verifyingList ? 'Verifying…' : 'Verify Mailing List'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setColumnsModalOpen(true)}>
            <Columns3 className="h-4 w-4" /> Custom Columns
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCsvOpen(true)}>
            <Upload className="h-4 w-4" /> Import CSV
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href="/api/v1/leads/import/template"><Download className="h-4 w-4" /> CSV template</a>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setExportOpen(true)}>
            <Download className="h-4 w-4" /> Export contacts
          </Button>
          <Button variant="outline" size="sm" onClick={openOwnership}>Assign owner</Button>
          <Button variant="outline" size="sm" onClick={() => setListModalOpen(true)}>
            <FolderPlus className="h-4 w-4" /> New List
          </Button>
          <Button size="sm" onClick={openAddLead}>
            <UserPlus className="h-4 w-4" /> Add Contact
          </Button>
        </div>
      </div>

      {verifySummary && (
        <div role="status" className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm text-foreground">
          {verifySummary}
        </div>
      )}

      <Dialog open={csvOpen} onOpenChange={setCsvOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import CSV</DialogTitle>
            <DialogDescription>Select a CSV file and destination list.</DialogDescription>
          </DialogHeader>
          <Input type="file" accept=".csv,text/csv" aria-label="CSV file"
            disabled={csvBusy || !!csvJob} onChange={event => void handleCsvUpload(event.target.files?.[0])} />
          <Select value={csvList} onValueChange={setCsvList} disabled={csvBusy || !!csvJob}>
            <SelectTrigger aria-label="Destination list"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Unassigned</SelectItem>
              {lists.map(list => <SelectItem key={list.id} value={list.id}>{list.name} ({list.leadCount ?? 0})</SelectItem>)}
            </SelectContent>
          </Select>
          {csvError && <p role="alert" className="text-sm text-destructive">{csvError}</p>}
          {csvPreview && !csvJob && (
            <p className="text-sm">{csvPreview.eligible} ready for verification � {csvPreview.skipped} skipped in preview. DNS and workspace checks run after confirmation.</p>
          )}
          {csvJob && !csvResult && !csvError && <p role="status">Verifying and importing contacts� {csvProgress} rows checked.</p>}
          {csvResult && <p role="status">{csvResult.imported} imported � {csvResult.skipped} skipped{csvResult.verificationPending ? ` � ${csvResult.verificationPending} could not be verified by DNS` : ''}</p>}
          <DialogFooter>
            {csvResult && <Button variant="outline" asChild>
              <a href={`/api/v1/leads/import/csv/${csvJob}/report`}>Download report</a>
            </Button>}
            {csvResult
              ? <Button onClick={() => window.location.reload()}>Refresh contacts</Button>
              : <Button disabled={csvBusy || !!csvJob || !csvPreview?.eligible} onClick={() => void confirmCsvImport()}>
                  Confirm import
                </Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Export contacts</DialogTitle>
            <DialogDescription>Select which leads to include in the CSV.</DialogDescription>
          </DialogHeader>
          <Select value={exportList} onValueChange={setExportList}>
            <SelectTrigger aria-label="Export scope"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Master list · all workspace contacts{masterCounts && ' ('+masterCounts.total.toLocaleString()+')'}</SelectItem>
              {lists.map(list => <SelectItem key={list.id} value={list.id}>{list.name} ({list.leadCount ?? 0})</SelectItem>)}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button asChild>
              <a href={'/api/v1' + scopedPath('/leads/export/csv?' + new URLSearchParams({
                pool,
                ...(exportList !== 'all' ? {listId: exportList} : {}),
                ...(ownerFilter !== 'all' ? {ownerId: ownerFilter} : {}),
              }))}>Download CSV</a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={ownershipOpen} onOpenChange={setOwnershipOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign owner</DialogTitle>
            <DialogDescription>Assign selected prospects, an entire list, or both.</DialogDescription>
          </DialogHeader>
          <Select value={ownershipList} onValueChange={setOwnershipList}>
            <SelectTrigger aria-label="List to assign"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Selected prospects only</SelectItem>
              {lists.map(list => <SelectItem key={list.id} value={list.id}>{list.name} ({list.leadCount ?? 0})</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={newOwner} onValueChange={setNewOwner}>
            <SelectTrigger aria-label="New owner"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="admin-only">Administrator only</SelectItem>
              {ownershipMembers.filter(member => !member.disabledAt).map(member => (
                <SelectItem key={member.id} value={member.id}>{member.name} � {member.email}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {ownershipStatus && <p role="status" className="text-sm">{ownershipStatus}</p>}
          <DialogFooter>
            <Button onClick={() => void assignOwner()} disabled={ownershipBusy || (!selectedIds.size && ownershipList === 'none')}>Assign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Filter Toolbar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                maxLength={200}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search contacts�"
                className="pl-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-48">
                <Select value={listFilter} onValueChange={setListFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Filter by List" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Lists</SelectItem>
                    <SelectItem value="unassigned">
                      Unassigned / Global
                    </SelectItem>
                    {lists.map((lst) => (
                      <SelectItem key={lst.id} value={lst.name}>
                        {lst.name} ({lst.leadCount ?? 0})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="w-40">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="unsubscribed">Unsubscribed</SelectItem>
                    <SelectItem value="bounced">Bounced</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {!viewUser && owners.length > 0 && (
                <div className="w-44">
                  <Select value={ownerFilter} onValueChange={setOwnerFilter}>
                    <SelectTrigger>
                      <SelectValue placeholder="Owner" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Owners</SelectItem>
                      <SelectItem value="admin">Admin-owned</SelectItem>
                      {owners.map((owner) => (
                        <SelectItem key={owner.id} value={owner.id}>
                          {owner.name} ({owner.role})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="w-48">
                <Select value={templateFilter} onValueChange={setTemplateFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Template" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Templates</SelectItem>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.name}>
                        {tpl.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {hasActiveFilters && (
                <Button variant="ghost" size="sm" onClick={resetFilters}>
                  <X className="h-3.5 w-3.5" /> Reset
                </Button>
              )}
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
              <span className="text-sm font-medium">
                {selectedIds.size} contact{selectedIds.size > 1 ? 's' : ''} selected
              </span>
              <div className="flex items-center gap-2">
                <div className="w-52">
                  <Select value={assignListTarget} onValueChange={handleBulkAssign}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Assign to list / Global..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__unassigned__">Set as Unassigned (Global)</SelectItem>
                      {lists.map((lst) => (
                        <SelectItem key={lst.id} value={lst.name}>
                          Add to {lst.name} ({lst.leadCount ?? 0})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button variant="destructive" size="sm" onClick={handleBulkDelete}>
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Horizontally Scrollable Leads Table with Dynamic Custom Columns */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={
                      filteredLeads.length > 0 && selectedIds.size === filteredLeads.length
                    }
                    onCheckedChange={(v) => toggleAllVisible(Boolean(v))}
                    aria-label="Select all visible contacts"
                  />
                </TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Website</TableHead><TableHead>Phone</TableHead>
                <TableHead>List Assignment</TableHead>
                <TableHead>Last Template</TableHead>
                {customLeadColumns.map((col) => (
                  <TableHead key={col}>{col}</TableHead>
                ))}
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Edit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredLeads.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={10 + customLeadColumns.length}
                    className="py-12 text-center text-muted-foreground"
                  >
                    {loadingContacts ? 'Loading contacts�' : contactsError || 'No contacts match your search and filters.'}
                  </TableCell>
                </TableRow>
              ) : (
                filteredLeads.map((lead) => (
                  <TableRow
                    key={lead.id}
                    data-state={selectedIds.has(lead.id) ? 'selected' : undefined}
                  >
                    <TableCell>
                      <Checkbox
                        checked={selectedIds.has(lead.id)}
                        onCheckedChange={() => toggleOne(lead.id)}
                        aria-label={`Select ${lead.email}`}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-foreground">
                        {contactName(lead) || '—'}
                      </div>
                    </TableCell>
                    <TableCell>{lead.email}</TableCell>
                    <TableCell>{lead.company || '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {lead.website || '—'}
                    </TableCell>
                    <TableCell>{lead.phone || "�"}</TableCell><TableCell>
                      {lead.lists.length === 0 ? (
                        <Badge variant="outline" className="gap-1 text-muted-foreground">
                          <Globe className="h-3 w-3" /> Unassigned (Global)
                        </Badge>
                      ) : (
                        <div className="flex items-center gap-1">
                          {lead.lists.map((lst) => (
                            <Badge key={lst} variant="secondary">
                              {lst}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {lead.lastTemplate ?? '—'}
                    </TableCell>
                    {customLeadColumns.map((col) => (
                      <TableCell key={col} className="text-muted-foreground">
                        {lead.customFields?.[col] || '—'}
                      </TableCell>
                    ))}
                    <TableCell>
                      <Badge
                        variant={
                          lead.status === 'active'
                            ? 'success'
                            : lead.status === 'unsubscribed'
                              ? 'warning'
                              : 'destructive'
                        }
                      >
                        {lead.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => openEditLead(lead)}
                        aria-label={`Edit ${lead.email}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <div className="flex items-center justify-end gap-3 pt-4">
            <span role="status" className="text-sm text-muted-foreground">
              {contactsError || (loadingContacts ? 'Loading contacts�' : `Page ${cursors.length + 1} � ${leads.length} contacts`)}
            </span>
            {contactsError && <Button variant="outline" size="sm" onClick={() => setRevision(value => value + 1)}>Retry</Button>}
            <Button variant="outline" size="sm" disabled={loadingContacts || !cursor}
              onClick={() => setPagination({ key: filterKey, cursors: cursors.slice(0, -1) })}>Previous</Button>
            <Button variant="outline" size="sm" disabled={loadingContacts || !!contactsError || !nextCursor}
              onClick={() => nextCursor && setPagination({ key: filterKey, cursors: [...cursors, nextCursor] })}>Next</Button>
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit Contact Dialog (including dynamic Custom Fields) */}
      <Dialog open={leadModalOpen} onOpenChange={setLeadModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingLeadId ? 'Edit Contact' : 'Add Contact'}</DialogTitle>
            <DialogDescription>
              Assign to a list or leave unassigned in the global pool. Custom columns appear below automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveLead} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="lead-email">Email Address *</Label>
              <Input
                id="lead-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="founder@company.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contact-name">Contact name</Label>
              <Input id="contact-name" value={name} onChange={event => setName(event.target.value)} placeholder="Alex Rivera" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="lead-company">Company</Label>
                <Input
                  id="lead-company"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Acme Inc"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lead-website">Website</Label>
                <Input
                  id="lead-website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://acme.io"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>List Assignment</Label>
              <Select value={targetListMode} onValueChange={setTargetListMode}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">
                    Master list only
                  </SelectItem>
                  {lists.map((lst) => (
                    <SelectItem key={lst.id} value={lst.name}>
                      {lst.name} ({lst.leadCount ?? 0})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {customLeadColumns.length > 0 && (
              <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Custom Fields
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {customLeadColumns.map((col) => (
                    <div key={col} className="space-y-1.5">
                      <Label htmlFor={`cf-${col}`} className="text-xs">
                        {col}
                      </Label>
                      <Input
                        id={`cf-${col}`}
                        value={customValues[col] ?? ''}
                        onChange={(e) =>
                          setCustomValues((prev) => ({ ...prev, [col]: e.target.value }))
                        }
                        placeholder={`Enter ${col}...`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {leadFormError && <p role="alert" className="text-sm text-destructive">{leadFormError}</p>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLeadModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">{editingLeadId ? 'Save Changes' : 'Save Lead'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Manage Custom Columns Dialog */}
      <Dialog open={columnsModalOpen} onOpenChange={setColumnsModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manage Custom Columns</DialogTitle>
            <DialogDescription>
              Add any custom field column to the Contacts table (also usable as{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                {'{{custom.field}}'}
              </code>{' '}
              merge tags and exported in CSV).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Built-in columns</h3>
            <div className="flex flex-wrap gap-2">
              {builtInColumns.map(column => <Badge key={column} variant="outline">{column}</Badge>)}
            </div>
          </div>
          {columnError && <p role="alert" className="text-sm text-destructive">{columnError}</p>}
          <form onSubmit={handleAddColumn} className="flex items-center gap-2">
            <Input
              value={newColumnName}
              onChange={(e) => setNewColumnName(e.target.value)}
              placeholder="e.g. LinkedIn, Team Size, Niche..."
              className="flex-1"
            />
            <Button type="submit" size="sm">
              <Plus className="h-4 w-4" /> Add
            </Button>
          </form>

          <div className="space-y-2">
            {customLeadColumns.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                No custom columns yet.
              </p>
            ) : (
              customLeadColumns.map((col) => (
                <div
                  key={col}
                  className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm"
                >
                  <span className="font-medium">{col}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => handleRemoveColumn(col)}
                    aria-label={`Remove column ${col}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                  </Button>
                </div>
              ))
            )}
          </div>

          <DialogFooter>
            <Button onClick={() => setColumnsModalOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New List Dialog */}
      <Dialog open={listModalOpen} onOpenChange={setListModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manage Lead Lists</DialogTitle>
            <DialogDescription>
              Group leads into targeted lists for campaign segmentation. Delete a list from the list
              below.
            </DialogDescription>
          </DialogHeader>
          {lists.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Existing Lists
              </div>
              {lists.map((lst) => (
                <div key={lst.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate font-medium">{lst.name} ({lst.leadCount ?? 0})</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2"
                    aria-label={`Delete list ${lst.name}`}
                    onClick={() => void handleDeleteList(lst.id, lst.name)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          )}
          <form onSubmit={handleCreateList} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="list-name">List Name *</Label>
              <Input
                id="list-name"
                required
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="e.g. Series A CTOs"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="list-desc">Description</Label>
              <Input
                id="list-desc"
                value={newListDesc}
                onChange={(e) => setNewListDesc(e.target.value)}
                placeholder="Optional segment criteria"
              />
            </div>
            {leadFormError && <p role="alert" className="text-sm text-destructive">{leadFormError}</p>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setListModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create List</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
