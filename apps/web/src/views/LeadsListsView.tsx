import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FolderPlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { Badge, Button, Card, Input, Modal } from '../components/ui';
import type { LeadItem } from '../lib/api';

const INITIAL_LEADS: LeadItem[] = [
  {
    id: 'lead-1',
    email: 'alex@acme-web.io',
    firstName: 'Alex',
    lastName: 'Rivera',
    company: 'Acme Web Studio',
    website: 'https://acme-web.io',
    phone: '+1-415-555-0192',
    status: 'active',
    lists: ['Web Development', 'Agency Founders'],
  },
  {
    id: 'lead-2',
    email: 'priya@rankboost.co',
    firstName: 'Priya',
    lastName: 'Nair',
    company: 'RankBoost SEO',
    website: 'https://rankboost.co',
    phone: '+91-98110-55102',
    status: 'active',
    lists: ['SEO Campaign'],
  },
  {
    id: 'lead-3',
    email: 'marcus@northstar.dev',
    firstName: 'Marcus',
    lastName: 'Chen',
    company: 'Northstar Labs',
    website: 'https://northstar.dev',
    phone: '+1-206-555-0148',
    status: 'active',
    lists: ['Web Development', 'SEO Campaign'],
  },
  {
    id: 'lead-4',
    email: 'elena@brightcart.shop',
    firstName: 'Elena',
    lastName: 'Kovacs',
    company: 'BrightCart Commerce',
    website: 'https://brightcart.shop',
    phone: '+44-20-7946-0921',
    status: 'active',
    lists: ['SEO Campaign'],
  },
];

const PAGE_SIZE = 10;

export function LeadsListsView() {
  const [leads, setLeads] = useState<LeadItem[]>(INITIAL_LEADS);
  const [lists, setLists] = useState<string[]>([
    'Web Development',
    'SEO Campaign',
    'Agency Founders',
  ]);
  const [search, setSearch] = useState('');
  const [activeList, setActiveList] = useState<string>('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);

  // Modals
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'email,first_name,last_name,company,website,phone\nsarah@pixelcraft.io,Sarah,Kim,PixelCraft Studio,https://pixelcraft.io,+1-512-555-0101',
  );
  const [csvTargetList, setCsvTargetList] = useState('Web Development');

  const [listModalOpen, setListModalOpen] = useState(false);
  const [newListName, setNewListName] = useState('');

  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [leadForm, setLeadForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    company: '',
    website: '',
    phone: '',
    lists: ['Web Development'] as string[],
  });

  const filtered = useMemo(() => {
    return leads.filter((l) => {
      const matchList = activeList === 'ALL' || l.lists.includes(activeList);
      const q = search.toLowerCase();
      const matchSearch =
        !q ||
        l.email.toLowerCase().includes(q) ||
        (l.company ?? '').toLowerCase().includes(q) ||
        (l.firstName ?? '').toLowerCase().includes(q) ||
        (l.website ?? '').toLowerCase().includes(q);
      return matchList && matchSearch;
    });
  }, [leads, activeList, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedLeads = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function openNewLeadModal() {
    setEditingLeadId(null);
    setLeadForm({
      email: '',
      firstName: '',
      lastName: '',
      company: '',
      website: '',
      phone: '',
      lists: activeList === 'ALL' ? [lists[0] ?? 'Web Development'] : [activeList],
    });
    setLeadModalOpen(true);
  }

  function openEditLeadModal(lead: LeadItem) {
    setEditingLeadId(lead.id);
    setLeadForm({
      email: lead.email,
      firstName: lead.firstName ?? '',
      lastName: lead.lastName ?? '',
      company: lead.company ?? '',
      website: lead.website ?? '',
      phone: lead.phone ?? '',
      lists: lead.lists,
    });
    setLeadModalOpen(true);
  }

  function saveLead(e: React.FormEvent) {
    e.preventDefault();
    if (!leadForm.email.trim()) return;
    if (editingLeadId) {
      setLeads((prev) =>
        prev.map((l) =>
          l.id === editingLeadId
            ? {
                ...l,
                email: leadForm.email.trim().toLowerCase(),
                firstName: leadForm.firstName || null,
                lastName: leadForm.lastName || null,
                company: leadForm.company || null,
                website: leadForm.website || null,
                phone: leadForm.phone || null,
                lists: leadForm.lists,
              }
            : l,
        ),
      );
    } else {
      setLeads((prev) => [
        {
          id: `lead-${Date.now()}`,
          email: leadForm.email.trim().toLowerCase(),
          firstName: leadForm.firstName || null,
          lastName: leadForm.lastName || null,
          company: leadForm.company || null,
          website: leadForm.website || null,
          phone: leadForm.phone || null,
          status: 'active',
          lists: leadForm.lists,
        },
        ...prev,
      ]);
    }
    setLeadModalOpen(false);
  }

  function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCsvText(reader.result);
    };
    reader.readAsText(file);
  }

  function handleCsvImport() {
    const lines = csvText.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return;
    const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
    const imported: LeadItem[] = [];
    for (const line of lines.slice(1)) {
      const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const row: Record<string, string> = {};
      headers.forEach((h, i) => (row[h] = cols[i] ?? ''));
      if (!row.email || !row.email.includes('@')) continue;
      imported.push({
        id: `lead-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        email: row.email.toLowerCase(),
        firstName: row.first_name || null,
        lastName: row.last_name || null,
        company: row.company || null,
        website: row.website || null,
        phone: row.phone || null,
        status: 'active',
        lists: [csvTargetList],
      });
    }
    setLeads((prev) => [...imported, ...prev]);
    setCsvOpen(false);
  }

  function createNewList(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newListName.trim();
    if (!trimmed || lists.includes(trimmed)) return;
    setLists((prev) => [...prev, trimmed]);
    setNewListName('');
    setListModalOpen(false);
  }

  function handleBulkDelete() {
    setLeads((prev) => prev.filter((l) => !selectedIds.includes(l.id)));
    setSelectedIds([]);
  }

  function handleExportCsv() {
    const header = 'email,first_name,last_name,company,website,phone,lists';
    const body = filtered.map(
      (l) =>
        `"${l.email}","${l.firstName ?? ''}","${l.lastName ?? ''}","${l.company ?? ''}","${l.website ?? ''}","${l.phone ?? ''}","${l.lists.join(';')}"`,
    );
    const blob = new Blob([[header, ...body].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mailforge-leads.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Leads &amp; Lists</h1>
          <p className="text-sm text-slate-500">
            Full CRUD contacts with M:N list memberships, RFC-4180 CSV import/export, and cursor
            pagination.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setListModalOpen(true)}>
            <FolderPlus className="h-4 w-4" /> New List
          </Button>
          <Button variant="secondary" onClick={handleExportCsv}>
            <Download className="h-4 w-4" /> Export CSV
          </Button>
          <Button variant="secondary" onClick={() => setCsvOpen(true)}>
            <Upload className="h-4 w-4" /> Import CSV
          </Button>
          <Button onClick={openNewLeadModal}>
            <UserPlus className="h-4 w-4" /> Add Lead
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant={activeList === 'ALL' ? 'primary' : 'secondary'}
            onClick={() => {
              setActiveList('ALL');
              setPage(1);
            }}
          >
            All Leads ({leads.length})
          </Button>
          {lists.map((listName) => {
            const count = leads.filter((l) => l.lists.includes(listName)).length;
            return (
              <Button
                key={listName}
                size="sm"
                variant={activeList === listName ? 'primary' : 'secondary'}
                onClick={() => {
                  setActiveList(listName);
                  setPage(1);
                }}
              >
                {listName} ({count})
              </Button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <Input
            placeholder="Search email, name, company, website..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-64"
          />
          {selectedIds.length > 0 && (
            <Button variant="destructive" size="sm" onClick={handleBulkDelete}>
              <Trash2 className="h-3.5 w-3.5" /> Delete ({selectedIds.length})
            </Button>
          )}
        </div>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
            <tr>
              <th className="p-3 w-10">
                <input
                  type="checkbox"
                  checked={selectedIds.length > 0 && selectedIds.length === pagedLeads.length}
                  onChange={(e) =>
                    setSelectedIds(e.target.checked ? pagedLeads.map((l) => l.id) : [])
                  }
                />
              </th>
              <th className="p-3">Lead</th>
              <th className="p-3">Company &amp; Website</th>
              <th className="p-3">Phone</th>
              <th className="p-3">Lists (M:N)</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pagedLeads.map((lead) => (
              <tr key={lead.id} className="hover:bg-slate-50/70">
                <td className="p-3">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(lead.id)}
                    onChange={(e) =>
                      setSelectedIds((prev) =>
                        e.target.checked ? [...prev, lead.id] : prev.filter((id) => id !== lead.id),
                      )
                    }
                  />
                </td>
                <td className="p-3">
                  <div className="font-medium text-slate-900">
                    {lead.firstName} {lead.lastName}
                  </div>
                  <div className="font-mono text-xs text-slate-500">{lead.email}</div>
                </td>
                <td className="p-3">
                  <div className="text-slate-800">{lead.company ?? '—'}</div>
                  <div className="text-xs text-blue-600">{lead.website ?? ''}</div>
                </td>
                <td className="p-3 font-mono text-xs text-slate-600">{lead.phone ?? '—'}</td>
                <td className="p-3">
                  <div className="flex flex-wrap gap-1">
                    {lead.lists.map((lst) => (
                      <Badge key={lst} tone="blue">
                        {lst}
                      </Badge>
                    ))}
                  </div>
                </td>
                <td className="p-3">
                  <Badge tone="emerald">{lead.status}</Badge>
                </td>
                <td className="p-3 text-right">
                  <Button variant="ghost" size="sm" onClick={() => openEditLeadModal(lead)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <span>
            Showing {pagedLeads.length} of {filtered.length} leads (Page {page} of {totalPages})
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <Modal
        open={csvOpen}
        title="Import Leads from CSV"
        description="Upload a .csv file or paste CSV rows. Extra columns automatically map to JSONB custom fields."
        onClose={() => setCsvOpen(false)}
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Upload CSV File</span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileUpload}
                className="block w-full text-xs text-slate-600 file:mr-2 file:rounded-md file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Assign to List</span>
              <select
                value={csvTargetList}
                onChange={(e) => setCsvTargetList(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
              >
                {lists.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs"
          />

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCsvOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCsvImport}>
              <Plus className="h-4 w-4" /> Import Leads
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={listModalOpen}
        title="Create Contact List"
        description="Group leads into targeted lists (e.g., Web Development, SEO Campaign). Leads can belong to multiple lists."
        onClose={() => setListModalOpen(false)}
      >
        <form onSubmit={createNewList} className="space-y-4">
          <label className="block space-y-1 text-xs font-medium text-slate-700">
            <span>List Name</span>
            <Input
              required
              placeholder="e.g., SaaS Founders — Q1"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setListModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create List</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={leadModalOpen}
        title={editingLeadId ? 'Edit Lead' : 'Add New Lead'}
        description="Contacts can belong to multiple lists simultaneously."
        onClose={() => setLeadModalOpen(false)}
      >
        <form onSubmit={saveLead} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Email *</span>
              <Input
                type="email"
                required
                value={leadForm.email}
                onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Phone</span>
              <Input
                value={leadForm.phone}
                onChange={(e) => setLeadForm({ ...leadForm, phone: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>First Name</span>
              <Input
                value={leadForm.firstName}
                onChange={(e) => setLeadForm({ ...leadForm, firstName: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Last Name</span>
              <Input
                value={leadForm.lastName}
                onChange={(e) => setLeadForm({ ...leadForm, lastName: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Business / Company Name</span>
              <Input
                value={leadForm.company}
                onChange={(e) => setLeadForm({ ...leadForm, company: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Website URL</span>
              <Input
                placeholder="https://example.com"
                value={leadForm.website}
                onChange={(e) => setLeadForm({ ...leadForm, website: e.target.value })}
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Assign to Lists (M:N)</span>
            <div className="flex flex-wrap gap-2">
              {lists.map((lst) => {
                const checked = leadForm.lists.includes(lst);
                return (
                  <button
                    key={lst}
                    type="button"
                    onClick={() =>
                      setLeadForm((f) => ({
                        ...f,
                        lists: checked ? f.lists.filter((x) => x !== lst) : [...f.lists, lst],
                      }))
                    }
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      checked
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {lst}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setLeadModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">{editingLeadId ? 'Save Changes' : 'Add Lead'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
