import React, { useState } from 'react';
import { Flame, MailPlus, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '../components/ui';
import type { SenderItem } from '../lib/api';

const INITIAL_SENDERS: SenderItem[] = [
  {
    id: 's-1',
    provider: 'gmail',
    fromName: 'Lakshya — Outreach',
    fromEmail: 'lakshya@studio-outreach.com',
    sentToday: 8,
    dailyCap: 10,
    warmupDay: 2,
    warmupPlanName: 'Cold Inbox (Day 1: 5 → Day 30: 50)',
    healthScore: 98,
  },
  {
    id: 's-2',
    provider: 'outlook',
    fromName: 'Lakshya — Partnerships',
    fromEmail: 'hello@growth-desk.io',
    sentToday: 24,
    dailyCap: 35,
    warmupDay: 9,
    warmupPlanName: 'Cold Inbox (Day 1: 5 → Day 30: 50)',
    healthScore: 96,
  },
  {
    id: 's-3',
    provider: 'ses',
    fromName: 'MailForge Newsletter',
    fromEmail: 'updates@mailforge.app',
    sentToday: 4200,
    dailyCap: 10000,
    warmupDay: 22,
    warmupPlanName: 'AWS SES Domain Ramp',
    healthScore: 99,
  },
];

export function SendersWarmupView() {
  const [senders, setSenders] = useState<SenderItem[]>(INITIAL_SENDERS);
  const [connectOpen, setConnectOpen] = useState(false);
  const [senderForm, setSenderForm] = useState({
    provider: 'smtp' as SenderItem['provider'],
    fromName: '',
    fromEmail: '',
    host: 'smtp.gmail.com',
    port: '587',
    dailyCap: 10,
    warmupPlanName: 'Cold Inbox (Day 1: 5 → Day 30: 50)',
  });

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

  const previewDays = Array.from({ length: 14 }, (_, idx) => {
    const day = idx + 1;
    const computed = Math.min(day1Cap + idx * dailyIncrement, maxDailyCap);
    return { day, cap: customOverrides[day] ?? computed };
  });

  function handleAddSender(e: React.FormEvent) {
    e.preventDefault();
    if (!senderForm.fromEmail.trim()) return;
    setSenders((prev) => [
      {
        id: `s-${Date.now()}`,
        provider: senderForm.provider,
        fromName: senderForm.fromName || senderForm.fromEmail.split('@')[0],
        fromEmail: senderForm.fromEmail.trim().toLowerCase(),
        sentToday: 0,
        dailyCap: Number(senderForm.dailyCap) || 10,
        warmupDay: 1,
        warmupPlanName: senderForm.warmupPlanName,
        healthScore: 100,
      },
      ...prev,
    ]);
    setConnectOpen(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Sending Accounts &amp; Custom Warmup Plans
          </h1>
          <p className="text-sm text-slate-500">
            Connect Gmail OAuth2, Microsoft 365 Graph, Custom SMTP, or AWS SES with AES-256-GCM
            encrypted credentials and editable day-wise warmup limits.
          </p>
        </div>
        <Button onClick={() => setConnectOpen(true)}>
          <MailPlus className="h-4 w-4" /> Connect Sender
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {senders.map((s) => {
          const pct = Math.min(100, Math.round((s.sentToday / s.dailyCap) * 100));
          return (
            <Card key={s.id} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <Badge tone="blue">{s.provider.toUpperCase()}</Badge>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <ShieldCheck className="h-3.5 w-3.5" /> {s.healthScore}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setSenders((prev) => prev.filter((x) => x.id !== s.id))}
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
                    {s.sentToday} / {s.dailyCap}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100">
                  <div className="h-2 rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                </div>
              </div>
              <div className="text-xs text-slate-500">{s.warmupPlanName}</div>
            </Card>
          );
        })}
      </div>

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
          BullMQ dispatches each email):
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
        title="Connect Sending Account"
        description="Credentials are encrypted at rest with AES-256-GCM before storage."
        onClose={() => setConnectOpen(false)}
      >
        <form onSubmit={handleAddSender} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Provider</span>
              <Select
                value={senderForm.provider}
                onChange={(e) =>
                  setSenderForm({
                    ...senderForm,
                    provider: e.target.value as SenderItem['provider'],
                  })
                }
              >
                <option value="gmail">Gmail / Google Workspace (OAuth2)</option>
                <option value="outlook">Outlook / Microsoft 365 (Graph)</option>
                <option value="smtp">Custom SMTP + IMAP</option>
                <option value="ses">AWS SESv2 (Configuration Set)</option>
              </Select>
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Day 1 Warmup Cap</span>
              <Input
                type="number"
                min={1}
                value={senderForm.dailyCap}
                onChange={(e) =>
                  setSenderForm({ ...senderForm, dailyCap: Number(e.target.value) || 5 })
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>From Name</span>
              <Input
                required
                placeholder="Lakshya — Outreach"
                value={senderForm.fromName}
                onChange={(e) => setSenderForm({ ...senderForm, fromName: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>From Email *</span>
              <Input
                type="email"
                required
                placeholder="you@yourdomain.com"
                value={senderForm.fromEmail}
                onChange={(e) => setSenderForm({ ...senderForm, fromEmail: e.target.value })}
              />
            </label>
          </div>

          {senderForm.provider === 'smtp' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>SMTP Host</span>
                <Input
                  value={senderForm.host}
                  onChange={(e) => setSenderForm({ ...senderForm, host: e.target.value })}
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>SMTP Port</span>
                <Input
                  value={senderForm.port}
                  onChange={(e) => setSenderForm({ ...senderForm, port: e.target.value })}
                />
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setConnectOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">
              <Plus className="h-4 w-4" /> Save Encrypted Sender
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
