import React from 'react';
import { BarChart3, CheckCircle2, Mail, MousePointerClick, ShieldAlert } from 'lucide-react';
import { Badge, Card } from '../components/ui';

const KPI_CARDS = [
  {
    label: 'Total Sent (30d)',
    value: '248,410',
    sub: '99.1% delivered across 14 senders',
    icon: Mail,
    tone: 'blue' as const,
  },
  {
    label: 'Verified Human Clicks',
    value: '6.84%',
    sub: '16,991 real clicks (bot clicks excluded)',
    icon: MousePointerClick,
    tone: 'emerald' as const,
  },
  {
    label: 'Filtered Bot & MPP Hits',
    value: '41,280',
    sub: 'Apple MPP + Safe Links + Honeypot caught',
    icon: ShieldAlert,
    tone: 'amber' as const,
  },
  {
    label: 'Positive Reply Rate',
    value: '4.12%',
    sub: '10,234 total replies in Unibox',
    icon: CheckCircle2,
    tone: 'emerald' as const,
  },
];

export function DashboardView() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Deliverability &amp; Campaign Analytics
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Dual-ledger tracking separates verified human engagement from Apple MPP proxies and
          security link scanners.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {KPI_CARDS.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">{kpi.label}</span>
                <Icon className="h-4 w-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                {kpi.value}
              </div>
              <p className="mt-1 text-xs text-slate-500">{kpi.sub}</p>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Bot &amp; Fake-Click Defense Log</h2>
            <Badge tone="emerald">4-Stage Pipeline Active</Badge>
          </div>
          <div className="mt-4 space-y-3 text-sm">
            {[
              { gate: 'Honeypot Invisible Link Trap', blocked: '14,820', pct: 36 },
              { gate: 'Sub-5-Second Delivery Burst Filter', blocked: '11,140', pct: 27 },
              { gate: 'Apple MPP & Gmail Image Proxy', blocked: '12,090', pct: 29 },
              { gate: 'Microsoft Safe Links / Mimecast UA', blocked: '3,230', pct: 8 },
            ].map((row) => (
              <div key={row.gate}>
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-slate-700">{row.gate}</span>
                  <span className="font-mono text-slate-500">
                    {row.blocked} ({row.pct}%)
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full rounded-full bg-slate-100">
                  <div
                    className="h-2 rounded-full bg-blue-600"
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">BullMQ Background Worker Health</h2>
            <Badge tone="blue">Redis AOF + No-Eviction</Badge>
          </div>
          <div className="mt-4 divide-y divide-slate-100 text-sm">
            {[
              { queue: 'email-send', active: 18, waiting: 1420, failed: 0 },
              { queue: 'campaign-dispatch', active: 1, waiting: 0, failed: 0 },
              { queue: 'csv-import (5k batch)', active: 0, waiting: 0, failed: 0 },
              { queue: 'reply-sync (Gmail/Graph/IMAP)', active: 3, waiting: 12, failed: 0 },
            ].map((q) => (
              <div key={q.queue} className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-slate-400" />
                  <span className="font-mono text-xs text-slate-800">{q.queue}</span>
                </div>
                <div className="flex gap-2 text-xs">
                  <Badge tone="blue">{q.active} active</Badge>
                  <Badge tone="slate">{q.waiting} queued</Badge>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
