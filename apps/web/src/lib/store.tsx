import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch } from './api';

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

export interface ListRecord {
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

export interface SenderRecord {
  id: string;
  provider: 'gmail' | 'outlook' | 'smtp' | 'ses';
  fromName: string;
  fromEmail: string;
  replyToEmail: string;
  dailyLimit: number;
  sentToday: number;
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
  id: string;
  leadEmail: string;
  leadName: string;
  company: string;
  senderEmail: string;
  status: 'sent' | 'opened' | 'clicked' | 'replied' | 'bounced' | 'queued' | 'unsubscribed';
  sentAt: string | null;
  openCount?: number; clickCount?: number; filteredCount?: number;
  botFiltered?: boolean;
}

export interface CampaignRecord {
  id: string;
  name: string;
  status: 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';
  templateId: string;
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
  category: 'interested' | 'out_of_office' | 'not_interested' | 'unsubscribe';
  receivedAt: string;
  isRead: boolean;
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

export const DEFAULT_UNSUBSCRIBE_FOOTER = `<div data-mailforge-unsubscribe="true" style="margin-top:32px;padding-top:20px;border-top:1px solid #e5e5e5;text-align:center;font-family:'DM Sans',-apple-system,BlinkMacSystemFont,sans-serif;font-size:12px;line-height:1.5;color:#737373;">
  <p style="margin:0 0 10px 0;">Don't want to receive these emails anymore? You can opt out in one click.</p>
  <a href="{{unsubscribe_url}}" style="display:inline-block;padding:6px 14px;border:1px solid #d4d4d4;border-radius:6px;color:#404040;text-decoration:none;font-weight:500;font-size:12px;">Unsubscribe</a>
</div>`;

type ApiLead = {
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
};

function mapLead(r: ApiLead): LeadRecord {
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
    customFields,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt.slice(0, 10) : '',
  };
}

function mapSender(r: {
  spfOk?: boolean; dmarcOk?: boolean;
  id: string;
  provider: string;
  fromName: string;
  fromEmail: string;
  dailyLimit: number;
  sentToday: number;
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
    warmupEnabled: Boolean(r.warmupEnabled),
    warmupDay: r.warmupDay ?? 1,
    warmupPlanId: r.warmupPlanId ?? null,
    spfOk: r.spfOk ?? false,
    dmarcOk: r.dmarcOk ?? false,
    isActive: Boolean(r.isActive),
  };
}

function mapCampaign(r: Record<string, unknown>): CampaignRecord {
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  return {
    id: String(r.id),
    name: String(r.name ?? 'Untitled campaign'),
    status: (['draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled'].includes(
      String(r.status),
    )
      ? String(r.status)
      : 'draft') as CampaignRecord['status'],
    templateId: String(r.templateId ?? ''),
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
      openCount: Number(item.openCount ?? 0), clickCount: Number(item.clickCount ?? 0), filteredCount: Number(item.filteredCount ?? 0),
      id: String(item.id), leadEmail: String(item.email ?? ''), leadName: String(item.firstName ?? ''), company: String(item.company ?? ''), senderEmail: String(item.senderEmail ?? ''), status: String(item.status) as CampaignRecipientRecord['status'], sentAt: item.sentAt ? String(item.sentAt) : null,
    })) : [],
  };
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
  suppressions: SuppressionRecord[];
  setSuppressions: React.Dispatch<React.SetStateAction<SuppressionRecord[]>>;
  updateCampaignStatus: (id: string, status: CampaignRecord['status']) => void;
  updateCampaignDelay: (id: string, minDelaySeconds: number) => void;
  enrollRecipientsInCampaign: (id: string, newRecipients: CampaignRecipientRecord[]) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [apiConnected, setApiConnected] = useState(false);
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [customLeadColumns, setCustomLeadColumns] = useState<string[]>([]);
  const [lists, setLists] = useState<ListRecord[]>([]);
  const [warmupPlans, setWarmupPlans] = useState<WarmupPlanRecord[]>([]);
  const [senders, setSenders] = useState<SenderRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [replies, setReplies] = useState<ReplyThreadRecord[]>([]);
  const [suppressions, setSuppressions] = useState<SuppressionRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      const [leadsRes, listsRes, sendersRes, plansRes, templatesRes, campaignsRes, repliesRes, suppRes] =
        await Promise.all([
          loadApiData<{ items: ApiLead[] }>('/leads', { items: [] }),
          loadApiData<Array<{ id: string; name: string; description: string | null }>>('/lists', []),
          loadApiData<Array<Parameters<typeof mapSender>[0]>>('/senders', []),
          loadApiData<Array<WarmupPlanRecord>>('/warmup-plans', []),
          loadApiData<Array<TemplateRecord>>('/templates', []),
          loadApiData<Array<Record<string, unknown>>>('/campaigns', []),
          loadApiData<ReplyThreadRecord[]>('/unibox/replies', []),
          loadApiData<SuppressionRecord[]>('/suppression', []),
        ]);
      if (cancelled) return;
      setLeads((leadsRes.items ?? []).map(mapLead));
      const columns = new Set<string>();
      (leadsRes.items ?? []).forEach((lead) =>
        Object.keys(lead.customFields ?? {}).forEach((key) => columns.add(key)),
      );
      const savedColumns = await loadApiData<string[] | null>("/leads/columns", null);
      setCustomLeadColumns(savedColumns ?? [...columns]);
      setLists(
        listsRes.map((l) => ({ id: l.id, name: l.name, description: l.description ?? '' })),
      );
      setSenders(sendersRes.map(mapSender));
      setWarmupPlans(plansRes);
      setTemplates(templatesRes);
      setCampaigns(campaignsRes.map(mapCampaign));
      setReplies(repliesRes);
      setSuppressions(suppRes);
      setApiConnected(true);
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refreshReplies = async () => {
      try { const rows = await apiFetch<ReplyThreadRecord[]>('/unibox/replies'); if (!cancelled) setReplies(rows); } catch { /* Keep existing messages during network errors. */ }
    };
    const timer = setInterval(() => void refreshReplies(), 15000);
    window.addEventListener('focus', refreshReplies);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener('focus', refreshReplies); };
  }, []);

  const updateCampaignStatus = (id: string, status: CampaignRecord['status']) => {
    setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, status } : c)));
    if (apiConnected) {
      const action =
        status === 'paused'
          ? 'pause'
          : status === 'running'
            ? 'resume'
            : status === 'cancelled'
              ? 'cancel'
              : null;
      if (action) {
        apiFetch(`/campaigns/${id}/${action}`, { method: 'POST' }).catch(() => {});
      }
    }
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
        replies,
        setReplies,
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
