import React, { useState } from 'react';
import { Ban, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Input } from '../../components/ui';

interface SuppressionItem {
  id: string;
  pattern: string;
  reason: 'unsubscribe' | 'bounce' | 'complaint' | 'manual';
  addedAt: string;
}

const INITIAL_SUPPRESSIONS: SuppressionItem[] = [
  { id: 'sup-1', pattern: '@competitor-agency.com', reason: 'manual', addedAt: '2 days ago' },
  { id: 'sup-2', pattern: 'optedout@example.org', reason: 'unsubscribe', addedAt: '5 hours ago' },
  { id: 'sup-3', pattern: 'invalid-box@dead-domain.io', reason: 'bounce', addedAt: '1 hour ago' },
];

export function SuppressionView() {
  const [entries, setEntries] = useState<SuppressionItem[]>(INITIAL_SUPPRESSIONS);
  const [pattern, setPattern] = useState('');

  function addEntry(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pattern.trim().toLowerCase();
    if (!cleaned) return;
    setEntries((prev) => [
      { id: `sup-${Date.now()}`, pattern: cleaned, reason: 'manual', addedAt: 'Just now' },
      ...prev,
    ]);
    setPattern('');
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Global Suppression &amp; Do-Not-Contact List
        </h1>
        <p className="text-sm text-slate-500">
          Block specific email addresses or entire domains (e.g. <code>@competitor.com</code>).
          RFC 8058 one-click unsubscribes and AWS SES hard bounces are added here automatically.
        </p>
      </div>

      <Card className="p-4">
        <form onSubmit={addEntry} className="flex flex-wrap gap-2">
          <div className="flex-1 min-w-[240px]">
            <Input
              placeholder="Enter email (user@domain.com) or full domain (@competitor.com)..."
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
            />
          </div>
          <Button type="submit">
            <Plus className="h-4 w-4" /> Block Pattern
          </Button>
        </form>
      </Card>

      <Card className="divide-y divide-slate-100">
        {entries.map((item) => (
          <div key={item.id} className="flex items-center justify-between px-4 py-3 text-sm">
            <div className="flex items-center gap-3">
              <Ban className="h-4 w-4 text-red-500" />
              <span className="font-mono text-slate-900">{item.pattern}</span>
              <Badge tone={item.reason === 'unsubscribe' ? 'amber' : 'red'}>{item.reason}</Badge>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span>{item.addedAt}</span>
              <button
                type="button"
                onClick={() => setEntries((prev) => prev.filter((x) => x.id !== item.id))}
                className="text-slate-400 hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}
