import { ConfirmDialog } from '../components/ConfirmDialog';
import { useNavigate } from 'react-router-dom';
import React, { useMemo, useState } from 'react';
import {
  CheckCheck,
  Clock,
  Inbox,
  Lock,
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
  Skeleton,
  Switch,
  Textarea,
} from '../components/ui';
import { apiFetch } from '../lib/api';
import {
  getSenderEffectiveCap,
  useWorkspace,
  type ReplyThreadRecord,
} from '../lib/store';
import { cn } from '../lib/utils';

const CATEGORY_LABELS: Record<ReplyThreadRecord['category'], string> = {
  interested: 'Interested',
  out_of_office: 'Out of Office',
  not_interested: 'Not Interested',
  unsubscribe: 'Unsubscribe',
  uncategorized: 'Uncategorized',
};

const ASSIGNABLE_CATEGORIES = ['interested', 'out_of_office', 'not_interested', 'unsubscribe'] as const;

function formatReplyTimestamp(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const now = new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  return sameDay
    ? parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : parsed.toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function UniboxView() {
  const navigate = useNavigate();
  const {
    replies,
    setReplies,
    saveReplyReadState,
    campaigns,
    templates,
    senders,
    setSenders,
    warmupPlans,
    apiConnected,
    isLoading,
    isRefreshing,
  } = useWorkspace();

  const [search, setSearch] = useState('');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [templateFilter, setTemplateFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [qualification, setQualification] = useState<{ id: string; interested: boolean }>();
  const [qualificationError, setQualificationError] = useState('');
  const [readError, setReadError] = useState('');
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

  // Strictly pin replies to the original sender account that emailed this lead
  const pinnedSender = useMemo(() => {
    if (!activeThread) return null;
    return (
      senders.find((s) => s.id === activeThread.senderId) ??
      senders.find((s) => s.fromEmail.toLowerCase() === activeThread.senderEmail.toLowerCase()) ??
      null
    );
  }, [activeThread, senders]);

  const pinnedCap = pinnedSender ? getSenderEffectiveCap(pinnedSender, warmupPlans) : 50;
  const pinnedQuotaReached = pinnedSender ? pinnedSender.sentToday >= pinnedCap : false;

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
      handleToggleRead(thread.id, true);
    }
  };

  const handleCategoryChange = async (id: string, category: ReplyThreadRecord['category']) => {
    if (category === 'interested') { setQualification({ id, interested: true }); return; }
    setQualificationError('');
    try {
      await apiFetch(`/unibox/replies/${id}`, { method: 'PATCH', body: JSON.stringify({ category }) });
      setReplies(rows => rows.map(row => row.id === id ? { ...row, category } : row));
    } catch {
      setQualificationError('Could not save the reply category.');
    }
  };

  const markAsLead = (id: string) => setQualification({ id, interested: false });

  const confirmQualification = async () => {
    if (!qualification) return;
    const { id, interested } = qualification;
    setQualificationError('');
    try {
      await apiFetch(interested ? `/unibox/replies/${id}` : `/unibox/replies/${id}/qualify`, interested
        ? { method: 'PATCH', body: JSON.stringify({ category: 'interested' }) }
        : { method: 'POST' });
      if (interested) setReplies(rows => rows.map(row => row.id === id ? { ...row, category: 'interested' } : row));
      else navigate('/lead');
    } catch {
      setQualificationError('Could not qualify this reply. Check that it is linked to a prospect.');
    } finally {
      setQualification(undefined);
    }
  };

  const handleToggleRead = (id: string, isRead: boolean) => {
    setReadError('');
    void saveReplyReadState(id, isRead).catch(() => setReadError('Could not save read status.'));
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyDraft.trim()) return;

    const now = new Date();
    const nowStr = now.toISOString().replace('T', ' ').slice(0, 16);
    const tomorrow = new Date(now);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowLabel = `${tomorrow.toISOString().slice(0, 10)} 00:05 UTC`;

    const isPriorityScheduled = pinnedQuotaReached;

    if (apiConnected) {
      try { await apiFetch(`/unibox/replies/${activeThread.id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ bodyHtml: `<p>${replyDraft.trim()}</p>` }),
      }); } catch { window.alert("Reply could not be sent. Please retry."); return; }
    }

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
                  sender: activeThread.senderEmail,
                  body: replyDraft.trim(),
                  sentAt: isPriorityScheduled ? `Scheduled for ${tomorrowLabel}` : nowStr,
                  deliveryStatus: isPriorityScheduled ? 'scheduled_priority' : 'sent',
                  scheduledFor: isPriorityScheduled ? tomorrowLabel : undefined,
                },
              ],
            }
          : r,
      ),
    );

    if (!isPriorityScheduled && pinnedSender) {
      setSenders((prev) =>
        prev.map((s) => (s.id === pinnedSender.id ? { ...s, sentToday: s.sentToday + 1 } : s)),
      );
    }

    setReplyDraft('');
  };

  const unreadCount = replies.filter((r) => !r.isRead).length;

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-background">
      <ConfirmDialog open={Boolean(qualification)} title="Qualify prospect?"
        description="The prospect will appear in Lead, and pending outreach will stop."
        confirmLabel="Qualify prospect" onCancel={() => setQualification(undefined)} onConfirm={confirmQualification} />
      {/* Top Filter Toolbar */}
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
              {ASSIGNABLE_CATEGORIES.map((k) => (
                <SelectItem key={k} value={k}>
                  {CATEGORY_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
          <Switch id="unread-only" checked={unreadOnly} onCheckedChange={setUnreadOnly} />
          <Label htmlFor="unread-only" className="cursor-pointer text-xs">
            Unread ({unreadCount})
          </Label>
        </div>

        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            <X className="h-3.5 w-3.5" /> Reset
          </Button>
        )}
      </div>

      {/* Full-Height Split Pane */}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left Thread List */}
        <div className="flex min-h-0 flex-col border-r border-border bg-card/50 lg:col-span-4">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5 text-xs text-muted-foreground">
            <span>
              {filteredReplies.length} conversation{filteredReplies.length === 1 ? '' : 's'}
            </span>
            <Badge variant={unreadCount > 0 ? 'default' : 'secondary'} className="text-[10px]">
              {unreadCount} unread
            </Badge>
          </div>

          <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
            {(isLoading || (isRefreshing && filteredReplies.length === 0)) ? (
              <div className="divide-y divide-border">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="space-y-2.5 px-4 py-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <Skeleton className="h-4 w-36" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                    <Skeleton className="h-3.5 w-48" />
                    <Skeleton className="h-3 w-full" />
                    <div className="flex gap-1.5 pt-0.5">
                      <Skeleton className="h-4 w-20 rounded-full" />
                      <Skeleton className="h-4 w-24 rounded-full" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredReplies.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted-foreground">
                <Inbox className="mb-2 h-6 w-6 opacity-40" />
                <p className="text-sm">No replies match your filters.</p>
              </div>
            ) : (
              filteredReplies.map((thread) => {
                const isSelected = activeThread?.id === thread.id;
                const categoryLabel = CATEGORY_LABELS[thread.category] ?? 'Uncategorized';
                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => handleSelectThread(thread)}
                    className={cn(
                      'flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors',
                      isSelected ? 'bg-accent' : 'hover:bg-muted/50',
                      !thread.isRead && 'border-l-2 border-l-foreground',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        {!thread.isRead && (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-foreground" />
                        )}
                        <span
                          className={cn(
                            'truncate text-sm text-foreground',
                            !thread.isRead ? 'font-bold' : 'font-medium',
                          )}
                        >
                          {thread.leadName}
                        </span>
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {formatReplyTimestamp(thread.receivedAt)}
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
                        {categoryLabel}
                      </Badge>
                      {thread.campaignName && (
                        <Badge variant="outline" className="max-w-[160px] truncate text-[10px]">
                          {thread.campaignName}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Full-Height Conversation Pane */}
        <div className="flex min-h-0 min-w-0 flex-col bg-background lg:col-span-8">
          {isLoading ? (
            <div className="flex flex-1 flex-col gap-6 p-6">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div className="space-y-2">
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-3.5 w-64" />
                </div>
                <div className="flex gap-2">
                  <Skeleton className="h-8 w-32" />
                  <Skeleton className="h-8 w-24" />
                </div>
              </div>
              <div className="flex-1 space-y-4">
                <Skeleton className="h-28 w-2/3 rounded-xl" />
                <Skeleton className="ml-auto h-20 w-1/2 rounded-xl" />
              </div>
            </div>
          ) : !activeThread ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-muted-foreground">
              <MailOpen className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">Select a conversation to read and reply.</p>
            </div>
          ) : (
            <>
              {readError && <p role="alert" className="px-4 pt-2 text-sm text-destructive">{readError}</p>}
              {qualificationError && <p role="alert" className="px-4 pt-2 text-sm text-destructive">{qualificationError}</p>}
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
                    {[
                      activeThread.company,
                      activeThread.campaignName ? `Campaign: ${activeThread.campaignName}` : '',
                      activeThread.templateName ? `Template: ${activeThread.templateName}` : '',
                    ]
                      .filter(Boolean)
                      .map((item, idx) => (
                        <React.Fragment key={item}>
                          {idx > 0 && <span>·</span>}
                          <span>{item}</span>
                        </React.Fragment>
                      ))}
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
                        {ASSIGNABLE_CATEGORIES.map((k) => (
                          <SelectItem key={k} value={k}>
                            {CATEGORY_LABELS[k]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void markAsLead(activeThread.id)}>
                    Mark as lead
                  </Button>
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
              <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-6">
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
                        'min-w-0 max-w-full w-fit lg:max-w-2xl rounded-xl border px-4 py-3 text-sm leading-relaxed shadow-sm',
                        msg.direction === 'outbound'
                          ? 'border-foreground/15 bg-primary text-primary-foreground'
                          : 'border-border bg-card text-card-foreground',
                      )}
                    >
                      <div
                        className={cn(
                          'mb-1.5 flex flex-wrap [overflow-wrap:anywhere] items-center justify-between gap-3 text-[11px]',
                          msg.direction === 'outbound'
                            ? 'text-primary-foreground/75'
                            : 'text-muted-foreground',
                        )}
                      >
                        <span className="font-medium">{msg.sender}</span>
                        <span className="flex items-center gap-1.5">
                          {msg.deliveryStatus === 'scheduled_priority' && (
                            <Badge variant="warning" className="text-[10px]">
                              <Clock className="h-3 w-3" /> Priority #1 · Next Day
                            </Badge>
                          )}
                          <span>{formatReplyTimestamp(msg.sentAt)}</span>
                        </span>
                      </div>
                      {(() => {
                        const lines = msg.body.split('\n');
                        const start = lines.findIndex(line => /^\s*>/.test(line) || /^On .+wrote:\s*$/.test(line) || /^From:\s+/.test(line) || /^-{3,}\s*Original Message/i.test(line));
                        const reply = start < 0 ? msg.body : lines.slice(0, start).join('\n').trimEnd();
                        const quoted = start < 0 ? '' : lines.slice(start).join('\n');
                        return <><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{reply}</p>{quoted && <blockquote className="mt-4 whitespace-pre-wrap [overflow-wrap:anywhere] border-l-2 border-border pl-4 text-sm italic text-muted-foreground"><div className="mb-2 text-xs not-italic">Quoted email history</div>{quoted}</blockquote>}</>;
                      })()}
                    </div>
                  </div>
                ))}
              </div>

              {/* Pinned Bottom Reply Composer (Strictly Locked to Original Sender + Priority Queue Banner) */}
              <form
                onSubmit={handleSendReply}
                className="shrink-0 space-y-2.5 border-t border-border bg-card p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Lock className="h-3.5 w-3.5 text-foreground" />
                    Pinned to original sender:{' '}
                    <strong className="font-mono text-foreground">
                      {activeThread.senderEmail}
                    </strong>
                  </span>
                  {pinnedSender && (
                    <Badge variant={pinnedQuotaReached ? 'warning' : 'secondary'}>
                      Today&apos;s quota: {pinnedSender.sentToday}/{pinnedCap}
                    </Badge>
                  )}
                </div>

                {pinnedQuotaReached && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                    <Clock className="h-4 w-4 shrink-0" />
                    <span>
                      Daily limit reached ({pinnedSender?.sentToday}/{pinnedCap}) on{' '}
                      <strong>{activeThread.senderEmail}</strong>. Your reply will be queued at{' '}
                      <strong>Priority #1 for tomorrow (00:05 UTC)</strong> and dispatched before
                      regular campaign emails.
                    </span>
                  </div>
                )}

                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                  <Textarea
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder={`Write your reply to ${activeThread.leadName}...`}
                    className="min-h-[72px] flex-1 resize-none"
                  />
                  <Button type="submit" disabled={!replyDraft.trim()} className="sm:h-10">
                    {pinnedQuotaReached ? (
                      <>
                        <Clock className="h-4 w-4" /> Schedule Priority Reply
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4" /> Send Reply
                      </>
                    )}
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
