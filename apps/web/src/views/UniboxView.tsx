import React, { useMemo, useState } from 'react';
import { Filter, Inbox, Send } from 'lucide-react';
import { Badge, Button, Card } from '../components/ui';
import type { ReplyItem } from '../lib/api';

interface ThreadMessage {
  sender: 'lead' | 'me';
  text: string;
  time: string;
}

const INITIAL_REPLIES: Array<ReplyItem & { messages: ThreadMessage[] }> = [
  {
    id: 'r-1',
    fromEmail: 'alex@acme-web.io',
    leadName: 'Alex Rivera',
    campaignName: 'Q4 Web Development Agency Outreach',
    templateName: 'Web Speed Audit v2',
    senderEmail: 'lakshya@studio-outreach.com',
    subject: 'Re: Quick SEO & speed note for Acme Web Studio',
    snippet: 'Thanks Lakshya! The audit link for acme-web-studio was spot on. Free Thursday at 2pm?',
    category: 'interested',
    receivedAt: '14 mins ago',
    isRead: false,
    messages: [
      {
        sender: 'lead',
        text: 'Thanks Lakshya! The audit link for acme-web-studio was spot on. Free Thursday at 2pm?',
        time: '14 mins ago',
      },
    ],
  },
  {
    id: 'r-2',
    fromEmail: 'priya@rankboost.co',
    leadName: 'Priya Nair',
    campaignName: 'SEO Technical Audit — SaaS Founders',
    templateName: 'SEO Core Web Vitals Pitch',
    senderEmail: 'hello@growth-desk.io',
    subject: 'Re: Technical SEO breakdown for RankBoost',
    snippet: 'Out of office until Monday, returning Dec 1. Please reach out next week.',
    category: 'out_of_office',
    receivedAt: '2 hours ago',
    isRead: true,
    messages: [
      {
        sender: 'lead',
        text: 'Out of office until Monday, returning Dec 1. Please reach out next week.',
        time: '2 hours ago',
      },
    ],
  },
];

export function UniboxView() {
  const [threads, setThreads] = useState(INITIAL_REPLIES);
  const [campaignFilter, setCampaignFilter] = useState('ALL');
  const [templateFilter, setTemplateFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedId, setSelectedId] = useState(INITIAL_REPLIES[0].id);
  const [replyDraft, setReplyDraft] = useState('');

  const filtered = useMemo(
    () =>
      threads.filter(
        (r) =>
          (campaignFilter === 'ALL' || r.campaignName === campaignFilter) &&
          (templateFilter === 'ALL' || r.templateName === templateFilter) &&
          (categoryFilter === 'ALL' || r.category === categoryFilter) &&
          (!unreadOnly || !r.isRead),
      ),
    [threads, campaignFilter, templateFilter, categoryFilter, unreadOnly],
  );

  const selected = threads.find((t) => t.id === selectedId) ?? filtered[0] ?? threads[0];

  function sendThreadedReply() {
    if (!replyDraft.trim() || !selected) return;
    setThreads((prev) =>
      prev.map((t) =>
        t.id === selected.id
          ? {
              ...t,
              isRead: true,
              messages: [...t.messages, { sender: 'me', text: replyDraft.trim(), time: 'Just now' }],
            }
          : t,
      ),
    );
    setReplyDraft('');
  }

  function updateCategory(cat: ReplyItem['category']) {
    if (!selected) return;
    setThreads((prev) => prev.map((t) => (t.id === selected.id ? { ...t, category: cat } : t)));
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Unified Reply Inbox (Unibox)
        </h1>
        <p className="text-sm text-slate-500">
          All replies synced via Gmail Pub/Sub, Microsoft Graph, and IMAP matched by RFC 5322{' '}
          <code>In-Reply-To</code> headers.
        </p>
      </div>

      <Card className="flex flex-wrap items-center gap-3 p-3">
        <Filter className="h-4 w-4 text-slate-400" />
        <select
          value={campaignFilter}
          onChange={(e) => setCampaignFilter(e.target.value)}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs"
        >
          <option value="ALL">All Campaigns</option>
          <option value="Q4 Web Development Agency Outreach">Q4 Web Development Agency Outreach</option>
          <option value="SEO Technical Audit — SaaS Founders">SEO Technical Audit — SaaS Founders</option>
        </select>

        <select
          value={templateFilter}
          onChange={(e) => setTemplateFilter(e.target.value)}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs"
        >
          <option value="ALL">All Templates</option>
          <option value="Web Speed Audit v2">Web Speed Audit v2</option>
          <option value="SEO Core Web Vitals Pitch">SEO Core Web Vitals Pitch</option>
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs"
        >
          <option value="ALL">All Categories</option>
          <option value="interested">Interested</option>
          <option value="out_of_office">Out of Office</option>
          <option value="not_interested">Not Interested</option>
          <option value="unsubscribe">Unsubscribe</option>
        </select>

        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />
          Unread only
        </label>
      </Card>

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="divide-y divide-slate-100 lg:col-span-5">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSelectedId(item.id);
                setThreads((prev) =>
                  prev.map((t) => (t.id === item.id ? { ...t, isRead: true } : t)),
                );
              }}
              className={`w-full p-4 text-left transition-colors hover:bg-slate-50 ${
                selected?.id === item.id ? 'bg-blue-50/50' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium text-sm text-slate-900">
                  {!item.isRead && <span className="h-2 w-2 rounded-full bg-blue-600" />}
                  {item.leadName}
                </span>
                <Badge tone={item.category === 'interested' ? 'emerald' : 'slate'}>
                  {item.category}
                </Badge>
              </div>
              <div className="mt-0.5 text-xs font-medium text-slate-700">{item.subject}</div>
              <p className="mt-1 line-clamp-2 text-xs text-slate-500">{item.snippet}</p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                <span>{item.campaignName}</span> · <span>{item.receivedAt}</span>
              </div>
            </button>
          ))}
        </Card>

        {selected && (
          <Card className="flex flex-col justify-between p-5 lg:col-span-7">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="font-semibold text-slate-900">{selected.subject}</h2>
                  <p className="text-xs text-slate-500">
                    {selected.fromEmail} → {selected.senderEmail} · {selected.templateName}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={selected.category}
                    onChange={(e) => updateCategory(e.target.value as ReplyItem['category'])}
                    className="h-7 rounded border border-slate-200 bg-white px-2 text-xs"
                  >
                    <option value="interested">interested</option>
                    <option value="out_of_office">out_of_office</option>
                    <option value="not_interested">not_interested</option>
                    <option value="unsubscribe">unsubscribe</option>
                  </select>
                  <Inbox className="h-4 w-4 text-slate-400" />
                </div>
              </div>

              <div className="space-y-3">
                {selected.messages.map((msg, i) => (
                  <div
                    key={i}
                    className={`rounded-lg p-3 text-sm ${
                      msg.sender === 'me'
                        ? 'ml-8 bg-blue-600 text-white'
                        : 'mr-8 border border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <p>{msg.text}</p>
                    <div
                      className={`mt-1 text-[11px] ${
                        msg.sender === 'me' ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {msg.sender === 'me' ? selected.senderEmail : selected.leadName} · {msg.time}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-6 space-y-2 border-t border-slate-100 pt-4">
              <textarea
                rows={3}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                placeholder={`Reply directly from ${selected.senderEmail}...`}
                className="w-full rounded-lg border border-slate-200 p-2.5 text-sm"
              />
              <div className="flex justify-end">
                <Button size="sm" onClick={sendThreadedReply}>
                  <Send className="h-3.5 w-3.5" /> Send Threaded Reply
                </Button>
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
