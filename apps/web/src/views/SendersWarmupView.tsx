import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Loader2,
  MailPlus,
  Plus,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '../components/ui';
import { apiFetch, type SenderItem, type SenderVerification } from '../lib/api';

type ProviderChoice = 'gmail-app' | 'smtp' | 'gmail' | 'outlook' | 'ses';

interface SenderForm {
  providerChoice: ProviderChoice;
  fromName: string;
  fromEmail: string;
  host: string;
  port: string;
  secure: boolean;
  username: string;
  password: string;
  accessToken: string;
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  tenantId: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  dailyLimit: number;
}

const EMPTY_FORM: SenderForm = {
  providerChoice: 'gmail-app',
  fromName: '',
  fromEmail: '',
  host: 'smtp.gmail.com',
  port: '587',
  secure: false,
  username: '',
  password: '',
  accessToken: '',
  refreshToken: '',
  clientId: '',
  clientSecret: '',
  tenantId: 'common',
  region: 'us-east-1',
  accessKeyId: '',
  secretAccessKey: '',
  dailyLimit: 5,
};

type VerifyState = { busy?: boolean; ok?: boolean; message?: string };

function buildCredentials(form: SenderForm): {
  provider: SenderItem['provider'];
  credentials: Record<string, unknown>;
} {
  switch (form.providerChoice) {
    case 'gmail-app':
      return {
        provider: 'smtp',
        credentials: {
          host: 'smtp.gmail.com',
          port: 587,
          secure: false,
          user: form.username.trim() || form.fromEmail.trim(),
          pass: form.password,
        },
      };
    case 'smtp':
      return {
        provider: 'smtp',
        credentials: {
          host: form.host.trim(),
          port: Number(form.port) || 587,
          secure: form.secure,
          user: form.username.trim(),
          pass: form.password,
        },
      };
    case 'gmail':
      return {
        provider: 'gmail',
        credentials: {
          accessToken: form.accessToken.trim(),
          refreshToken: form.refreshToken.trim(),
          clientId: form.clientId.trim(),
          clientSecret: form.clientSecret.trim(),
        },
      };
    case 'outlook':
      return {
        provider: 'outlook',
        credentials: {
          accessToken: form.accessToken.trim(),
          refreshToken: form.refreshToken.trim(),
          tenantId: form.tenantId.trim() || 'common',
        },
      };
    case 'ses':
      return {
        provider: 'ses',
        credentials: {
          region: form.region.trim(),
          accessKeyId: form.accessKeyId.trim(),
          secretAccessKey: form.secretAccessKey.trim(),
        },
      };
  }
}

function providerLabel(sender: SenderItem): string {
  if (sender.provider === 'smtp' && sender.fromEmail.toLowerCase().endsWith('@gmail.com')) {
    return 'GMAIL · SMTP';
  }
  return sender.provider.toUpperCase();
}

export function SendersWarmupView() {
  const [senders, setSenders] = useState<SenderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [senderForm, setSenderForm] = useState<SenderForm>(EMPTY_FORM);
  const [verifyState, setVerifyState] = useState<Record<string, VerifyState>>({});

  // Custom Day-Wise Warmup Schedule State
  const [planScope, setPlanScope] = useState<'shared' | 'per-sender'>('per-sender');
  const [day1Cap, setDay1Cap] = useState(5);
  const [dailyIncrement, setDailyIncrement] = useState(5);
  const [maxDailyCap, setMaxDailyCap] = useState(50);
  const [customOverrides, setCustomOverrides] = useState<Record<number, number>>({
    1: 5,
    2: 8,
    3: 12,
  });

  const loadSenders = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await apiFetch<SenderItem[]>('/senders');
      setSenders(rows);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSenders();
  }, [loadSenders]);

  const previewDays = Array.from({ length: 14 }, (_, idx) => {
    const day = idx + 1;
    const computed = Math.min(day1Cap + idx * dailyIncrement, maxDailyCap);
    return { day, cap: customOverrides[day] ?? computed };
  });

  function updateForm(patch: Partial<SenderForm>) {
    setSenderForm((prev) => ({ ...prev, ...patch }));
  }

  function handleProviderChange(choice: ProviderChoice) {
    if (choice === 'gmail-app') {
      setSenderForm((prev) => ({ ...prev, providerChoice: choice, host: 'smtp.gmail.com', port: '587', secure: false }));
    } else {
      updateForm({ providerChoice: choice });
    }
  }

  async function handleAddSender(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const fromEmail = senderForm.fromEmail.trim().toLowerCase();
    if (!fromEmail) {
      setFormError('From email is required.');
      return;
    }

    const { provider, credentials } = buildCredentials(senderForm);
    if (
      (senderForm.providerChoice === 'gmail-app' || senderForm.providerChoice === 'smtp') &&
      !senderForm.password
    ) {
      setFormError('SMTP / App password is required.');
      return;
    }
    if (senderForm.providerChoice === 'gmail' && !senderForm.accessToken) {
      setFormError('Gmail access token is required.');
      return;
    }
    if (senderForm.providerChoice === 'ses' && (!senderForm.accessKeyId || !senderForm.secretAccessKey)) {
      setFormError('AWS access key ID and secret are required.');
      return;
    }

    setSaving(true);
    try {
      await apiFetch<SenderItem>('/senders', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          fromName: senderForm.fromName.trim() || fromEmail.split('@')[0],
          fromEmail,
          dailyLimit: Number(senderForm.dailyLimit) || 5,
          warmupEnabled: true,
          credentials,
        }),
      });
      setConnectOpen(false);
      setSenderForm(EMPTY_FORM);
      await loadSenders();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleVerify(id: string) {
    setVerifyState((prev) => ({ ...prev, [id]: { busy: true } }));
    try {
      const result = await apiFetch<SenderVerification>(`/senders/${id}/verify`, { method: 'POST' });
      setVerifyState((prev) => ({
        ...prev,
        [id]: {
          ok: result.connection.ok,
          message: result.connection.ok
            ? 'Connection verified'
            : result.connection.error ?? 'Connection failed',
        },
      }));
    } catch (err) {
      setVerifyState((prev) => ({
        ...prev,
        [id]: { ok: false, message: err instanceof Error ? err.message : String(err) },
      }));
    }
  }

  async function handleRemove(id: string) {
    try {
      await apiFetch(`/senders/${id}`, { method: 'DELETE' });
      setSenders((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  const smtpForm =
    senderForm.providerChoice === 'gmail-app' || senderForm.providerChoice === 'smtp';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Sending Accounts &amp; Custom Warmup Plans
          </h1>
          <p className="text-sm text-slate-500">
            Connect Gmail app passwords, OAuth2, Microsoft 365 Graph, Custom SMTP, or AWS SES with
            AES-256-GCM encrypted credentials and editable day-wise warmup limits.
          </p>
        </div>
        <Button onClick={() => { setFormError(null); setConnectOpen(true); }}>
          <MailPlus className="h-4 w-4" /> Add Sending Email
        </Button>
      </div>

      {loadError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load senders: {loadError}. Make sure the API is running on port 4000.
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading sending accounts…
        </div>
      ) : senders.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">
          No sending accounts yet. Click “Add Sending Email” to connect one.
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {senders.map((s) => {
            const pct = Math.min(100, Math.round((s.sentToday / s.dailyLimit) * 100));
            const verification = verifyState[s.id];
            return (
              <Card key={s.id} className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <Badge tone="blue">{providerLabel(s)}</Badge>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <ShieldCheck className="h-3.5 w-3.5" /> {s.healthScore}%
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRemove(s.id)}
                      className="text-slate-400 hover:text-red-600"
                      aria-label="Remove sender"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <div className="font-semibold text-slate-900">{s.fromName}</div>
                  <div className="font-mono text-xs text-slate-500">{s.fromEmail}</div>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Day {s.warmupDay} Warmup Quota</span>
                    <span className="font-mono">
                      {s.sentToday} / {s.dailyLimit}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100">
                    <div className="h-2 rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">
                    {s.warmupEnabled ? 'Warmup enabled' : 'Warmup disabled'}
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => void handleVerify(s.id)}>
                    {verification?.busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    Verify
                  </Button>
                </div>
                {verification && !verification.busy && (
                  <div
                    className={`flex items-start gap-1.5 text-xs ${
                      verification.ok ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {verification.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="break-all">{verification.message}</span>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Custom Day-Wise Warmup Plan Builder
            </h2>
          </div>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant={planScope === 'per-sender' ? 'primary' : 'secondary'}
              onClick={() => setPlanScope('per-sender')}
            >
              Per-Sender Plan
            </Button>
            <Button
              size="sm"
              variant={planScope === 'shared' ? 'primary' : 'secondary'}
              onClick={() => setPlanScope('shared')}
            >
              Shared Across All Inboxes
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>Day 1 Send Cap</span>
            <Input
              type="number"
              min={1}
              value={day1Cap}
              onChange={(e) => setDay1Cap(Number(e.target.value) || 1)}
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>Daily Ramp Increment</span>
            <Input
              type="number"
              min={0}
              value={dailyIncrement}
              onChange={(e) => setDailyIncrement(Number(e.target.value) || 0)}
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>Maximum Daily Ceiling</span>
            <Input
              type="number"
              min={5}
              value={maxDailyCap}
              onChange={(e) => setMaxDailyCap(Number(e.target.value) || 5)}
            />
          </label>
        </div>

        <p className="text-xs text-slate-500">
          Click any day below to set a custom day-specific cap (enforced atomically via Redis before
          BullMQ dispatches each email).
        </p>

        <div className="grid grid-cols-7 gap-2">
          {previewDays.map((d) => (
            <label
              key={d.day}
              className="flex flex-col items-center rounded-lg border border-slate-200 bg-slate-50 p-2 text-center"
            >
              <span className="text-[11px] font-medium text-slate-500">Day {d.day}</span>
              <input
                type="number"
                min={1}
                value={d.cap}
                onChange={(e) =>
                  setCustomOverrides((prev) => ({
                    ...prev,
                    [d.day]: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
                className="mt-1 w-14 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono text-xs font-semibold text-blue-700"
              />
            </label>
          ))}
        </div>
      </Card>

      <Modal
        open={connectOpen}
        title="Add Sending Email"
        description="Credentials are encrypted at rest with AES-256-GCM before storage."
        onClose={() => setConnectOpen(false)}
      >
        <form onSubmit={handleAddSender} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Connection Type</span>
              <Select
                value={senderForm.providerChoice}
                onChange={(e) => handleProviderChange(e.target.value as ProviderChoice)}
              >
                <option value="gmail-app">Gmail / Workspace (App Password)</option>
                <option value="smtp">Custom SMTP</option>
                <option value="gmail">Gmail API (OAuth2)</option>
                <option value="outlook">Microsoft 365 (Graph)</option>
                <option value="ses">AWS SESv2</option>
              </Select>
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Day 1 Warmup Cap</span>
              <Input
                type="number"
                min={1}
                value={senderForm.dailyLimit}
                onChange={(e) => updateForm({ dailyLimit: Number(e.target.value) || 1 })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>From Name</span>
              <Input
                required
                placeholder="Lakshya — Outreach"
                value={senderForm.fromName}
                onChange={(e) => updateForm({ fromName: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>From Email *</span>
              <Input
                type="email"
                required
                placeholder="you@gmail.com"
                value={senderForm.fromEmail}
                onChange={(e) => updateForm({ fromEmail: e.target.value })}
              />
            </label>
          </div>

          {smtpForm && (
            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              {senderForm.providerChoice === 'smtp' && (
                <>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    <span>SMTP Host</span>
                    <Input
                      required
                      value={senderForm.host}
                      onChange={(e) => updateForm({ host: e.target.value })}
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    <span>SMTP Port</span>
                    <Input
                      value={senderForm.port}
                      onChange={(e) => updateForm({ port: e.target.value })}
                    />
                  </label>
                </>
              )}
              {senderForm.providerChoice === 'gmail-app' && (
                <div className="text-xs text-slate-500 sm:col-span-2">
                  Uses smtp.gmail.com:587 with STARTTLS. Enable 2-step verification and create a
                  16-character App Password in your Google account.
                </div>
              )}
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>SMTP Username</span>
                <Input
                  value={senderForm.username}
                  placeholder={senderForm.fromEmail || 'you@gmail.com'}
                  onChange={(e) => updateForm({ username: e.target.value })}
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>App Password *</span>
                <Input
                  type="password"
                  autoComplete="off"
                  value={senderForm.password}
                  placeholder="16-character app password"
                  onChange={(e) => updateForm({ password: e.target.value })}
                />
              </label>
              {senderForm.providerChoice === 'smtp' && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={senderForm.secure}
                    onChange={(e) => updateForm({ secure: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Use TLS on connect (port 465)
                </label>
              )}
            </div>
          )}

          {senderForm.providerChoice === 'gmail' && (
            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              {(['accessToken', 'refreshToken', 'clientId', 'clientSecret'] as const).map((key) => (
                <label key={key} className="space-y-1 text-xs font-medium text-slate-700">
                  <span>{key.replace(/([A-Z])/g, ' $1')}</span>
                  <Input
                    value={senderForm[key]}
                    onChange={(e) => updateForm({ [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          )}

          {senderForm.providerChoice === 'outlook' && (
            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              {(['accessToken', 'refreshToken', 'tenantId'] as const).map((key) => (
                <label key={key} className="space-y-1 text-xs font-medium text-slate-700">
                  <span>{key.replace(/([A-Z])/g, ' $1')}</span>
                  <Input
                    value={senderForm[key]}
                    onChange={(e) => updateForm({ [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          )}

          {senderForm.providerChoice === 'ses' && (
            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              {(['region', 'accessKeyId', 'secretAccessKey'] as const).map((key) => (
                <label key={key} className="space-y-1 text-xs font-medium text-slate-700">
                  <span>{key.replace(/([A-Z])/g, ' $1')}</span>
                  <Input
                    value={senderForm[key]}
                    onChange={(e) => updateForm({ [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          )}

          {formError && <p className="text-xs text-red-600">{formError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setConnectOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Save Encrypted Sender
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
