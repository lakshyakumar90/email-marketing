import { normalizeContactColumns } from '../../../../packages/shared/src/csv';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch } from './api';

export function contactName(contact: { firstName?: string | null; lastName?: string | null; customFields?: Record<string, unknown> }) {
  const full = contact.customFields?.full_name;
  return typeof full === 'string' && full.trim()
    ? full.trim()
    : [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim();
}

export interface LeadRecord {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  website: string;
  phone: string;
  status: 'active' | 'unsubscribed' | 'bounced';
  lists: string[]; // empty array => Unassigned / Global
  lastTemplate?: string;
  customFields: Record<string, string>;
  createdAt: string;
}

export function useListCounts(revision=0, importResult?:unknown, pool: 'bulk' | 'custom' = 'bulk') {
  const {setLists}=useWorkspace();
  const [counts,update]=useState<{active:number;total:number}>();
  useEffect(()=>{
    const ctrl=new AbortController();
    const {signal}=ctrl;
    void apiFetch<{active:number;total:number}>(`/lists/counts?pool=${pool}`,{signal})
      .then(data=>{if(!signal.aborted)update(data);}).catch(()=>{});
    void apiFetch<ListRecord[]>(`/lists?pool=${pool}`,{signal}).then(rows=>{
      if(!signal.aborted && pool === 'bulk') setLists(previous=>previous.map(list=>{
        const row=rows.find(r=>r.id===list.id);
        return row?{...list,leadCount:row.leadCount}:list;
      }));
    }).catch(()=>{});
    return ()=>ctrl.abort();
  },[revision,importResult,pool,setLists]);
  return counts;
}

export interface ListRecord {
  leadCount?: number;
  pool?: 'bulk' | 'custom';
  id: string;
  name: string;
  description: string;
}

export interface WarmupPlanRecord {
  id: string;
  name: string;
  description: string;
  startDailyLimit: number;
  dailyIncrement: number;
  maxDailyLimit: number;
  daySchedule: Record<number, number>;
}

type ApiWarmupPlan = Partial<WarmupPlanRecord> & {
  id: string;
  name: string;
  startDailyCap?: number;
  dailyIncrement?: number;
  maxDailyCap?: number;
  customSchedule?: Array<{ day: number; maxSends: number }> | null;
};

export function mapWarmupPlan(plan: ApiWarmupPlan): WarmupPlanRecord {
  const startDailyLimit = Number(plan.startDailyLimit ?? plan.startDailyCap ?? 5);
  const dailyIncrement = Number(plan.dailyIncrement ?? 5);
  const maxDailyLimit = Number(plan.maxDailyLimit ?? plan.maxDailyCap ?? 60);
  const schedule: Record<number, number> = {};
  if (Array.isArray(plan.customSchedule)) {
    for (const item of plan.customSchedule) {
      const day = Number(item?.day);
      const cap = Number(item?.maxSends);
      if (Number.isInteger(day) && day > 0 && Number.isFinite(cap) && cap > 0) schedule[day] = cap;
    }
  }
  if (plan.daySchedule && typeof plan.daySchedule === 'object') {
    for (const [rawDay, rawCap] of Object.entries(plan.daySchedule)) {
      const day = Number(rawDay);
      const cap = Number(rawCap);
      if (Number.isInteger(day) && day > 0 && Number.isFinite(cap) && cap > 0) schedule[day] = cap;
    }
  }
  if (!Object.keys(schedule).length) {
    for (let day = 1; day <= 30; day++) {
      schedule[day] = Math.min(maxDailyLimit, startDailyLimit + (day - 1) * dailyIncrement);
    }
  }
  return {
    id: plan.id,
    name: plan.name,
    description: typeof plan.description === 'string' && plan.description
      ? plan.description
      : `Starts at ${startDailyLimit}/day, +${dailyIncrement}/day up to ${maxDailyLimit}/day.`,
    startDailyLimit,
    dailyIncrement,
    maxDailyLimit,
    daySchedule: schedule,
  };
}

export interface SenderRecord {
  id: string;
  provider: 'gmail' | 'outlook' | 'smtp' | 'ses';
  fromName: string;
  fromEmail: string;
  replyToEmail: string;
  dailyLimit: number;
  sentToday: number;
  quota?: { used: number; remaining: number; nextSendAt: string | null };
  warmupEnabled: boolean;
  warmupDay: number;
  warmupPlanId: string | null;
  spfOk: boolean;
  dmarcOk: boolean;
  isActive: boolean;
}

export interface TemplateRecord {
  id: string;
  name: string;
  subject: string;
  htmlContent: string;
  updatedAt: string;
}

export interface CampaignRecipientRecord {
  waitReason?:string; nextAttemptAt?:string; scheduledSendAt?:string;
  id: string;
  leadEmail: string;
  leadName: string;
  company: string;
  senderEmail: string;
  status: 'sent' | 'delivered' | 'opened' | 'clicked' | 'replied' | 'bounced' | 'queued' | 'unsubscribed' | 'skipped' | 'failed' | 'needs_review';
  errorMessage?: string;
  sentAt: string | null;
  openCount?: number; clickCount?: number; filteredCount?: number;
  botFiltered?: boolean;
}

export interface CampaignRecord {
  unconfirmedCount?: number;
  enabledSenderCount?:number; pendingCount?:number; failedCount?:number; reviewCount?:number; skippedCount?:number;
  followParent?:string;
  id: string;
  name: string;
  status: 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled' | 'waiting_for_quota' | 'needs_attention';
  templateId: string;
  audienceMode?: 'live' | 'snapshot' | 'manual';
  targetAllLeads: boolean;
  listIds: string[];
  senderIds: string[];
  trackOpens: boolean;
  trackClicks: boolean;
  enableHoneypot: boolean;
  minDelaySeconds: number;
  createdAt: string;
  startedAt: string | null;
  sentCount: number;
  totalHumanOpenCount?: number;
  totalHumanClickCount?: number;
  humanOpenCount: number;
  botOpenCount: number;
  humanClickCount: number;
  botClickCount: number;
  replyCount: number;
  bounceCount: number;
  unsubscribeCount: number;
  botBreakdown: {
    appleMpp: number;
    securityScanners: number;
    honeypotTraps: number;
    sub5sBursts: number;
  };
  recipients: CampaignRecipientRecord[];
}

export interface ReplyMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  sender: string;
  body: string;
  sentAt: string;
  deliveryStatus?: 'sent' | 'scheduled_priority';
  scheduledFor?: string;
}

export interface ReplyThreadRecord {
  id: string;
  fromEmail: string;
  leadName: string;
  company: string;
  campaignId: string;
  campaignName: string;
  templateId: string;
  templateName: string;
  senderId: string;
  senderEmail: string;
  subject: string;
  snippet: string;
  category: 'interested' | 'out_of_office' | 'not_interested' | 'unsubscribe' | 'uncategorized';
  receivedAt: string;
  isRead: boolean;
  readRevision?: number;
  messages: ReplyMessage[];
}

export interface SuppressionRecord {
  id: string;
  pattern: string;
  reason: 'unsubscribe' | 'hard_bounce' | 'complaint' | 'manual';
  createdAt: string;
}

export function getSenderEffectiveCap(
  sender: SenderRecord,
  warmupPlans: WarmupPlanRecord[],
): number {
  if (!sender.warmupEnabled || !sender.warmupPlanId) return sender.dailyLimit;
  const plan = warmupPlans.find((p) => p.id === sender.warmupPlanId);
  if (!plan) return sender.dailyLimit;
  const dayCap = plan.daySchedule[sender.warmupDay] ?? plan.maxDailyLimit;
  return Math.min(sender.dailyLimit, dayCap);
}

export const DEFAULT_UNSUBSCRIBE_FOOTER = `<div data-mailforge-unsubscribe="true" style="margin-top:20px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;line-height:1.4;color:#94a3b8;">
  <a href="{{unsubscribe_url}}" style="color:#94a3b8;text-decoration:underline;font-size:11px;">Unsubscribe</a>
</div>`;

export type ApiLead = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  website: string | null;
  phone: string | null;
  status: string;
  lists?: string[];
  customFields?: Record<string, unknown>;
  createdAt?: string;
  lastTemplate?: string;
};

export function mapLead(r: ApiLead): LeadRecord {
  const customFields: Record<string, string> = {};
  for (const [key, value] of Object.entries(r.customFields ?? {})) {
    customFields[key] = value == null ? '' : String(value);
  }
  const status: LeadRecord['status'] =
    r.status === 'unsubscribed' || r.status === 'bounced' ? r.status : 'active';
  return {
    id: r.id,
    email: r.email,
    firstName: r.firstName ?? '',
    lastName: r.lastName ?? '',
    company: r.company ?? '',
    website: r.website ?? '',
    phone: r.phone ?? '',
    status,
    lists: r.lists ?? [],
    lastTemplate: r.lastTemplate,
    customFields,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt.slice(0, 10) : '',
  };
}

export function mapSender(r: {
  spfOk?: boolean; dmarcOk?: boolean;
  id: string;
  provider: string;
  fromName: string;
  fromEmail: string;
  dailyLimit: number;
  sentToday: number;
  quota?: { used: number; remaining: number; nextSendAt: string | null };
  warmupEnabled: boolean;
  warmupDay: number;
  warmupPlanId: string | null;
  isActive: boolean;
}): SenderRecord {
  const provider: SenderRecord['provider'] = ['gmail', 'outlook', 'ses', 'smtp'].includes(
    r.provider,
  )
    ? (r.provider as SenderRecord['provider'])
    : 'smtp';
  return {
    id: r.id,
    provider,
    fromName: r.fromName,
    fromEmail: r.fromEmail,
    replyToEmail: r.fromEmail,
    dailyLimit: r.dailyLimit,
    sentToday: r.sentToday ?? 0,
    quota: r.quota,
    warmupEnabled: Boolean(r.warmupEnabled),
    warmupDay: r.warmupDay ?? 1,
    warmupPlanId: r.warmupPlanId ?? null,
    spfOk: r.spfOk ?? false,
    dmarcOk: r.dmarcOk ?? false,
    isActive: Boolean(r.isActive),
  };
}

export function mapCampaign(r: Record<string, unknown>): CampaignRecord {
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  return {
    id: String(r.id),
    name: String(r.name ?? 'Untitled campaign'),
    status: (['draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled', 'waiting_for_quota', 'needs_attention'].includes(
      String(r.status),
    )
      ? String(r.status)
      : 'draft') as CampaignRecord['status'],
    unconfirmedCount: num(r.unconfirmedCount),
    enabledSenderCount:typeof r.enabledSenderCount==="number"?r.enabledSenderCount:undefined, pendingCount:num(r.pendingCount), failedCount:num(r.failedCount), reviewCount:num(r.reviewCount), skippedCount:num(r.skippedCount),
    followParent: r.followParent ? String(r.followParent) : undefined,
    templateId: String(r.templateId ?? ''),
    audienceMode: r.audienceMode === 'live' ? 'live' : r.audienceMode === 'manual' ? 'manual' : 'snapshot',
    targetAllLeads: Boolean(r.targetAllLeads),
    listIds: Array.isArray(r.listIds) ? (r.listIds as string[]) : [],
    senderIds: Array.isArray(r.senderIds) ? (r.senderIds as string[]) : [],
    trackOpens: r.trackOpens !== false,
    trackClicks: r.trackClicks !== false,
    enableHoneypot: r.enableHoneypot !== false,
    minDelaySeconds: num(r.minDelaySeconds) || 30,
    createdAt: String(r.createdAt ?? ''),
    startedAt: r.startedAt ? String(r.startedAt) : null,
    sentCount: num(r.sentCount),
    totalHumanOpenCount: num(r.totalHumanOpenCount),
    totalHumanClickCount: num(r.totalHumanClickCount),
    humanOpenCount: num(r.humanOpenCount),
    botOpenCount: num(r.botOpenCount),
    humanClickCount: num(r.humanClickCount),
    botClickCount: num(r.botClickCount),
    replyCount: num(r.replyCount),
    bounceCount: num(r.bounceCount),
    unsubscribeCount: num(r.unsubscribeCount),
    botBreakdown: {
      appleMpp: 0,
      securityScanners: 0,
      honeypotTraps: 0,
      sub5sBursts: 0,
    },
    recipients: Array.isArray(r.recipients) ? r.recipients.map((item: Record<string, unknown>) => ({
      waitReason:String(item.waitReason??""),nextAttemptAt:String(item.nextAttemptAt??""),scheduledSendAt:String(item.scheduledSendAt??""),
      openCount: Number(item.openCount ?? 0), clickCount: Number(item.clickCount ?? 0), filteredCount: Number(item.filteredCount ?? 0),
      id: String(item.id), leadEmail: String(item.email ?? ''), leadName: String(item.firstName ?? ''), company: String(item.company ?? ''), senderEmail: String(item.senderEmail ?? ''), status: String(item.status) as CampaignRecipientRecord['status'], errorMessage: item.errorMessage ? String(item.errorMessage) : undefined, sentAt: item.sentAt ? String(item.sentAt) : null,
    })) : [],
  };
}

export async function loadWorkspaceContacts(signal: AbortSignal, listId?:string, pool: 'bulk' | 'custom' = 'bulk') {
  const items: ApiLead[] = [];
  let cursor: string | null = null;
  do {
    const query = `/leads?limit=200&pool=${pool}${listId ? `&listId=${encodeURIComponent(listId)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page: { items: ApiLead[]; nextCursor: string | null } = await apiFetch(query, { signal });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items.map(mapLead);
}

async function loadApiData<T>(path: string, fallback: T): Promise<T> {
  try {
    return await apiFetch<T>(path);
  } catch {
    return fallback;
  }
}

interface WorkspaceContextValue {
  apiConnected: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  lastRefreshedAt: Date | null;
  refreshWorkspace: () => Promise<void>;
  leads: LeadRecord[];
  setLeads: React.Dispatch<React.SetStateAction<LeadRecord[]>>;
  customLeadColumns: string[];
  setCustomLeadColumns: React.Dispatch<React.SetStateAction<string[]>>;
  lists: ListRecord[];
  setLists: React.Dispatch<React.SetStateAction<ListRecord[]>>;
  warmupPlans: WarmupPlanRecord[];
  setWarmupPlans: React.Dispatch<React.SetStateAction<WarmupPlanRecord[]>>;
  senders: SenderRecord[];
  setSenders: React.Dispatch<React.SetStateAction<SenderRecord[]>>;
  templates: TemplateRecord[];
  setTemplates: React.Dispatch<React.SetStateAction<TemplateRecord[]>>;
  campaigns: CampaignRecord[];
  setCampaigns: React.Dispatch<React.SetStateAction<CampaignRecord[]>>;
  replies: ReplyThreadRecord[];
  setReplies: React.Dispatch<React.SetStateAction<ReplyThreadRecord[]>>;
  saveReplyReadState: (id: string, isRead: boolean) => Promise<void>;
  suppressions: SuppressionRecord[];
  setSuppressions: React.Dispatch<React.SetStateAction<SuppressionRecord[]>>;
  updateCampaignStatus: (id: string, status: CampaignRecord['status']) => void;
  updateCampaignDelay: (id: string, minDelaySeconds: number) => void;
  enrollRecipientsInCampaign: (id: string, newRecipients: CampaignRecipientRecord[]) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [apiConnected, setApiConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [customLeadColumns, setCustomLeadColumns] = useState<string[]>([]);
  const [lists, setLists] = useState<ListRecord[]>([]);
  const [warmupPlans, setWarmupPlans] = useState<WarmupPlanRecord[]>([]);
  const [senders, setSenders] = useState<SenderRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [replies, setReplies] = useState<ReplyThreadRecord[]>([]);
  const replyReadWrites = useRef(new Map<string, Promise<void>>());
  const [pendingReplyReads, setPendingReplyReads] = useState<Record<string, boolean>>({});
  const replyRefreshSequence = useRef(0);

  const saveReplyReadState = (id: string, isRead: boolean) => {
    setPendingReplyReads(pending => ({ ...pending, [id]: isRead }));
    const previous = replyReadWrites.current.get(id) ?? Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
      const saved = await apiFetch<{ isRead: boolean; readRevision: number }>(`/unibox/replies/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isRead }),
      });
      setReplies(rows => rows.map(row => row.id === id && saved.readRevision >= (row.readRevision ?? 0)
        ? { ...row, isRead: saved.isRead, readRevision: saved.readRevision }
        : row));
    }).finally(() => {
      if (replyReadWrites.current.get(id) === write) {
        replyReadWrites.current.delete(id);
        setPendingReplyReads(pending => {
          const remaining = { ...pending };
          delete remaining[id];
          return remaining;
        });
      }
    });
    replyReadWrites.current.set(id, write);
    return write;
  };
  const [suppressions, setSuppressions] = useState<SuppressionRecord[]>([]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hydrateWorkspace = useCallback(async () => {
    const [leadsRes, listsRes, sendersRes, plansRes, templatesRes, campaignsRes, repliesRes, suppRes, savedColumns] =
      await Promise.all([
        loadApiData<{ items: ApiLead[] }>('/leads?limit=50', { items: [] }),
        loadApiData<Array<{ id: string; name: string; description: string | null; leadCount: number }>>('/lists', []),
        loadApiData<Array<Parameters<typeof mapSender>[0]>>('/senders', []),
        loadApiData<ApiWarmupPlan[]>('/warmup-plans', []),
        loadApiData<Array<TemplateRecord>>('/templates', []),
        loadApiData<Array<Record<string, unknown>>>('/campaigns', []),
        loadApiData<ReplyThreadRecord[]>('/unibox/replies', []),
        loadApiData<SuppressionRecord[]>('/suppression', []),
        loadApiData<string[] | null>('/leads/columns', null),
      ]);
    if (!mountedRef.current) return;
    setLeads((leadsRes.items ?? []).map(mapLead));
    const columns = new Set<string>();
    (leadsRes.items ?? []).forEach((lead) =>
      Object.keys(lead.customFields ?? {}).forEach((key) => columns.add(key)),
    );
    setCustomLeadColumns(normalizeContactColumns(savedColumns ?? [...columns]));
    setLists(
      listsRes.map((l) => ({ leadCount: l.leadCount, id: l.id, name: l.name, description: l.description ?? '' })),
    );
    setSenders(sendersRes.map(mapSender));
    setWarmupPlans(plansRes.map(mapWarmupPlan));
    setTemplates(templatesRes);
    setCampaigns(campaignsRes.map(mapCampaign));
    setReplies(repliesRes);
    setSuppressions(suppRes);
    setApiConnected(true);
    setIsLoading(false);
    setLastRefreshedAt(new Date());
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await hydrateWorkspace();
    } finally {
      if (mountedRef.current) setIsRefreshing(false);
    }
  }, [hydrateWorkspace, isRefreshing]);

  useEffect(() => {
    void hydrateWorkspace();
  }, [hydrateWorkspace]);

  useEffect(() => {
    let cancelled = false;
    const refreshReplies = async () => {
      const sequence = ++replyRefreshSequence.current;
      try {
        const rows = await apiFetch<ReplyThreadRecord[]>('/unibox/replies');
        if (!cancelled && sequence === replyRefreshSequence.current) {
          setReplies(previous => {
            const existing = new Map(previous.map(reply => [reply.id, reply]));
            return rows.map(row => {
              const old = existing.get(row.id);
              return old && (old.readRevision ?? 0) > (row.readRevision ?? 0)
                ? { ...row, isRead: old.isRead, readRevision: old.readRevision }
                : row;
            });
          });
        }
      } catch {
        // Keep existing messages during network errors.
      }
    };
    const timer = setInterval(() => void refreshReplies(), 15000);
    window.addEventListener('focus', refreshReplies);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener('focus', refreshReplies); };
  }, []);

  const updateCampaignStatus = async (id: string, status: CampaignRecord['status']) => {
    const current = campaigns.find(c=>c.id===id);
    if (!current) return;
    if(status==='running' && current.enabledSenderCount===0){ window.alert('Enable an assigned sender in Senders & Warmup, then refresh campaigns.'); return; }
    const action = status === 'running' ? (current.status === 'draft' ? 'launch' : 'resume')
      : status === 'completed' ? 'complete' : status === 'paused' ? 'pause' : 'cancel';
    if (action === 'complete' && !window.confirm('Mark this campaign complete? This permanently stops future enrollment and pending sends. Emails already being submitted may finish.')) return;
    if (action === 'launch' && !window.confirm('Launch '+current.name+'? This starts sending to eligible contacts.')) return;
    try {
      await apiFetch('/campaigns/'+id+'/'+action,{method:'POST'});
      setCampaigns(prev=>prev.map(c=>c.id===id?{...c,status}:c));
    } catch {window.alert('Campaign status could not be changed. Refresh to see its current state.');}
  };

  const updateCampaignDelay = (id: string, minDelaySeconds: number) => {
    const safeDelay = Math.max(5, Math.round(minDelaySeconds));
    setCampaigns((prev) =>
      prev.map((c) => (c.id === id ? { ...c, minDelaySeconds: safeDelay } : c)),
    );
    if (apiConnected) {
      apiFetch(`/campaigns/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ minDelaySeconds: safeDelay }),
      }).catch(() => {});
    }
  };

  const enrollRecipientsInCampaign = (id: string, newRecipients: CampaignRecipientRecord[]) => {
    setCampaigns((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const existingEmails = new Set(c.recipients.map((r) => r.leadEmail.toLowerCase()));
        const uniqueNew = newRecipients.filter(
          (r) => !existingEmails.has(r.leadEmail.toLowerCase()),
        );
        return { ...c, recipients: [...uniqueNew, ...c.recipients] };
      }),
    );
    if (apiConnected && newRecipients.length > 0) {
      apiFetch(`/campaigns/${id}/recipients`, {
        method: 'POST',
        body: JSON.stringify({ emails: newRecipients.map((r) => r.leadEmail) }),
      }).catch(() => {});
    }
  };

  return (
    <WorkspaceContext.Provider
      value={{
        apiConnected,
        isLoading,
        isRefreshing,
        lastRefreshedAt,
        refreshWorkspace,
        leads,
        setLeads,
        customLeadColumns,
        setCustomLeadColumns,
        lists,
        setLists,
        warmupPlans,
        setWarmupPlans,
        senders,
        setSenders,
        templates,
        setTemplates,
        campaigns,
        setCampaigns,
        replies: replies.map(reply => pendingReplyReads[reply.id] === undefined
          ? reply
          : { ...reply, isRead: pendingReplyReads[reply.id] }),
        setReplies,
        saveReplyReadState,
        suppressions,
        setSuppressions,
        updateCampaignStatus,
        updateCampaignDelay,
        enrollRecipientsInCampaign,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
