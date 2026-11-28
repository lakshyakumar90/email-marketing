import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Eye,
  Pause,
  Play,
  Plus,
  Rocket,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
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
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { useWorkspace, type CampaignRecord } from '../lib/store';

function pct(part: number, total: number): string {
  if (!total) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function CampaignsView() {
  const {
    campaigns,
    setCampaigns,
    templates,
    lists,
    senders,
    leads,
    updateCampaignStatus,
  } = useWorkspace();

  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Create Campaign Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id ?? '');
  const [audienceMode, setAudienceMode] = useState<string>('all'); // 'all' | list.id
  const [selectedSenderIds, setSelectedSenderIds] = useState<string[]>(
    senders.map((s) => s.id),
  );
  const [trackOpens, setTrackOpens] = useState(true);
  const [trackClicks, setTrackClicks] = useState(true);
  const [enableHoneypot, setEnableHoneypot] = useState(true);
  const [minDelaySeconds, setMinDelaySeconds] = useState('45');

  const templateMap = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);
  const senderMap = useMemo(() => new Map(senders.map((s) => [s.id, s])), [senders]);
  const listMap = useMemo(() => new Map(lists.map((l) => [l.id, l])), [lists]);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) ?? null,
    [campaigns, selectedCampaignId],
  );

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      const tplName = templateMap.get(c.templateId)?.name ?? '';
      return (
        c.name.toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q) ||
        tplName.toLowerCase().includes(q)
      );
    });
  }, [campaigns, search, statusFilter, templateMap]);

  const toggleSender = (id: string) => {
    setSelectedSenderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCreateCampaign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !templateId || selectedSenderIds.length === 0) return;

    const targetLeads =
      audienceMode === 'all'
        ? leads
        : audienceMode === 'unassigned'
          ? leads.filter((l) => l.lists.length === 0)
          : leads.filter((l) => {
              const lst = listMap.get(audienceMode);
              return lst ? l.lists.includes(lst.name) : false;
            });

    const created: CampaignRecord = {
      id: `camp-${Date.now()}`,
      name: name.trim(),
      status: 'running',
      templateId,
      targetAllLeads: audienceMode === 'all',
      listIds: audienceMode === 'all' || audienceMode === 'unassigned' ? [] : [audienceMode],
      senderIds: selectedSenderIds,
      trackOpens,
      trackClicks,
      enableHoneypot,
      minDelaySeconds: Math.max(5, Number(minDelaySeconds) || 45),
      createdAt: new Date().toISOString().slice(0, 10),
      startedAt: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
      sentCount: 0,
      humanOpenCount: 0,
      botOpenCount: 0,
      humanClickCount: 0,
      botClickCount: 0,
      replyCount: 0,
      bounceCount: 0,
      unsubscribeCount: 0,
      botBreakdown: {
        appleMpp: 0,
        securityScanners: 0,
        honeypotTraps: 0,
        sub5sBursts: 0,
      },
      recipients: targetLeads.map((l, idx) => ({
        id: `rec-${Date.now()}-${idx}`,
        leadEmail: l.email,
        leadName: [l.firstName, l.lastName].filter(Boolean).join(' ') || l.email,
        company: l.company || '—',
        senderEmail:
          senderMap.get(selectedSenderIds[idx % selectedSenderIds.length])?.fromEmail ??
          'sender@mailforge.io',
        status: 'queued',
        sentAt: null,
      })),
    };

    setCampaigns((prev) => [created, ...prev]);
    setName('');
    setCreateOpen(false);
    setSelectedCampaignId(created.id);
  };

  // Full Campaign Detail View
  if (selectedCampaign) {
    const tpl = templateMap.get(selectedCampaign.templateId);
    const campaignSenders = selectedCampaign.senderIds
      .map((id) => senderMap.get(id))
      .filter(Boolean);

    return (
      <div className="space-y-6">
        {/* Top Bar with Back + Pause / Resume / Cancel */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="icon-sm" onClick={() => setSelectedCampaignId(null)}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {selectedCampaign.name}
                </h1>
                <Badge
                  variant={
                    selectedCampaign.status === 'running'
                      ? 'success'
                      : selectedCampaign.status === 'paused'
                        ? 'warning'
                        : selectedCampaign.status === 'cancelled'
                          ? 'destructive'
                          : 'secondary'
                  }
                >
                  {selectedCampaign.status}
                </Badge>
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Created {selectedCampaign.createdAt}
                {selectedCampaign.startedAt ? ` · Started ${selectedCampaign.startedAt}` : ''} ·
                Template: {tpl?.name ?? 'Untitled'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedCampaign.status === 'running' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => updateCampaignStatus(selectedCampaign.id, 'paused')}
              >
                <Pause className="h-4 w-4" /> Pause Campaign
              </Button>
            )}
            {(selectedCampaign.status === 'paused' || selectedCampaign.status === 'draft') && (
              <Button
                size="sm"
                onClick={() => updateCampaignStatus(selectedCampaign.id, 'running')}
              >
                <Play className="h-4 w-4" /> Resume Campaign
              </Button>
            )}
            {selectedCampaign.status !== 'cancelled' && selectedCampaign.status !== 'completed' && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => updateCampaignStatus(selectedCampaign.id, 'cancelled')}
              >
                <Ban className="h-4 w-4" /> Cancel Campaign
              </Button>
            )}
          </div>
        </div>

        {/* Campaign KPI Summary */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Sent</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{selectedCampaign.sentCount}</div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.bounceCount} bounced · {selectedCampaign.unsubscribeCount} unsub
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Human Open Rate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {pct(selectedCampaign.humanOpenCount, selectedCampaign.sentCount)}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.humanOpenCount} human opens
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Human Click Rate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                {pct(selectedCampaign.humanClickCount, selectedCampaign.sentCount)}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.humanClickCount} human clicks
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Reply Rate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-primary">
                {pct(selectedCampaign.replyCount, selectedCampaign.sentCount)}
              </div>
              <p className="text-xs text-muted-foreground">{selectedCampaign.replyCount} replies</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Bots Filtered</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-600 dark:text-amber-400">
                {selectedCampaign.botOpenCount + selectedCampaign.botClickCount}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.botOpenCount} opens · {selectedCampaign.botClickCount} clicks
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Campaign Detail Tabs */}
        <Tabs defaultValue="recipients" className="space-y-4">
          <TabsList>
            <TabsTrigger value="recipients">
              <Users className="h-3.5 w-3.5" /> Recipients ({selectedCampaign.recipients.length})
            </TabsTrigger>
            <TabsTrigger value="config">
              <ShieldCheck className="h-3.5 w-3.5" /> Settings &amp; Senders
            </TabsTrigger>
            <TabsTrigger value="template">
              <Eye className="h-3.5 w-3.5" /> Email Content
            </TabsTrigger>
          </TabsList>

          <TabsContent value="recipients">
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Recipient</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Assigned Sender</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Sent At</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedCampaign.recipients.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                          No recipients queued yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      selectedCampaign.recipients.map((rec) => (
                        <TableRow key={rec.id}>
                          <TableCell>
                            <div className="font-medium">{rec.leadName}</div>
                            <div className="text-xs text-muted-foreground">{rec.leadEmail}</div>
                          </TableCell>
                          <TableCell>{rec.company}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {rec.senderEmail}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant={
                                  rec.status === 'replied'
                                    ? 'success'
                                    : rec.status === 'clicked' || rec.status === 'opened'
                                      ? 'info'
                                      : rec.status === 'bounced' || rec.status === 'unsubscribed'
                                        ? 'destructive'
                                        : 'secondary'
                                }
                              >
                                {rec.status}
                              </Badge>
                              {rec.botFiltered && (
                                <Badge variant="warning" className="text-[10px]">
                                  bot filtered
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {rec.sentAt ?? 'Queued'}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="config">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Sending Pool ({campaignSenders.length})</CardTitle>
                  <CardDescription>
                    Round-robin rotation with per-inbox Redis daily warmup caps.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {campaignSenders.map((snd) =>
                    snd ? (
                      <div
                        key={snd.id}
                        className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm"
                      >
                        <div>
                          <div className="font-medium">{snd.fromName}</div>
                          <div className="text-xs text-muted-foreground">{snd.fromEmail}</div>
                        </div>
                        <Badge variant="secondary" className="uppercase text-[10px]">
                          {snd.provider}
                        </Badge>
                      </div>
                    ) : null,
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Tracking &amp; Deliverability Safeguards</CardTitle>
                  <CardDescription>
                    Active protections applied to every dispatched message.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Open Tracking Pixel</span>
                    <Badge variant={selectedCampaign.trackOpens ? 'success' : 'secondary'}>
                      {selectedCampaign.trackOpens ? 'Enabled' : 'Disabled'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Signed Click Redirects</span>
                    <Badge variant={selectedCampaign.trackClicks ? 'success' : 'secondary'}>
                      {selectedCampaign.trackClicks ? 'Enabled' : 'Disabled'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Invisible Honeypot Trap</span>
                    <Badge variant={selectedCampaign.enableHoneypot ? 'success' : 'secondary'}>
                      {selectedCampaign.enableHoneypot ? 'Active' : 'Off'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Minimum Delay Between Sends</span>
                    <span className="font-medium">{selectedCampaign.minDelaySeconds}s</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">RFC 8058 + Bottom Unsubscribe</span>
                    <Badge variant="success">Enforced</Badge>
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="template">
            <Card>
              <CardHeader>
                <CardTitle>{tpl?.name ?? 'Template'}</CardTitle>
                <CardDescription>Subject: {tpl?.subject ?? '—'}</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className="doc-editor-canvas mx-auto max-w-[640px] rounded-lg border border-border bg-white p-6 text-slate-900"
                  dangerouslySetInnerHTML={{ __html: tpl?.htmlContent ?? '' }}
                />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    );
  }

  // Campaign List View
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Campaigns</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Click any campaign to inspect recipients, verified metrics, template content, or pause/resume/cancel dispatch.
          </p>
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New Campaign
        </Button>
      </div>

      {/* Search & Status Dropdown */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaigns by name, template, or status..."
            className="pl-9"
          />
        </div>
        <div className="w-44">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="running">Running</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Campaigns Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Sent</TableHead>
                <TableHead className="text-right">Open %</TableHead>
                <TableHead className="text-right">Click %</TableHead>
                <TableHead className="text-right">Reply %</TableHead>
                <TableHead className="text-right">Controls</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredCampaigns.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-12 text-center text-muted-foreground">
                    No campaigns found.
                  </TableCell>
                </TableRow>
              ) : (
                filteredCampaigns.map((c) => {
                  const tpl = templateMap.get(c.templateId);
                  return (
                    <TableRow key={c.id} className="cursor-pointer">
                      <TableCell onClick={() => setSelectedCampaignId(c.id)}>
                        <div className="font-semibold text-foreground hover:text-primary">
                          {c.name}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {tpl?.name ?? 'Untitled Template'} · {c.senderIds.length} sender
                          {c.senderIds.length === 1 ? '' : 's'}
                        </div>
                      </TableCell>
                      <TableCell onClick={() => setSelectedCampaignId(c.id)}>
                        <Badge
                          variant={
                            c.status === 'running'
                              ? 'success'
                              : c.status === 'paused'
                                ? 'warning'
                                : c.status === 'cancelled'
                                  ? 'destructive'
                                  : 'secondary'
                          }
                        >
                          {c.status}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className="text-right font-medium"
                        onClick={() => setSelectedCampaignId(c.id)}
                      >
                        {c.sentCount}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium text-emerald-600 dark:text-emerald-400"
                        onClick={() => setSelectedCampaignId(c.id)}
                      >
                        {pct(c.humanOpenCount, c.sentCount)}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium text-blue-600 dark:text-blue-400"
                        onClick={() => setSelectedCampaignId(c.id)}
                      >
                        {pct(c.humanClickCount, c.sentCount)}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium text-primary"
                        onClick={() => setSelectedCampaignId(c.id)}
                      >
                        {pct(c.replyCount, c.sentCount)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedCampaignId(c.id)}
                          >
                            Open
                          </Button>
                          {c.status === 'running' && (
                            <Button
                              variant="outline"
                              size="icon-sm"
                              title="Pause"
                              onClick={() => updateCampaignStatus(c.id, 'paused')}
                            >
                              <Pause className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {(c.status === 'paused' || c.status === 'draft') && (
                            <Button
                              variant="outline"
                              size="icon-sm"
                              title="Resume"
                              onClick={() => updateCampaignStatus(c.id, 'running')}
                            >
                              <Play className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {c.status !== 'cancelled' && c.status !== 'completed' && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Cancel Campaign"
                              onClick={() => updateCampaignStatus(c.id, 'cancelled')}
                            >
                              <Ban className="h-3.5 w-3.5 text-destructive" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Redesigned New Campaign Dialog (Crisp opaque shadcn card + clean footer) */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Rocket className="h-4 w-4 text-primary" /> Launch New Campaign
            </DialogTitle>
            <DialogDescription>
              Configure your audience, email template, rotating sender pool, and bot-proof tracking.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateCampaign} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="camp-name">Campaign Name *</Label>
              <Input
                id="camp-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. December Founder Outreach"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Email Template *</Label>
                <Select value={templateId} onValueChange={setTemplateId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose template" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Target Audience *</Label>
                <Select value={audienceMode} onValueChange={setAudienceMode}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose audience" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Active Leads ({leads.length})</SelectItem>
                    <SelectItem value="unassigned">
                      Unassigned / Global Leads ({leads.filter((l) => l.lists.length === 0).length})
                    </SelectItem>
                    {lists.map((lst) => (
                      <SelectItem key={lst.id} value={lst.id}>
                        List: {lst.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Rotating Sender Accounts ({selectedSenderIds.length} selected)</Label>
              <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
                {senders.map((snd) => (
                  <label
                    key={snd.id}
                    className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 hover:bg-accent"
                  >
                    <span className="flex items-center gap-2.5 text-sm">
                      <Checkbox
                        checked={selectedSenderIds.includes(snd.id)}
                        onCheckedChange={() => toggleSender(snd.id)}
                      />
                      <span>
                        <span className="font-medium text-foreground">{snd.fromName}</span>{' '}
                        <span className="text-xs text-muted-foreground">({snd.fromEmail})</span>
                      </span>
                    </span>
                    <Badge variant="secondary" className="uppercase text-[10px]">
                      {snd.provider}
                    </Badge>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-opens" className="text-xs font-medium">
                  Track Opens (Pixel)
                </Label>
                <Switch id="sw-opens" checked={trackOpens} onCheckedChange={setTrackOpens} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-clicks" className="text-xs font-medium">
                  Track Clicks (Signed)
                </Label>
                <Switch id="sw-clicks" checked={trackClicks} onCheckedChange={setTrackClicks} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-hp" className="text-xs font-medium">
                  Honeypot Bot Trap
                </Label>
                <Switch
                  id="sw-hp"
                  checked={enableHoneypot}
                  onCheckedChange={setEnableHoneypot}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="min-delay" className="text-xs font-medium">
                  Min Delay (sec)
                </Label>
                <Input
                  id="min-delay"
                  type="number"
                  min={5}
                  value={minDelaySeconds}
                  onChange={(e) => setMinDelaySeconds(e.target.value)}
                  className="h-7 w-20 text-center text-xs"
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={selectedSenderIds.length === 0}>
                <Rocket className="h-4 w-4" /> Launch Campaign
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
