import React, { useMemo, useState } from 'react';
import {
  CheckCheck,
  Inbox,
  MailOpen,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
} from '../components/ui';
import { useWorkspace, type ReplyThreadRecord } from '../lib/store';
import { cn } from '../lib/utils';

const CATEGORY_LABELS: Record<ReplyThreadRecord['category'], string> = {
  interested: 'Interested',
  out_of_office: 'Out of Office',
  not_interested: 'Not Interested',
  unsubscribe: 'Unsubscribe',
};

export function UniboxView() {
  const { replies, setReplies, campaigns, templates } = useWorkspace();

  const [search, setSearch] = useState('');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [templateFilter, setTemplateFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const [selectedId, setSelectedId] = useState<string>(replies[0]?.id ?? '');
  const [replyDraft, setReplyDraft] = useState('');

  const filteredReplies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return replies.filter((r) => {
      if (campaignFilter !== 'all' && r.campaignId !== campaignFilter) return false;
      if (templateFilter !== 'all' && r.templateId !== templateFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (unreadOnly && r.isRead) return false;

      if (!q) return true;
      const hay = [
        r.leadName,
        r.fromEmail,
        r.company,
        r.subject,
        r.snippet,
        r.campaignName,
        r.templateName,
        r.senderEmail,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [replies, search, campaignFilter, templateFilter, categoryFilter, unreadOnly]);

  const activeThread =
    filteredReplies.find((r) => r.id === selectedId) ?? filteredReplies[0] ?? null;

  const hasFilters =
    search.trim() !== '' ||
    campaignFilter !== 'all' ||
    templateFilter !== 'all' ||
    categoryFilter !== 'all' ||
    unreadOnly;

  const resetFilters = () => {
    setSearch('');
    setCampaignFilter('all');
    setTemplateFilter('all');
    setCategoryFilter('all');
    setUnreadOnly(false);
  };

  const handleSelectThread = (thread: ReplyThreadRecord) => {
    setSelectedId(thread.id);
    if (!thread.isRead) {
      setReplies((prev) => prev.map((r) => (r.id === thread.id ? { ...r, isRead: true } : r)));
    }
  };

  const handleCategoryChange = (id: string, category: ReplyThreadRecord['category']) => {
    setReplies((prev) => prev.map((r) => (r.id === id ? { ...r, category } : r)));
  };

  const handleToggleRead = (id: string, isRead: boolean) => {
    setReplies((prev) => prev.map((r) => (r.id === id ? { ...r, isRead } : r)));
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyDraft.trim()) return;
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16);
    setReplies((prev) =>
      prev.map((r) =>
        r.id === activeThread.id
          ? {
              ...r,
              isRead: true,
              messages: [
                ...r.messages,
                {
                  id: `msg-${Date.now()}`,
                  direction: 'outbound',
                  sender: r.senderEmail,
                  body: replyDraft.trim(),
                  sentAt: nowStr,
                },
              ],
            }
          : r,
      ),
    );
    setReplyDraft('');
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-background">
      {/* Top Filter Toolbar (Full Width) */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-border bg-card px-5 py-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search replies by lead, email, campaign, or template..."
            className="h-9 pl-9"
          />
        </div>

        <div className="w-48">
          <Select value={campaignFilter} onValueChange={setCampaignFilter}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue placeholder="All Campaigns" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Campaigns</SelectItem>
              {campaigns.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="w-44">
          <Select value={templateFilter} onValueChange={setTemplateFilter}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue placeholder="All Templates" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Templates</SelectItem>
              {templates.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="w-40">
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-9 text-xs">
              <SelectValue placeholder="All Categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories</SelectItem>
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
          <Switch id="unread-only" checked={unreadOnly} onCheckedChange={setUnreadOnly} />
          <Label htmlFor="unread-only" className="cursor-pointer text-xs">
            Unread
          </Label>
        </div>

        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            <X className="h-3.5 w-3.5" /> Reset
          </Button>
        )}
      </div>

      {/* Full-Height Split Pane */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left Thread List */}
        <div className="flex min-h-0 flex-col border-r border-border bg-card/50 lg:col-span-4 xl:col-span-4">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5 text-xs text-muted-foreground">
            <span>
              {filteredReplies.length} conversation{filteredReplies.length === 1 ? '' : 's'}
            </span>
            <span>{replies.filter((r) => !r.isRead).length} unread</span>
          </div>

          <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
            {filteredReplies.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted-foreground">
                <Inbox className="mb-2 h-6 w-6 opacity-40" />
                <p className="text-sm">No replies match your filters.</p>
              </div>
            ) : (
              filteredReplies.map((thread) => {
                const isSelected = activeThread?.id === thread.id;
                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => handleSelectThread(thread)}
                    className={cn(
                      'flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors',
                      isSelected ? 'bg-accent' : 'hover:bg-muted/50',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        {!thread.isRead && (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                        )}
                        <span className="truncate text-sm font-semibold text-foreground">
                          {thread.leadName}
                        </span>
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {thread.receivedAt.slice(5)}
                      </span>
                    </div>

                    <div className="truncate text-xs font-medium text-foreground/90">
                      {thread.subject}
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{thread.snippet}</p>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          thread.category === 'interested'
                            ? 'success'
                            : thread.category === 'out_of_office'
                              ? 'warning'
                              : thread.category === 'unsubscribe'
                                ? 'destructive'
                                : 'secondary'
                        }
                        className="text-[10px]"
                      >
                        {CATEGORY_LABELS[thread.category]}
                      </Badge>
                      <Badge variant="outline" className="max-w-[160px] truncate text-[10px]">
                        {thread.campaignName}
                      </Badge>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Full-Height Conversation Pane */}
        <div className="flex min-h-0 flex-col bg-background lg:col-span-8 xl:col-span-8">
          {!activeThread ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-muted-foreground">
              <MailOpen className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">Select a conversation to read and reply.</p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-6 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-foreground">
                      {activeThread.leadName}
                    </h2>
                    <span className="text-xs text-muted-foreground">
                      &lt;{activeThread.fromEmail}&gt;
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{activeThread.company}</span>
                    <span>·</span>
                    <span>Campaign: {activeThread.campaignName}</span>
                    <span>·</span>
                    <span>Template: {activeThread.templateName}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="w-36">
                    <Select
                      value={activeThread.category}
                      onValueChange={(v) =>
                        handleCategoryChange(activeThread.id, v as ReplyThreadRecord['category'])
                      }
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                          <SelectItem key={k} value={k}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleToggleRead(activeThread.id, !activeThread.isRead)}
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    {activeThread.isRead ? 'Mark Unread' : 'Mark Read'}
                  </Button>
                </div>
              </div>

              {/* Scrollable Messages */}
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
                {activeThread.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex flex-col',
                      msg.direction === 'outbound' ? 'items-end' : 'items-start',
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-2xl rounded-xl border px-4 py-3 text-sm leading-relaxed shadow-sm',
                        msg.direction === 'outbound'
                          ? 'border-primary/20 bg-primary text-primary-foreground'
                          : 'border-border bg-card text-card-foreground',
                      )}
                    >
                      <div
                        className={cn(
                          'mb-1 flex items-center justify-between gap-4 text-[11px]',
                          msg.direction === 'outbound'
                            ? 'text-primary-foreground/80'
                            : 'text-muted-foreground',
                        )}
                      >
                        <span className="font-medium">{msg.sender}</span>
                        <span>{msg.sentAt}</span>
                      </div>
                      <p className="whitespace-pre-wrap">{msg.body}</p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Pinned Bottom Reply Composer */}
              <form
                onSubmit={handleSendReply}
                className="shrink-0 border-t border-border bg-card p-4"
              >
                <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Replying from <strong className="text-foreground">{activeThread.senderEmail}</strong>{' '}
                    (preserves RFC 5322 In-Reply-To thread)
                  </span>
                </div>
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                  <Textarea
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder={`Write your reply to ${activeThread.leadName}...`}
                    className="min-h-[72px] flex-1 resize-none"
                  />
                  <Button type="submit" disabled={!replyDraft.trim()} className="sm:h-10">
                    <Send className="h-4 w-4" /> Send Reply
                  </Button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
