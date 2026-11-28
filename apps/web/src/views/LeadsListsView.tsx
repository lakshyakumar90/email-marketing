import React, { useMemo, useRef, useState } from 'react';
import {
  Columns3,
  Download,
  FolderPlus,
  Globe,
  Pencil,
  Plus,
  Search,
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
import { apiFetch } from '../lib/api';
import { useWorkspace, type LeadRecord } from '../lib/store';

export function LeadsListsView() {
  const {
    leads,
    setLeads,
    customLeadColumns,
    setCustomLeadColumns,
    lists,
    setLists,
    templates,
  } = useWorkspace();

  const [search, setSearch] = useState('');
  const [listFilter, setListFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [templateFilter, setTemplateFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Add / Edit Lead Dialog
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [company, setCompany] = useState('');
  const [website, setWebsite] = useState('');
  const [phone, setPhone] = useState('');
  const [targetListMode, setTargetListMode] = useState<string>('unassigned');
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  // Custom Columns Manager Dialog
  const [columnsModalOpen, setColumnsModalOpen] = useState(false);
  const [newColumnName, setNewColumnName] = useState('');

  // Add List Dialog
  const [listModalOpen, setListModalOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListDesc, setNewListDesc] = useState('');

  // Bulk Assign
  const [assignListTarget, setAssignListTarget] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((lead) => {
      if (listFilter === 'unassigned' && lead.lists.length > 0) return false;
      if (listFilter !== 'all' && listFilter !== 'unassigned' && !lead.lists.includes(listFilter)) {
        return false;
      }
      if (statusFilter !== 'all' && lead.status !== statusFilter) return false;
      if (templateFilter !== 'all' && (lead.lastTemplate ?? '') !== templateFilter) return false;

      if (!q) return true;
      const haystack = [
        lead.email,
        lead.firstName,
        lead.lastName,
        lead.company,
        lead.website,
        lead.phone,
        lead.status,
        lead.lastTemplate ?? '',
        ...Object.values(lead.customFields ?? {}),
        lead.lists.length === 0 ? 'unassigned global' : lead.lists.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [leads, search, listFilter, statusFilter, templateFilter]);

  const unassignedCount = leads.filter((l) => l.lists.length === 0).length;
  const hasActiveFilters =
    search.trim() !== '' ||
    listFilter !== 'all' ||
    statusFilter !== 'all' ||
    templateFilter !== 'all';

  const resetFilters = () => {
    setSearch('');
    setListFilter('all');
    setStatusFilter('all');
    setTemplateFilter('all');
  };

  const openAddLead = () => {
    setEditingLeadId(null);
    setEmail('');
    setFirstName('');
    setLastName('');
    setCompany('');
    setWebsite('');
    setPhone('');
    setTargetListMode('unassigned');
    setCustomValues({});
    setLeadModalOpen(true);
  };

  const openEditLead = (lead: LeadRecord) => {
    setEditingLeadId(lead.id);
    setEmail(lead.email);
    setFirstName(lead.firstName);
    setLastName(lead.lastName);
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

    const cleanedCustom: Record<string, string> = {};
    for (const col of customLeadColumns) {
      if (customValues[col]?.trim()) {
        cleanedCustom[col] = customValues[col].trim();
      }
    }
    const listIds =
      targetListMode === 'unassigned'
        ? []
        : lists.filter((l) => l.name === targetListMode).map((l) => l.id);
    const payload = {
      email: cleaned,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      company: company.trim(),
      website: website.trim(),
      phone: phone.trim(),
      customFields: cleanedCustom,
      listIds,
    };

    try {
      const saved = await apiFetch<{ id: string; createdAt: string }>(
        editingLeadId ? `/leads/${editingLeadId}` : '/leads',
        { method: editingLeadId ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
      );
      const record: LeadRecord = {
        id: saved.id,
        email: cleaned,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        company: company.trim(),
        website: website.trim(),
        phone: phone.trim(),
        status: 'active',
        lists: targetListMode === 'unassigned' ? [] : [targetListMode],
        customFields: cleanedCustom,
        createdAt: String(saved.createdAt ?? '').slice(0, 10),
      };
      if (editingLeadId) {
        setLeads((prev) => prev.map((l) => (l.id === editingLeadId ? record : l)));
      } else {
        setLeads((prev) => [record, ...prev]);
      }
      setLeadModalOpen(false);
    } catch {
      // Leave the form open if the API is unavailable.
    }
  };

  const handleAddColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const col = newColumnName.trim();
    if (!col) return;
    if (!customLeadColumns.some((c) => c.toLowerCase() === col.toLowerCase())) {
      try { const next = [...customLeadColumns, col]; await apiFetch("/leads/columns", {method: "POST", body: JSON.stringify({columns: next})}); setCustomLeadColumns(next); } catch { window.alert("Could not save column"); return; }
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
        { method: 'POST', body: JSON.stringify({ name, description: newListDesc.trim() }) },
      );
      setLists((prev) => [
        ...prev,
        { id: created.id, name: created.name, description: created.description ?? '' },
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
      setAssignListTarget(''); setSelectedIds(new Set());
    } catch { window.alert('Could not save list assignment. Please retry.'); }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const ids = [...selectedIds];
    if (!window.confirm(`Delete ${ids.length} selected lead(s)? This cannot be undone.`)) return;
    try {
      await apiFetch('/leads/bulk', { method: 'DELETE', body: JSON.stringify({ ids }) });
      setLeads((prev) => prev.filter((l) => !ids.includes(l.id)));
      setSelectedIds(new Set());
    } catch {
      // Leave the leads in place if deletion fails.
    }
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const text = String(reader.result ?? '');
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) return;
      const rawHeaders = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
      const headers = rawHeaders.map((h) => h.toLowerCase());
      const emailIdx = headers.findIndex((h) => h.includes('email'));
      if (emailIdx === -1) return;
      const fnIdx = headers.findIndex((h) => h.includes('first'));
      const lnIdx = headers.findIndex((h) => h.includes('last'));
      const coIdx = headers.findIndex((h) => h.includes('company') || h.includes('business'));
      const webIdx = headers.findIndex((h) => h.includes('website') || h.includes('domain'));
      const phoneIdx = headers.findIndex((h) => h.includes('phone'));

      const standardIndices = new Set([emailIdx, fnIdx, lnIdx, coIdx, webIdx, phoneIdx]);
      const extraCols = rawHeaders
        .map((name, idx) => ({ name, idx }))
        .filter((item) => !standardIndices.has(item.idx) && item.name.length > 0);

      if (extraCols.length > 0) {
        setCustomLeadColumns((prev) => {
          const next = [...prev];
          for (const ec of extraCols) {
            if (!next.some((c) => c.toLowerCase() === ec.name.toLowerCase())) {
              next.push(ec.name);
            }
          }
          return next;
        });
      }

      const imported: LeadRecord[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        const addr = (cols[emailIdx] ?? '').toLowerCase();
        if (!addr.includes('@')) continue;
        const customFields: Record<string, string> = {};
        for (const ec of extraCols) {
          if (cols[ec.idx]) customFields[ec.name] = cols[ec.idx];
        }
        imported.push({
          id: `lead-csv-${Date.now()}-${i}`,
          email: addr,
          firstName: fnIdx >= 0 ? cols[fnIdx] ?? '' : '',
          lastName: lnIdx >= 0 ? cols[lnIdx] ?? '' : '',
          company: coIdx >= 0 ? cols[coIdx] ?? '' : '',
          website: webIdx >= 0 ? cols[webIdx] ?? '' : '',
          phone: phoneIdx >= 0 ? cols[phoneIdx] ?? '' : '',
          status: 'active',
          lists: listFilter !== 'all' && listFilter !== 'unassigned' ? [listFilter] : [],
          customFields,
          createdAt: new Date().toISOString().slice(0, 10),
        });
      }
      if (imported.length > 0) {
        try {
          for (const lead of imported) {
            const saved = await apiFetch<{id: string}>("/leads", {method: "POST", body: JSON.stringify({...lead, listIds: lists.filter(list => lead.lists.includes(list.name)).map(list => list.id)})});
            setLeads(prev => [{...lead, id: saved.id}, ...prev.filter(item => item.id !== saved.id)]);
          }
          await apiFetch('/leads/columns', {method: 'POST', body: JSON.stringify({columns: [...new Set([...customLeadColumns, ...extraCols.map(col => col.name)])]})});
        } catch { window.alert('Import stopped because a lead could not be saved. Already saved leads remain available.'); }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportCsv = () => {
    const headerRow = [
      'email',
      'first_name',
      'last_name',
      'company',
      'website',
      'status',
      'lists',
      ...customLeadColumns,
    ].join(',');
    const rows = [
      headerRow,
      ...filteredLeads.map((l) =>
        [
          l.email,
          l.firstName,
          l.lastName,
          `"${l.company.replace(/"/g, '""')}"`,
          l.website,
          l.status,
          `"${l.lists.length ? l.lists.join('; ') : 'Unassigned / Global'}"`,
          ...customLeadColumns.map((col) => `"${(l.customFields?.[col] ?? '').replace(/"/g, '""')}"`),
        ].join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mailforge-leads.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Leads &amp; Lists</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {leads.length} total leads · {unassignedCount} unassigned (global) · {lists.length} lists ·{' '}
            {customLeadColumns.length} custom columns
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            className="hidden"
            onChange={handleCsvUpload}
          />
          <Button variant="outline" size="sm" onClick={() => setColumnsModalOpen(true)}>
            <Columns3 className="h-4 w-4" /> Custom Columns
          </Button>
          <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload className="h-4 w-4" /> Import CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="h-4 w-4" /> Export
          </Button>
          <Button variant="outline" size="sm" onClick={() => setListModalOpen(true)}>
            <FolderPlus className="h-4 w-4" /> New List
          </Button>
          <Button size="sm" onClick={openAddLead}>
            <UserPlus className="h-4 w-4" /> Add Lead
          </Button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, email, company, custom fields, list, or template..."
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
                    <SelectItem value="all">All Lists ({leads.length})</SelectItem>
                    <SelectItem value="unassigned">
                      Unassigned / Global ({unassignedCount})
                    </SelectItem>
                    {lists.map((lst) => (
                      <SelectItem key={lst.id} value={lst.name}>
                        {lst.name}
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
                {selectedIds.size} lead{selectedIds.size > 1 ? 's' : ''} selected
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
                          Add to {lst.name}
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
                    aria-label="Select all visible leads"
                  />
                </TableHead>
                <TableHead>Lead</TableHead>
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
                    colSpan={8 + customLeadColumns.length}
                    className="py-12 text-center text-muted-foreground"
                  >
                    No leads match your current search and filters.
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
                        {[lead.firstName, lead.lastName].filter(Boolean).join(' ') || '—'}
                      </div>
                      <div className="text-xs text-muted-foreground">{lead.email}</div>
                    </TableCell>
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
        </CardContent>
      </Card>

      {/* Add / Edit Lead Dialog (including dynamic Custom Fields) */}
      <Dialog open={leadModalOpen} onOpenChange={setLeadModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingLeadId ? 'Edit Lead' : 'Add New Lead'}</DialogTitle>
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
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="lead-first">First Name</Label>
                <Input
                  id="lead-first"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Alex"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lead-last">Last Name</Label>
                <Input
                  id="lead-last"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Rivera"
                />
              </div>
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
                    Unassigned — Keep in Global Leads (no list)
                  </SelectItem>
                  {lists.map((lst) => (
                    <SelectItem key={lst.id} value={lst.name}>
                      {lst.name}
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
              Add any custom field column to the Leads table (also usable as{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                {'{{custom.field}}'}
              </code>{' '}
              merge tags and exported in CSV).
            </DialogDescription>
          </DialogHeader>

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
                  <span className="truncate font-medium">{lst.name}</span>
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
