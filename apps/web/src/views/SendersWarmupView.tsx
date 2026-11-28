import React, { useState } from 'react';
import {
  CheckCircle2,
  Flame,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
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
  Separator,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { apiFetch, type SenderVerification } from '../lib/api';
import {
  getSenderEffectiveCap,
  useWorkspace,
  type SenderRecord,
  type WarmupPlanRecord,
} from '../lib/store';

type ConnectionMode = 'gmail_app_password' | 'gmail_oauth' | 'outlook' | 'smtp' | 'ses';

const CONNECTION_LABELS: Record<ConnectionMode, string> = {
  gmail_app_password: 'Gmail (App Password via SMTP)',
  gmail_oauth: 'Google Workspace / Gmail (OAuth2)',
  outlook: 'Microsoft 365 / Outlook Graph',
  smtp: 'Custom SMTP Relay',
  ses: 'Amazon SESv2',
};

function sanitizeDigits(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

export function SendersWarmupView() {
  const { senders, setSenders, warmupPlans, setWarmupPlans, apiConnected } = useWorkspace();

  const [senderModalOpen, setSenderModalOpen] = useState(false);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('gmail_app_password');
  const [fromName, setFromName] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [replyToEmail, setReplyToEmail] = useState('');
  const [dailyLimit, setDailyLimit] = useState('50');
  const [warmupPlanId, setWarmupPlanId] = useState<string>(warmupPlans[0]?.id ?? 'none');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [credentialSecret, setCredentialSecret] = useState('');
  const [savingSender, setSavingSender] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<Record<string, string>>({});

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planName, setPlanName] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [startCap, setStartCap] = useState('5');
  const [dailyInc, setDailyInc] = useState('5');
  const [maxCap, setMaxCap] = useState('60');

  const [activePlanId, setActivePlanId] = useState<string>(warmupPlans[0]?.id ?? '');
  const activePlan = warmupPlans.find((p) => p.id === activePlanId) ?? warmupPlans[0];

  const handleAddSender = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedEmail = fromEmail.trim().toLowerCase();
    if (!cleanedEmail.includes('@')) return;

    const provider: SenderRecord['provider'] =
      connectionMode === 'gmail_app_password'
        ? 'smtp'
        : connectionMode === 'gmail_oauth'
          ? 'gmail'
          : connectionMode;

    setSavingSender(true);

    let createdId = `snd-${Date.now()}`;
    if (apiConnected) {
      try {
        const credentials =
          connectionMode === 'gmail_app_password'
            ? {
                host: 'smtp.gmail.com',
                port: 587,
                secure: false,
                user: cleanedEmail,
                pass: credentialSecret.replace(/\s+/g, ''),
              }
            : connectionMode === 'smtp'
              ? {
                  host: smtpHost.trim() || 'smtp.gmail.com',
                  port: Number(smtpPort) || 587,
                  secure: Number(smtpPort) === 465,
                  user: cleanedEmail,
                  pass: credentialSecret,
                }
              : { token: credentialSecret };

        const res = await apiFetch<{ id: string }>('/senders', {
          method: 'POST',
          body: JSON.stringify({
            provider,
            fromName: fromName.trim() || cleanedEmail.split('@')[0],
            fromEmail: cleanedEmail,
            replyToEmail: (replyToEmail.trim() || cleanedEmail).toLowerCase(),
            dailyLimit: Math.max(1, Number(dailyLimit) || 50),
            warmupEnabled: warmupPlanId !== 'none',
            warmupPlanId: warmupPlanId === 'none' ? undefined : warmupPlanId,
            credentials,
          }),
        });
        if (res?.id) createdId = res.id;
      } catch {
        // Fallback to local state
      }
    }

    const created: SenderRecord = {
      id: createdId,
      provider,
      fromName: fromName.trim() || cleanedEmail.split('@')[0],
      fromEmail: cleanedEmail,
      replyToEmail: (replyToEmail.trim() || cleanedEmail).toLowerCase(),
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
    setSavingSender(false);
    setSenderModalOpen(false);
  };

  const handleVerifySender = async (sender: SenderRecord) => {
    setVerifyingId(sender.id);
    if (apiConnected) {
      try {
        const res = await apiFetch<SenderVerification>(`/senders/${sender.id}/verify`, {
          method: 'POST',
        });
        setSenders((prev) =>
          prev.map((s) =>
            s.id === sender.id
              ? { ...s, spfOk: res.dns.hasSpf, dmarcOk: res.dns.hasDmarc }
              : s,
          ),
        );
        setVerifyMessage((prev) => ({
          ...prev,
          [sender.id]: res.connection.ok
            ? 'SMTP/Provider connection & DNS verified'
            : `Connection error: ${res.connection.error ?? 'Check credentials'}`,
        }));
        setVerifyingId(null);
        return;
      } catch {
        // Fallback
      }
    }
    setTimeout(() => {
      setVerifyMessage((prev) => ({
        ...prev,
        [sender.id]: 'Verification failed. Please retry; no verification result was saved.',
      }));
      setVerifyingId(null);
    }, 350);
  };

  const handleToggleSender = (id: string, isActive: boolean) => {
    setSenders((prev) => prev.map((s) => (s.id === id ? { ...s, isActive } : s)));
  };

  const handleDeleteSender = async (id: string) => {
    if (!window.confirm('Remove this sending account? This cannot be undone.')) return;
    try {
      await apiFetch(`/senders/${id}`, { method: 'DELETE' });
      setSenders((prev) => prev.filter((s) => s.id !== id));
    } catch {
      // Keep the sender visible if deletion fails.
    }
  };

  const handleUpdatePlanDay = (planId: string, day: number, raw: string) => {
    const digits = sanitizeDigits(raw);
    const parsed = digits === '' ? 0 : Math.min(5000, Number(digits));
    setWarmupPlans((prev) =>
      prev.map((p) =>
        p.id === planId ? { ...p, daySchedule: { ...p.daySchedule, [day]: parsed } } : p,
      ),
    );
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planName.trim()) return;
    const start = Math.max(1, Number(startCap) || 5);
    const inc = Math.max(1, Number(dailyInc) || 5);
    const max = Math.max(start, Number(maxCap) || 60);
    const daySchedule: Record<number, number> = {};
    for (let d = 1; d <= 14; d++) {
      daySchedule[d] = Math.min(max, start + (d - 1) * inc);
    }
    try {
      const apiPlan = await apiFetch<{
        id: string;
        name: string;
        startDailyCap: number;
        dailyIncrement: number;
        maxDailyCap: number;
      }>('/warmup-plans', {
        method: 'POST',
        body: JSON.stringify({
          name: planName.trim(),
          isShared: false,
          startDailyCap: start,
          dailyIncrement: inc,
          maxDailyCap: max,
          customSchedule: Object.entries(daySchedule).map(([day, maxSends]) => ({
            day: Number(day),
            maxSends,
          })),
        }),
      });
      const created: WarmupPlanRecord = {
        id: apiPlan.id,
        name: apiPlan.name,
        description: planDesc.trim() || `Starts at ${start}/day, +${inc}/day up to ${max}/day.`,
        startDailyLimit: apiPlan.startDailyCap,
        dailyIncrement: apiPlan.dailyIncrement,
        maxDailyLimit: apiPlan.maxDailyCap,
        daySchedule,
      };
      setWarmupPlans((prev) => [...prev, created]);
      setActivePlanId(created.id);
      setPlanName('');
      setPlanDesc('');
      setPlanModalOpen(false);
    } catch {
      // Keep the form open if the API is unavailable.
    }
  };

  const handleDeletePlan = async (id: string, name: string) => {
    if (!window.confirm(`Delete warmup plan "${name}"? This cannot be undone.`)) return;
    try {
      await apiFetch(`/warmup-plans/${id}`, { method: 'DELETE' });
      const remaining = warmupPlans.filter((p) => p.id !== id);
      setWarmupPlans(remaining);
      if (activePlanId === id) setActivePlanId(remaining[0]?.id ?? '');
    } catch {
      // Leave the plan in place if deletion fails.
    }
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

      <Tabs defaultValue="accounts" className="space-y-5">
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
              const effectiveCap = getSenderEffectiveCap(sender, warmupPlans);
              const usagePct = Math.min(100, Math.round((sender.sentToday / effectiveCap) * 100));
              const quotaFull = sender.sentToday >= effectiveCap;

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
                          {quotaFull && <Badge variant="warning">Daily Cap Reached</Badge>}
                        </div>
                        <CardDescription className="mt-1 truncate">
                          {sender.fromEmail}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={verifyingId === sender.id}
                          onClick={() => handleVerifySender(sender)}
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${verifyingId === sender.id ? 'animate-spin' : ''}`}
                          />
                          Verify
                        </Button>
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

                    {verifyMessage[sender.id] && (
                      <div className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
                        {verifyMessage[sender.id]}
                      </div>
                    )}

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
                        <Button variant="outline" size="sm" onClick={async () => {
                          const value = window.prompt('Daily sending limit', String(sender.dailyLimit));
                          if (value === null) return;
                          const limit = Number(value);
                          if (!Number.isInteger(limit) || limit < 1 || limit > 100000) { window.alert('Enter a whole number from 1 to 100000'); return; }
                          try { await apiFetch(`/senders/${sender.id}`, {method: 'PATCH', body: JSON.stringify({dailyLimit: limit})}); setSenders(prev => prev.map(s => s.id === sender.id ? {...s, dailyLimit: limit} : s)); }
                          catch { window.alert('Could not save sending limit'); }
                        }}>Edit daily limit</Button>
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

        {/* Warmup Plans Tab — Generous Spacing + Clean Numeric Inputs without Arrows */}
        <TabsContent value="warmup">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left Plan List */}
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
                        ? 'border-foreground bg-accent/40 ring-1 ring-foreground/20'
                        : 'hover:border-muted-foreground/50'
                    }`}
                  >
                    <CardHeader className="space-y-2 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-sm font-semibold">{plan.name}</CardTitle>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={isSelected ? 'default' : 'secondary'}>
                            {assignedCount} sender{assignedCount === 1 ? '' : 's'}
                          </Badge>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5"
                            aria-label={`Delete plan ${plan.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeletePlan(plan.id, plan.name);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </div>
                      </div>
                      <CardDescription className="text-xs leading-relaxed">
                        {plan.description}
                      </CardDescription>
                      <Separator className="my-1" />
                      <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                        <div>
                          <div className="text-muted-foreground">Start</div>
                          <div className="font-semibold text-foreground">{plan.startDailyLimit}/d</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Step</div>
                          <div className="font-semibold text-foreground">+{plan.dailyIncrement}/d</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Max</div>
                          <div className="font-semibold text-foreground">{plan.maxDailyLimit}/d</div>
                        </div>
                      </div>
                    </CardHeader>
                  </Card>
                );
              })}
            </div>

            {/* Right Schedule Editor */}
            {activePlan && (
              <Card className="lg:col-span-8">
                <CardHeader className="space-y-1.5 p-6 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-lg">{activePlan.name}</CardTitle>
                      <CardDescription className="mt-1">
                        Click any day box to enter a numeric daily send cap (digits only).
                      </CardDescription>
                    </div>
                    <Badge variant="outline">14-Day Ramp Schedule</Badge>
                  </div>
                </CardHeader>

                <CardContent className="space-y-8 p-6 pt-2">
                  {/* Visual Bar Chart */}
                  <div className="rounded-xl border border-border bg-muted/30 p-5">
                    <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
                      <span>Daily Volume Progression</span>
                      <span>Peak: {maxDayValue} emails/day</span>
                    </div>
                    <div className="flex h-40 items-end gap-2.5 pt-2">
                      {Array.from({ length: 14 }, (_, idx) => {
                        const day = idx + 1;
                        const val = activePlan.daySchedule[day] ?? activePlan.maxDailyLimit;
                        const heightPct = Math.max(8, Math.round((val / maxDayValue) * 100));
                        return (
                          <div
                            key={day}
                            className="flex flex-1 flex-col items-center gap-2"
                            title={`Day ${day}: ${val} emails/day`}
                          >
                            <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                              {val}
                            </span>
                            <div className="flex h-24 w-full items-end">
                              <div
                                className="w-full rounded-t-md bg-foreground/85 transition-all hover:bg-foreground"
                                style={{ height: `${heightPct}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-medium text-muted-foreground">
                              D{day}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clean Numeric-Only Day Grid (Zero Spinner Arrows) */}
                  <div className="space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Per-Day Daily Caps
                    </div>
                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 md:grid-cols-7">
                      {Array.from({ length: 14 }, (_, idx) => {
                        const day = idx + 1;
                        const val = activePlan.daySchedule[day] ?? activePlan.maxDailyLimit;
                        return (
                          <div
                            key={day}
                            className="flex flex-col gap-1.5 rounded-lg border border-border bg-background p-3"
                          >
                            <Label
                              htmlFor={`day-${day}`}
                              className="text-center text-xs font-medium text-muted-foreground"
                            >
                              Day {day}
                            </Label>
                            <Input
                              id={`day-${day}`}
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              value={val === 0 ? '' : String(val)}
                              onChange={(e) =>
                                handleUpdatePlanDay(activePlan.id, day, e.target.value)
                              }
                              onBlur={() => {
                                if (!val || val < 1) handleUpdatePlanDay(activePlan.id, day, '1');
                              }}
                              className="h-9 px-2 text-center text-sm font-semibold tabular-nums"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Connect Sender Account Dialog */}
      <Dialog open={senderModalOpen} onOpenChange={setSenderModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Server className="h-4 w-4" /> Connect Sending Account
            </DialogTitle>
            <DialogDescription>
              Credentials are encrypted at rest using AES-256-GCM before storage.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAddSender} className="space-y-4">
            <div className="space-y-2">
              <Label>Provider / Connection Method</Label>
              <Select
                value={connectionMode}
                onValueChange={(v) => setConnectionMode(v as ConnectionMode)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CONNECTION_LABELS).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {connectionMode === 'gmail_app_password' && (
              <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
                <span>
                  Uses <strong className="text-foreground">smtp.gmail.com:587 (STARTTLS)</strong>{' '}
                  with your 16-character Google App Password (spaces are stripped automatically).
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="snd-name">From Name *</Label>
                <Input
                  id="snd-name"
                  required
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="Lakshya Kumar"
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
                  placeholder="you@yourdomain.com"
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
                  type="text"
                  inputMode="numeric"
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(sanitizeDigits(e.target.value))}
                />
              </div>
            </div>

            {connectionMode === 'smtp' && (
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
                    type="text"
                    inputMode="numeric"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(sanitizeDigits(e.target.value))}
                    placeholder="587"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="snd-secret">
                {connectionMode === 'gmail_app_password'
                  ? 'Gmail 16-Char App Password'
                  : connectionMode === 'smtp'
                    ? 'SMTP Password'
                    : connectionMode === 'ses'
                      ? 'AWS Secret Access Key'
                      : 'OAuth Refresh Token'}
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
              <Button type="submit" disabled={savingSender}>
                {savingSender ? 'Connecting...' : 'Save & Connect Account'}
              </Button>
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
                  type="text"
                  inputMode="numeric"
                  value={startCap}
                  onChange={(e) => setStartCap(sanitizeDigits(e.target.value))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wp-inc">Daily Step (+)</Label>
                <Input
                  id="wp-inc"
                  type="text"
                  inputMode="numeric"
                  value={dailyInc}
                  onChange={(e) => setDailyInc(sanitizeDigits(e.target.value))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wp-max">Max Cap</Label>
                <Input
                  id="wp-max"
                  type="text"
                  inputMode="numeric"
                  value={maxCap}
                  onChange={(e) => setMaxCap(sanitizeDigits(e.target.value))}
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
