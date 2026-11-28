import React, { useState } from 'react';
import { Pause, Play, Rocket } from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '../components/ui';

interface CampaignRow {
  id: string;
  name: string;
  target: string;
  template: string;
  senders: number;
  status: 'running' | 'paused' | 'completed';
  sent: number;
  total: number;
  humanClicks: number;
  botClicksFiltered: number;
  replies: number;
}

const INITIAL_CAMPAIGNS: CampaignRow[] = [
  {
    id: 'c-1',
    name: 'Q4 Web Development Agency Outreach',
    target: 'List: Web Development',
    template: 'Web Speed Audit v2',
    senders: 6,
    status: 'running',
    sent: 1840,
    total: 4500,
    humanClicks: 142,
    botClicksFiltered: 390,
    replies: 84,
  },
  {
    id: 'c-2',
    name: 'SEO Technical Audit — SaaS Founders',
    target: 'List: SEO Campaign',
    template: 'SEO Core Web Vitals Pitch',
    senders: 4,
    status: 'paused',
    sent: 920,
    total: 2000,
    humanClicks: 68,
    botClicksFiltered: 175,
    replies: 41,
  },
];

export function CampaignsView() {
  const [campaigns, setCampaigns] = useState<CampaignRow[]>(INITIAL_CAMPAIGNS);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    targetMode: 'list' as 'all' | 'list',
    listName: 'Web Development',
    template: 'Web Speed Audit v2',
    senderCount: 3,
    minDelaySeconds: 45,
    enableHoneypot: true,
  });

  function toggleStatus(id: string) {
    setCampaigns((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, status: c.status === 'running' ? 'paused' : 'running' } : c,
      ),
    );
  }

  function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setCampaigns((prev) => [
      {
        id: `c-${Date.now()}`,
        name: form.name.trim(),
        target: form.targetMode === 'all' ? 'All Active Leads' : `List: ${form.listName}`,
        template: form.template,
        senders: form.senderCount,
        status: 'running',
        sent: 0,
        total: form.targetMode === 'all' ? 6500 : 1200,
        humanClicks: 0,
        botClicksFiltered: 0,
        replies: 0,
      },
      ...prev,
    ]);
    setWizardOpen(false);
    setForm((f) => ({ ...f, name: '' }));
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Campaigns</h1>
          <p className="text-sm text-slate-500">
            Persistent BullMQ workers continue dispatching with inbox rotation and warmup caps even
            when you close the browser.
          </p>
        </div>
        <Button onClick={() => setWizardOpen(true)}>
          <Rocket className="h-4 w-4" /> New Campaign
        </Button>
      </div>

      <div className="space-y-3">
        {campaigns.map((c) => {
          const progress = c.total > 0 ? Math.round((c.sent / c.total) * 100) : 0;
          return (
            <Card key={c.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-slate-900">{c.name}</h2>
                    <Badge tone={c.status === 'running' ? 'emerald' : 'amber'}>{c.status}</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {c.target} · Template: {c.template} · {c.senders} rotated senders · Honeypot ON
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-6 text-xs">
                  <div>
                    <div className="text-slate-500">Sent</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {c.sent} / {c.total} ({progress}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Human Clicks</div>
                    <div className="font-mono font-semibold text-emerald-700">{c.humanClicks}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Bot Filtered</div>
                    <div className="font-mono font-semibold text-amber-700">
                      {c.botClicksFiltered}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Replies</div>
                    <div className="font-mono font-semibold text-blue-700">{c.replies}</div>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => toggleStatus(c.id)}>
                    {c.status === 'running' ? (
                      <>
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" /> Resume
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <Modal
        open={wizardOpen}
        title="Launch New Campaign"
        description="Enqueues idempotent BullMQ jobs with round-robin sender rotation and 4-stage bot defense."
        onClose={() => setWizardOpen(false)}
      >
        <form onSubmit={handleCreateCampaign} className="space-y-3">
          <label className="block space-y-1 text-xs font-medium text-slate-700">
            <span>Campaign Name *</span>
            <Input
              required
              placeholder="e.g., December Web Dev Audit Outreach"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Audience Scope</span>
              <Select
                value={form.targetMode}
                onChange={(e) =>
                  setForm({ ...form, targetMode: e.target.value as 'all' | 'list' })
                }
              >
                <option value="list">Specific Contact List</option>
                <option value="all">All Active Leads</option>
              </Select>
            </label>

            {form.targetMode === 'list' && (
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Select List</span>
                <Select
                  value={form.listName}
                  onChange={(e) => setForm({ ...form, listName: e.target.value })}
                >
                  <option value="Web Development">Web Development</option>
                  <option value="SEO Campaign">SEO Campaign</option>
                  <option value="Agency Founders">Agency Founders</option>
                </Select>
              </label>
            )}

            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Email Template</span>
              <Select
                value={form.template}
                onChange={(e) => setForm({ ...form, template: e.target.value })}
              >
                <option value="Web Speed Audit v2">Web Speed Audit v2</option>
                <option value="SEO Core Web Vitals Pitch">SEO Core Web Vitals Pitch</option>
              </Select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Stagger Delay (seconds/inbox)</span>
              <Input
                type="number"
                min={5}
                value={form.minDelaySeconds}
                onChange={(e) =>
                  setForm({ ...form, minDelaySeconds: Number(e.target.value) || 30 })
                }
              />
            </label>
          </div>

          <label className="flex items-center gap-2 pt-1 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={form.enableHoneypot}
              onChange={(e) => setForm({ ...form, enableHoneypot: e.target.checked })}
            />
            Inject invisible Honeypot trap link to catch Microsoft Safe Links &amp; security bots
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setWizardOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">
              <Rocket className="h-4 w-4" /> Dispatch Campaign
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
