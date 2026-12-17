import { parseCsvRecords } from '../../../../packages/shared/src/csv';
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
  mapWarmupPlan,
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
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpUser, setSmtpUser] = useState('');
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState('993');
  const [region, setRegion] = useState('ap-southeast-2');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [saveError, setSaveError] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [credentialSecret, setCredentialSecret] = useState('');
  const [savingSender, setSavingSender] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<Record<string, string>>({});

  const [tab,setTab]=useState('accounts');
  const [assigning,setAssigning]=useState(false);
  const [chosen,choose]=useState<string[]>([]);
  const [searchSender,searchFor]=useState('');
  const [pending,setPending]=useState(false);
  const [notice,notify]=useState('');
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planName, setPlanName] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [startCap, setStartCap] = useState('5');
  const [dailyInc, setDailyInc] = useState('5');
  const [maxCap, setMaxCap] = useState('60');

  const [activePlanId, setActivePlanId] = useState<string>(warmupPlans[0]?.id ?? '');
  const activePlan = warmupPlans.find((p) => p.id === activePlanId) ?? warmupPlans[0];

  const [senderFile, setSenderFile] = useState<File | null>(null);
  const importing = connectionMode === 'smtp' && !!senderFile;

  const handleAddSender = async (e: React.FormEvent) => {
    e.preventDefault();
    const provider: SenderRecord['provider'] =
      connectionMode === 'gmail_app_password'
        ? 'smtp'
        : connectionMode === 'gmail_oauth'
          ? 'gmail'
          : connectionMode;

    setSavingSender(true);

    setSaveError('');
    let saved = 0;
    try {
      const rows: Array<Record<string,string>> = importing && senderFile
        ? parseCsvRecords(await senderFile.text()).rows
        : [{ email: fromEmail, name: fromName, password: credentialSecret }];
      if (!rows.length || rows.length > 500 || rows.some(row =>
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email?.trim()) || !row.password)) {
        setSaveError('Enter a valid email and password for each account. Use 1 to 500 rows per CSV.');
        return;
      }
      const existing = new Set(senders.map(sender => sender.fromEmail.toLowerCase()));
      for (const row of rows) {
        const cleanedEmail = row.email.trim().toLowerCase();
        if (importing && existing.has(cleanedEmail)) continue;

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
                      host: smtpHost.trim().toLowerCase(),
                      port: Number(smtpPort) || 587,
                      secure: Number(smtpPort) === 465,
                      user: (importing ? row.username?.trim() : smtpUser.trim()) || cleanedEmail,
                      pass: row.password,
                      imapHost: imapHost.trim() || undefined,
                      imapPort: Number(imapPort) || 993,
                    }
                  : connectionMode === 'ses'
                    ? { region: region.trim(), accessKeyId: accessKeyId.trim(), secretAccessKey: credentialSecret }
                    : { accessToken: credentialSecret };

            const res = await apiFetch<{ id: string }>('/senders', {
              method: 'POST',
              body: JSON.stringify({
                provider,
                fromName: row.name?.trim() || cleanedEmail.split('@')[0],
                fromEmail: cleanedEmail,
                replyToEmail: ((importing ? '' : replyToEmail.trim()) || cleanedEmail).toLowerCase(),
                dailyLimit: Math.max(1, Number(dailyLimit) || 50),
                warmupEnabled: warmupPlanId !== 'none',
                warmupPlanId: warmupPlanId === 'none' ? undefined : warmupPlanId,
                credentials,
              }),
            });
            if (!res?.id) throw new Error();
        const created: SenderRecord = {
          id: res.id,
          provider,
          fromName: row.name?.trim() || cleanedEmail.split('@')[0],
          fromEmail: cleanedEmail,
          replyToEmail: ((importing ? '' : replyToEmail.trim()) || cleanedEmail).toLowerCase(),
          dailyLimit: Math.max(1, Number(dailyLimit) || 50),
          sentToday: 0,
          warmupEnabled: warmupPlanId !== 'none',
          warmupDay: 1,
          warmupPlanId: warmupPlanId === 'none' ? null : warmupPlanId,
          spfOk: false,
          dmarcOk: false,
          isActive: true,
        };

        setSenders((prev) => [created, ...prev]);
        existing.add(cleanedEmail);
        saved++;
      }
      if (!saved) {
        setSaveError('All addresses in this file are already connected.');
        return;
      }
    } catch {
      setSaveError(`Saved ${saved} accounts. Check the remaining addresses and API connection, then retry.`);
      return;
    } finally {
      setSavingSender(false);
    }
    setSenderFile(null);
    setFromName('');
    setFromEmail('');
    setReplyToEmail('');
    setCredentialSecret(''); setSmtpUser(''); setImapHost(''); setSmtpHost(''); setAccessKeyId('');
    setSavingSender(false);
    setSenderModalOpen(false);
  };

  const [batch, setBatch] = useState('');
  const [summary, setSummary] = useState('');
  const busy = !!batch || !!verifyingId;

  async function handleVerifySender(sender: SenderRecord) {
    setVerifyingId(sender.id);
    try {
      const result = await apiFetch<SenderVerification>(`/senders/${sender.id}/verify`, {method:'POST'});
      const {hasSpf,hasDmarc} = result.dns;
      setSenders(prev => prev.map(s => s.id === sender.id ? {...s,spfOk:hasSpf,dmarcOk:hasDmarc} : s));
      const label = result.connection.ok
        ? 'Connected · SPF ' + (hasSpf ? 'found' : 'missing') + ' · DMARC ' + (hasDmarc ? 'found' : 'missing')
        : 'Connection failed. Check the provider settings.';
      setVerifyMessage(prev => ({...prev,[sender.id]:label}));
      return result.connection.ok;
    } catch {
      setVerifyMessage(prev => ({...prev,[sender.id]:'Verification failed. Retry this account.'}));
      return false;
    } finally { setVerifyingId(null); }
  }

  async function handleToggleSender(id:string, isActive:boolean) {
    try {
      await apiFetch('/senders/'+id,{method:'PATCH',body:JSON.stringify({isActive})});
      setSenders(prev => prev.map(s => s.id === id ? {...s,isActive} : s));
      setVerifyMessage(prev => ({...prev,[id]:isActive ? 'Enabled' : 'Paused'}));
      return true;
    } catch {
      setVerifyMessage(prev => ({...prev,[id]:'Could not save the change. Retry this account.'}));
      return false;
    }
  }

  async function runBatch(enable:boolean) {
    const targets = senders.filter(s => !enable || !s.isActive);
    if (enable && !window.confirm('Enable '+targets.length+' paused senders? Running campaigns and inbox sync can start using them. Warmup settings and daily limits stay unchanged.')) return;
    setSummary('');
    let passed = 0;
    try {
      for (const [i,sender] of targets.entries()) {
        setBatch((enable ? 'Enabling ' : 'Verifying ')+(i+1)+' of '+targets.length);
        if (await (enable ? handleToggleSender(sender.id,true) : handleVerifySender(sender))) passed++;
      }
      setSummary(passed+' of '+targets.length+(enable ? ' enabled' : ' connected')+(passed<targets.length ? ' · Review failed accounts below.' : '.'));
    } finally { setBatch(''); }
  }

  const handleDeleteSender = async (id: string) => {
    if (!window.confirm('Remove this sending account? This cannot be undone.')) return;
    try {
      await apiFetch(`/senders/${id}`, { method: 'DELETE' });
      setSenders((prev) => prev.filter((s) => s.id !== id));
    } catch {
      // Keep the sender visible if deletion fails.
    }
  };

  function manageSenders(planId:string) {
    setActivePlanId(planId);
    choose(senders.filter(s=>s.warmupPlanId===planId && s.warmupEnabled).map(s=>s.id));
    notify(''); searchFor(''); setAssigning(true);
  }

  async function saveAssignments() {
    if(!activePlan || pending)return;
    setPending(true); notify('');
    let failures=0;
    for(const sender of senders){
      const enabled=chosen.includes(sender.id);
      if(enabled===(sender.warmupPlanId===activePlan.id && sender.warmupEnabled))continue;
      const patch={warmupPlanId:enabled?activePlan.id:null,warmupEnabled:enabled};
      try {
        await apiFetch('/senders/'+sender.id,{method:'PATCH',body:JSON.stringify(patch)});
        setSenders(prev=>prev.map(s=>s.id===sender.id?{...s,...patch,warmupDay:enabled?1:s.warmupDay}:s));
      } catch { failures++; }
    }
    setPending(false);
    if(failures)notify(failures+' changes failed. Retry to save the remaining changes.');
    else {setAssigning(false); notify('Sender assignments saved.');}
  }

  async function saveSchedule(){
    if(!activePlan)return;
    setPending(true); notify('');
    try {
      const customSchedule=Object.entries(activePlan.daySchedule).map(([day,maxSends])=>({day:Number(day),maxSends}));
      await apiFetch('/warmup-plans/'+activePlan.id,{method:'PATCH',body:JSON.stringify({customSchedule})});
      notify('Schedule saved.');
    } catch {notify('Could not save schedule. Check the daily caps and try again.');}
    finally {setPending(false);}
  }

  const handleUpdatePlanDay = (planId: string, day: number, raw: string) => {
    notify("Unsaved schedule changes");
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
      const created: WarmupPlanRecord = mapWarmupPlan({
        ...apiPlan,
        description: planDesc.trim() || undefined,
        daySchedule,
      });
      setWarmupPlans((prev) => [...prev, created]);
      setTab('warmup'); manageSenders(created.id);
      setPlanName('');
      setPlanDesc('');
      setPlanModalOpen(false);
    } catch {
      notify('Could not create this plan. Check its name and limits.');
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

      <Tabs value={tab} onValueChange={setTab} className="space-y-5">
        <TabsList className="grid h-auto w-full max-w-md grid-cols-2">
          <TabsTrigger value="accounts">
            <Mail className="h-3.5 w-3.5" /> Senders ({senders.length})
          </TabsTrigger>
          <TabsTrigger value="warmup">
            <Flame className="h-3.5 w-3.5" /> Warmup Plans ({warmupPlans.length})
          </TabsTrigger>
        </TabsList>

        {/* Sending Accounts Tab */}
        <TabsContent value="accounts" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
            <div className="mr-auto text-sm"><strong>{senders.filter(s=>s.isActive).length} enabled</strong> · {senders.filter(s=>!s.isActive).length} paused
              <p role="status" className="text-xs text-muted-foreground">{batch || summary || 'Verification checks connections without sending email.'}</p>
            </div>
            <Button variant="outline" disabled={busy || !senders.length || !apiConnected} onClick={()=>void runBatch(false)}>Verify all</Button>
            <Button disabled={busy || !senders.some(s=>!s.isActive) || !apiConnected} onClick={()=>void runBatch(true)}>Enable all</Button>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {senders.map((sender) => {
              const plan = warmupPlans.find((p) => p.id === sender.warmupPlanId);
              const effectiveCap = getSenderEffectiveCap(sender, warmupPlans);
              const usagePct = Math.min(100, Math.round((sender.sentToday / effectiveCap) * 100));
              const quotaFull = sender.sentToday >= effectiveCap;

              return (
                <Card key={sender.id}>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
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
                          disabled={busy}
                          onClick={() => handleVerifySender(sender)}
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${verifyingId === sender.id ? 'animate-spin' : ''}`}
                          />
                          Verify
                        </Button>
                        <Switch
                          checked={sender.isActive}
                          disabled={busy}
                          onCheckedChange={async v => {setBatch('Saving sender…'); try {await handleToggleSender(sender.id,v);} finally {setBatch('');}}}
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
                          const value = window.prompt('Rolling 24-hour sending limit', String(sender.dailyLimit));
                          if (value === null) return;
                          const limit = Number(value);
                          if (!Number.isInteger(limit) || limit < 1 || limit > 100000) { window.alert('Enter a whole number from 1 to 100000'); return; }
                          try { await apiFetch(`/senders/${sender.id}`, {method: 'PATCH', body: JSON.stringify({dailyLimit: limit})}); setSenders(prev => prev.map(s => s.id === sender.id ? {...s, dailyLimit: limit} : s)); }
                          catch { window.alert('Could not save sending limit'); }
                        }}>Edit daily limit</Button>
                        {sender.quota?.nextSendAt && (
                          <p>Next slot {new Date(sender.quota.nextSendAt).toLocaleString()}</p>
                        )}
                        {sender.warmupEnabled && plan
                          ? `Warmup Day ${sender.warmupDay} · ${plan.name}`
                          : `Fixed cap (${sender.dailyLimit} per 24 hours)`}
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
                const assignedCount = senders.filter((s) => s.warmupPlanId === plan.id && s.warmupEnabled).length;
                return (
                  <Card
                    key={plan.id}
                    onClick={() => {setActivePlanId(plan.id);notify('');}}
                    className={`cursor-pointer transition-all ${
                      isSelected
                        ? 'border-foreground bg-accent/40 ring-1 ring-foreground/20'
                        : 'hover:border-muted-foreground/50'
                    }`}
                  >
                    <CardHeader className="space-y-2 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-sm font-semibold"><button type="button" aria-pressed={isSelected} className="break-all text-left underline-offset-4 hover:underline">{plan.name}</button></CardTitle>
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
              <Card className="min-w-0 lg:col-span-8">
                <CardHeader className="space-y-1.5 p-6 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-lg">{activePlan.name}</CardTitle>
                      <CardDescription className="mt-1">
                        Click any day box to enter a numeric daily send cap (digits only).
                      </CardDescription>
                    </div>
                    <Button disabled={pending} onClick={()=>manageSenders(activePlan.id)}>Manage senders</Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {senders.filter(s=>s.warmupEnabled && s.warmupPlanId===activePlan.id).map(s=>
                      <span key={s.id} className="break-all rounded-md bg-muted px-2 py-1 text-xs">{s.fromEmail} · {s.isActive?'Day '+s.warmupDay:'Paused'}</span>)}
                  </div>
                  {!assigning && notice && <p role="status" className="text-sm">{notice}</p>}
                </CardHeader>

                <CardContent className="space-y-8 p-6 pt-2">
                  {/* Visual Bar Chart */}
                  <div className="rounded-xl border border-border bg-muted/30 p-5">
                    <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
                      <span>Daily Volume Progression</span>
                      <span>Peak: {maxDayValue} emails/day</span>
                    </div>
                    <div className="flex h-40 overflow-x-auto items-end gap-2.5 pt-2">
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
                      Daily caps · 14 days
                    </div>
                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 xl:grid-cols-7">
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
                  <Button disabled={pending} onClick={saveSchedule}>Save schedule</Button>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={assigning} onOpenChange={open=>{if(!pending){setAssigning(open);notify('');}}}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Manage senders · {activePlan?.name}</DialogTitle>
            <DialogDescription>New assignments start on day 1 and replace any previous plan. Paused accounts stay paused. Unchecking removes the warmup cap.</DialogDescription>
          </DialogHeader>
          <Input type="search" aria-label="Search senders" placeholder="Search name or email" value={searchSender} onChange={e=>searchFor(e.target.value)}/>
          <fieldset disabled={pending} className="max-h-[40dvh] min-w-0 divide-y overflow-y-auto overscroll-contain">
            <legend className="py-2 text-sm font-medium">{chosen.length} selected</legend>
            {senders.filter(s=>(s.fromName+' '+s.fromEmail).toLowerCase().includes(searchSender.trim().toLowerCase())).map(s=>
              <label key={s.id} className="flex cursor-pointer items-center gap-3 py-3 text-sm">
                <input type="checkbox" className="size-4 shrink-0" checked={chosen.includes(s.id)} onChange={e=>choose(e.target.checked?[...chosen,s.id]:chosen.filter(id=>id!==s.id))}/>
                <span className="min-w-0 break-all">{s.fromEmail}<small className="block text-muted-foreground">{s.isActive?'Active':'Paused'} · {warmupPlans.find(p=>p.id===s.warmupPlanId)?.name ?? 'No plan'}</small></span>
              </label>)}
          </fieldset>
          {!senders.length && <Button onClick={()=>{setAssigning(false);setSenderModalOpen(true);setWarmupPlanId(activePlanId);}}>Connect sender</Button>}
          {notice && <p role="alert">{notice}</p>}
          <DialogFooter>
            <Button disabled={pending} variant="outline" onClick={()=>setAssigning(false)}>Cancel</Button>
            <Button disabled={pending || !senders.length} onClick={saveAssignments}>{pending?'Saving…':'Save assignments'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Connect Sender Account Dialog */}
      <Dialog open={senderModalOpen} onOpenChange={open => { if (!savingSender) { setSenderModalOpen(open); setSenderFile(null); setCredentialSecret(''); setSaveError(''); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto max-w-xl">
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
                onValueChange={(v) => {setSenderFile(null); setConnectionMode(v as ConnectionMode); setCredentialSecret('');}}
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
                  id="snd-name" disabled={importing}
                  required
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="Lakshya Kumar"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="snd-email">From Email *</Label>
                <Input
                  id="snd-email" disabled={importing}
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
                  id="snd-reply" disabled={importing}
                  type="email"
                  value={replyToEmail}
                  onChange={(e) => setReplyToEmail(e.target.value)}
                  placeholder="Same as From Email"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="snd-cap">Rolling 24-hour limit</Label>
                <Input
                  id="snd-cap"
                  type="text"
                  inputMode="numeric"
                  value={dailyLimit}
                  onChange={(e) => setDailyLimit(sanitizeDigits(e.target.value))}
                />
                <div className="flex gap-2">
                  {[5, 10, 15].map(limit => (
                    <Button key={limit} type="button" size="sm"
                      variant={dailyLimit === String(limit) ? 'default' : 'outline'}
                      onClick={() => setDailyLimit(String(limit))}>{limit}</Button>
                  ))}
                </div>
              </div>
            </div>

            {connectionMode === 'smtp' && (
              <div className="space-y-1">
                <Label htmlFor="sender-csv">Optional mailbox CSV</Label>
                <Input id="sender-csv" type="file" accept=".csv" onChange={e=>setSenderFile(e.target.files?.[0] ?? null)} />
                <p className="text-xs text-muted-foreground">Columns: email,password,username,name. Only email and password are required. Use one trusted provider per file. All rows share the server settings and per-account limit below. Existing addresses are skipped. Protect the file and delete it after import.</p>
              </div>
            )}
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            {connectionMode === 'ses' && <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">AWS region<Input required value={region} onChange={e=>setRegion(e.target.value)} /></label>
              <label className="text-sm">Access key ID<Input required value={accessKeyId} onChange={e=>setAccessKeyId(e.target.value)} /></label>
            </div>}
            {connectionMode === 'smtp' && <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm sm:col-span-3">SMTP username<Input disabled={importing} value={smtpUser} placeholder="Defaults to From Email" onChange={e=>setSmtpUser(e.target.value)} /></label>
              <label className="text-sm sm:col-span-2">IMAP host for replies<Input value={imapHost} placeholder="imap.example.com" onChange={e=>setImapHost(e.target.value)} /></label>
              <label className="text-sm">IMAP TLS port<Input type="number" min={1} max={65535} required={!!imapHost} value={imapPort} onChange={e=>setImapPort(e.target.value)} /></label>
              <p className="text-xs text-muted-foreground sm:col-span-3">IMAP uses the SMTP login. Leave the host blank for send-only relays. Gmail uses imap.gmail.com automatically.</p>
            </div>}
            {connectionMode === 'smtp' && (
              <div className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3">
                <div className="col-span-2 space-y-1.5">
                  <Label htmlFor="smtp-host">SMTP Host</Label>
                  <Input
                    id="smtp-host" required pattern="[^\s]+"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.postmarkapp.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-port">Port</Label>
                  <Input
                    id="smtp-port" required pattern="[0-9]{1,5}"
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
                      : 'OAuth access token (expires)'}
              </Label>
              <Input
                id="snd-secret" disabled={importing} required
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
                {savingSender ? 'Connecting...' : importing ? 'Import SMTP accounts' : 'Save & Connect Account'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Warmup Plan Dialog */}
      <Dialog open={planModalOpen} onOpenChange={setPlanModalOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Custom Warmup Plan</DialogTitle>
            <DialogDescription>
              Define a linear ramp schedule that can be fine-tuned per day.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreatePlan} className="space-y-4">
            {notice && <p role="status">{notice}</p>}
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
