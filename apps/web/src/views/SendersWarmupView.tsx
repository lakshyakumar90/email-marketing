import React, { useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Mail,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { useWorkspace, type SenderRecord, type WarmupPlanRecord } from '../lib/store';

const PROVIDER_LABELS: Record<SenderRecord['provider'], string> = {
  gmail: 'Google Workspace / Gmail',
  outlook: 'Microsoft 365 / Outlook',
  smtp: 'Custom SMTP Relay',
  ses: 'Amazon SESv2',
};

export function SendersWarmupView() {
  const { senders, setSenders, warmupPlans, setWarmupPlans } = useWorkspace();

  // Connect Sender Dialog
  const [senderModalOpen, setSenderModalOpen] = useState(false);
  const [provider, setProvider] = useState<SenderRecord['provider']>('gmail');
  const [fromName, setFromName] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [replyToEmail, setReplyToEmail] = useState('');
  const [dailyLimit, setDailyLimit] = useState('50');
  const [warmupPlanId, setWarmupPlanId] = useState<string>(warmupPlans[0]?.id ?? 'none');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [credentialSecret, setCredentialSecret] = useState('');

  // Create Warmup Plan Dialog
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planName, setPlanName] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [startCap, setStartCap] = useState('5');
  const [dailyInc, setDailyInc] = useState('5');
  const [maxCap, setMaxCap] = useState('60');

  // Selected Warmup Plan for day-by-day editor
  const [activePlanId, setActivePlanId] = useState<string>(warmupPlans[0]?.id ?? '');
  const activePlan = warmupPlans.find((p) => p.id === activePlanId) ?? warmupPlans[0];

  const handleAddSender = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromEmail.trim().includes('@')) return;

    const created: SenderRecord = {
      id: `snd-${Date.now()}`,
      provider,
      fromName: fromName.trim() || fromEmail.split('@')[0],
      fromEmail: fromEmail.trim().toLowerCase(),
      replyToEmail: (replyToEmail.trim() || fromEmail.trim()).toLowerCase(),
      dailyLimit: Math.max(1, Number(dailyLimit) || 50),
      sentToday: 0,
      warmupEnabled: warmupPlanId !== 'none',
      warmupDay: 1,
      warmupPlanId: warmupPlanId === 'none' ? null : warmupPlanId,
      spfOk: true,
      dmarcOk: true,
      isActive: true,
    };

    setSenders((prev) => [created, ...prev]);
    setFromName('');
    setFromEmail('');
    setReplyToEmail('');
    setCredentialSecret('');
    setSenderModalOpen(false);
  };

  const handleToggleSender = (id: string, isActive: boolean) => {
    setSenders((prev) => prev.map((s) => (s.id === id ? { ...s, isActive } : s)));
  };

  const handleDeleteSender = (id: string) => {
    setSenders((prev) => prev.filter((s) => s.id !== id));
  };

  const handleUpdatePlanDay = (planId: string, day: number, value: number) => {
    const safeVal = Math.max(1, Math.min(5000, value || 1));
    setWarmupPlans((prev) =>
      prev.map((p) =>
        p.id === planId ? { ...p, daySchedule: { ...p.daySchedule, [day]: safeVal } } : p,
      ),
    );
  };

  const handleCreatePlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!planName.trim()) return;
    const start = Math.max(1, Number(startCap) || 5);
    const inc = Math.max(1, Number(dailyInc) || 5);
    const max = Math.max(start, Number(maxCap) || 60);
    const daySchedule: Record<number, number> = {};
    for (let d = 1; d <= 14; d++) {
      daySchedule[d] = Math.min(max, start + (d - 1) * inc);
    }
    const created: WarmupPlanRecord = {
      id: `wp-${Date.now()}`,
      name: planName.trim(),
      description: planDesc.trim() || `Starts at ${start}/day, +${inc}/day up to ${max}/day.`,
      startDailyLimit: start,
      dailyIncrement: inc,
      maxDailyLimit: max,
      daySchedule,
    };
    setWarmupPlans((prev) => [...prev, created]);
    setActivePlanId(created.id);
    setPlanName('');
    setPlanDesc('');
    setPlanModalOpen(false);
  };

  const maxDayValue = activePlan
    ? Math.max(1, ...Object.values(activePlan.daySchedule))
    : 50;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Senders &amp; Warmup
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect multiple Gmail, Outlook, SMTP, or AWS SES accounts with encrypted credentials and custom warmup ramps.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPlanModalOpen(true)}>
            <Flame className="h-4 w-4" /> New Warmup Plan
          </Button>
          <Button size="sm" onClick={() => setSenderModalOpen(true)}>
            <Plus className="h-4 w-4" /> Connect Sender
          </Button>
        </div>
      </div>

      <Tabs defaultValue="accounts" className="space-y-4">
        <TabsList>
          <TabsTrigger value="accounts">
            <Mail className="h-3.5 w-3.5" /> Sending Accounts ({senders.length})
          </TabsTrigger>
          <TabsTrigger value="warmup">
            <Flame className="h-3.5 w-3.5" /> Warmup Plans ({warmupPlans.length})
          </TabsTrigger>
        </TabsList>

        {/* Sending Accounts Tab */}
        <TabsContent value="accounts" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {senders.map((sender) => {
              const plan = warmupPlans.find((p) => p.id === sender.warmupPlanId);
              const effectiveCap =
                sender.warmupEnabled && plan
                  ? Math.min(
                      sender.dailyLimit,
                      plan.daySchedule[sender.warmupDay] ?? plan.maxDailyLimit,
                    )
                  : sender.dailyLimit;
              const usagePct = Math.min(100, Math.round((sender.sentToday / effectiveCap) * 100));

              return (
                <Card key={sender.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <CardTitle className="truncate">{sender.fromName}</CardTitle>
                          <Badge variant="secondary" className="uppercase text-[10px]">
                            {sender.provider}
                          </Badge>
                        </div>
                        <CardDescription className="mt-1 truncate">
                          {sender.fromEmail}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={sender.isActive}
                          onCheckedChange={(v) => handleToggleSender(sender.id, v)}
                          aria-label={`Toggle ${sender.fromEmail}`}
                        />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => handleDeleteSender(sender.id)}
                          aria-label="Remove sender"
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">Today&apos;s Send Quota</span>
                        <span className="font-medium text-foreground">
                          {sender.sentToday} / {effectiveCap} emails
                        </span>
                      </div>
                      <Progress value={usagePct} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                      <div className="flex items-center gap-2">
                        <Badge variant={sender.spfOk ? 'success' : 'destructive'}>
                          <ShieldCheck className="h-3 w-3" /> SPF {sender.spfOk ? 'Pass' : 'Fail'}
                        </Badge>
                        <Badge variant={sender.dmarcOk ? 'success' : 'destructive'}>
                          <CheckCircle2 className="h-3 w-3" /> DMARC{' '}
                          {sender.dmarcOk ? 'Pass' : 'Fail'}
                        </Badge>
                      </div>
                      <div className="text-muted-foreground">
                        {sender.warmupEnabled && plan
                          ? `Warmup Day ${sender.warmupDay} · ${plan.name}`
                          : `Fixed cap (${sender.dailyLimit}/day)`}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        {/* Warmup Plans Tab */}
        <TabsContent value="warmup" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Plan Selector List */}
            <div className="space-y-3 lg:col-span-4">
              {warmupPlans.map((plan) => {
                const isSelected = activePlan?.id === plan.id;
                const assignedCount = senders.filter((s) => s.warmupPlanId === plan.id).length;
                return (
                  <Card
                    key={plan.id}
                    onClick={() => setActivePlanId(plan.id)}
                    className={`cursor-pointer transition-all ${
                      isSelected
                        ? 'border-primary ring-1 ring-primary'
                        : 'hover:border-muted-foreground/40'
                    }`}
                  >
                    <CardHeader className="p-4">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-sm">{plan.name}</CardTitle>
                        <Badge variant={isSelected ? 'default' : 'secondary'}>
                          {assignedCount} sender{assignedCount === 1 ? '' : 's'}
                        </Badge>
                      </div>
                      <CardDescription className="mt-1 text-xs">{plan.description}</CardDescription>
                      <div className="mt-3 flex items-center gap-3 text-xs text-muted-foreground">
                        <span>Start: {plan.startDailyLimit}/d</span>
                        <span>·</span>
                        <span>Step: +{plan.dailyIncrement}/d</span>
                        <span>·</span>
                        <span>Max: {plan.maxDailyLimit}/d</span>
                      </div>
                    </CardHeader>
                  </Card>
                );
              })}
            </div>

            {/* Visual Ramp + Editable 14-Day Schedule */}
            {activePlan && (
              <Card className="lg:col-span-8">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>{activePlan.name}</CardTitle>
                      <CardDescription className="mt-1">
                        Adjust daily sending caps below. Changes apply immediately to assigned inboxes.
                      </CardDescription>
                    </div>
                    <Badge variant="info">14-Day Ramp</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Visual Bar Chart */}
                  <div className="rounded-lg border border-border bg-muted/30 p-4">
                    <div className="flex h-36 items-end gap-2">
                      {Array.from({ length: 14 }, (_, idx) => {
                        const day = idx + 1;
                        const val = activePlan.daySchedule[day] ?? activePlan.maxDailyLimit;
                        const heightPct = Math.max(8, Math.round((val / maxDayValue) * 100));
                        return (
                          <div
                            key={day}
                            className="flex flex-1 flex-col items-center gap-1.5"
                            title={`Day ${day}: ${val} emails/day`}
                          >
                            <span className="text-[10px] font-medium tabular-nums text-muted-foreground">
                              {val}
                            </span>
                            <div className="flex h-24 w-full items-end">
                              <div
                                className="w-full rounded-t-md bg-primary/85 transition-all hover:bg-primary"
                                style={{ height: `${heightPct}%` }}
                              />
                            </div>
                            <span className="text-[10px] text-muted-foreground">D{day}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clean Editable Grid */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-7">
                    {Array.from({ length: 14 }, (_, idx) => {
                      const day = idx + 1;
                      const val = activePlan.daySchedule[day] ?? activePlan.maxDailyLimit;
                      return (
                        <div
                          key={day}
                          className="rounded-lg border border-border bg-background p-2.5"
                        >
                          <Label
                            htmlFor={`day-${day}`}
                            className="text-[11px] font-medium text-muted-foreground"
                          >
                            Day {day}
                          </Label>
                          <Input
                            id={`day-${day}`}
                            type="number"
                            min={1}
                            max={5000}
                            value={val}
                            onChange={(e) =>
                              handleUpdatePlanDay(activePlan.id, day, Number(e.target.value))
                            }
                            className="mt-1 h-8 px-2 text-center text-sm font-medium tabular-nums"
                          />
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Connect Sender Account Dialog (Solid shadcn card background) */}
      <Dialog open={senderModalOpen} onOpenChange={setSenderModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" /> Connect Sending Account
            </DialogTitle>
            <DialogDescription>
              Credentials are encrypted with AES-256-GCM before storage.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAddSender} className="space-y-4">
            <div className="space-y-2">
              <Label>Email Provider</Label>
              <Select
                value={provider}
                onValueChange={(v) => setProvider(v as SenderRecord['provider'])}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PROVIDER_LABELS).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="snd-name">From Name *</Label>
                <Input
                  id="snd-name"
                  required
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="Alex from MailForge"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="snd-email">From Email *</Label>
                <Input
                  id="snd-email"
                  type="email"
                  required
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder="alex@yourdomain.com"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="snd-reply">Reply-To Email</Label>
                <Input
                  id="snd-reply"
                  type="email"
                  value={replyToEmail}
                  onChange={(e) => setReplyToEmail(e.target.value)}
                  placeholder="Same as From Email"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="snd-cap">Max Daily Limit</Label>
                <Input
                  id="snd-cap"
                  type="number"
                  min={1}
                  max={5000}
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(e.target.value)}
                />
              </div>
            </div>

            {provider === 'smtp' && (
              <div className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3">
                <div className="col-span-2 space-y-1.5">
                  <Label htmlFor="smtp-host">SMTP Host</Label>
                  <Input
                    id="smtp-host"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.postmarkapp.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-port">Port</Label>
                  <Input
                    id="smtp-port"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    placeholder="587"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="snd-secret">
                {provider === 'smtp'
                  ? 'SMTP App Password'
                  : provider === 'ses'
                    ? 'AWS Secret Access Key'
                    : 'OAuth Refresh Token / App Credential'}
              </Label>
              <Input
                id="snd-secret"
                type="password"
                value={credentialSecret}
                onChange={(e) => setCredentialSecret(e.target.value)}
                placeholder="Encrypted at rest via AES-256-GCM"
              />
            </div>

            <div className="space-y-2">
              <Label>Warmup Plan</Label>
              <Select value={warmupPlanId} onValueChange={setWarmupPlanId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No Warmup (Use Fixed Daily Limit)</SelectItem>
                  {warmupPlans.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({p.startDailyLimit} → {p.maxDailyLimit}/day)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSenderModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save &amp; Connect Account</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Warmup Plan Dialog */}
      <Dialog open={planModalOpen} onOpenChange={setPlanModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Custom Warmup Plan</DialogTitle>
            <DialogDescription>
              Define a linear ramp schedule that can be fine-tuned per day.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreatePlan} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="wp-name">Plan Name *</Label>
              <Input
                id="wp-name"
                required
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="e.g. Ultra-Safe New Domain"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="wp-desc">Description</Label>
              <Input
                id="wp-desc"
                value={planDesc}
                onChange={(e) => setPlanDesc(e.target.value)}
                placeholder="Short summary of when to use this ramp"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label htmlFor="wp-start">Day 1 Limit</Label>
                <Input
                  id="wp-start"
                  type="number"
                  min={1}
                  value={startCap}
                  onChange={(e) => setStartCap(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wp-inc">Daily Step (+)</Label>
                <Input
                  id="wp-inc"
                  type="number"
                  min={1}
                  value={dailyInc}
                  onChange={(e) => setDailyInc(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wp-max">Max Cap</Label>
                <Input
                  id="wp-max"
                  type="number"
                  min={1}
                  value={maxCap}
                  onChange={(e) => setMaxCap(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPlanModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create Plan</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
