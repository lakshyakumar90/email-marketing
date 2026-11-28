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

const INITIAL_LISTS: ListRecord[] = [
  { id: 'list-saas', name: 'US SaaS Founders', description: 'Series A/B software founders in North America' },
  { id: 'list-agencies', name: 'Digital Agencies', description: 'Performance marketing & web studios' },
];

const INITIAL_CUSTOM_COLUMNS: string[] = ['Industry', 'City'];

const INITIAL_LEADS: LeadRecord[] = [
  {
    id: 'lead-1',
    email: 'sarah@acmeplumbing.com',
    firstName: 'Sarah',
    lastName: 'Jenkins',
    company: 'Acme Plumbing Co',
    website: 'https://acmeplumbing.com',
    phone: '+1 (512) 555-0192',
    status: 'active',
    lists: ['US SaaS Founders'],
    lastTemplate: 'SaaS Conversion Audit',
    customFields: { Industry: 'Home Services', City: 'Austin, TX' },
    createdAt: '2026-11-20',
  },
  {
    id: 'lead-2',
    email: 'marcus@brightflow.io',
    firstName: 'Marcus',
    lastName: 'Chen',
    company: 'BrightFlow Analytics',
    website: 'https://brightflow.io',
    phone: '+1 (415) 555-0148',
    status: 'active',
    lists: ['US SaaS Founders'],
    lastTemplate: 'SaaS Conversion Audit',
    customFields: { Industry: 'B2B SaaS', City: 'San Francisco, CA' },
    createdAt: '2026-11-21',
  },
  {
    id: 'lead-3',
    email: 'elena@northstarstudio.co',
    firstName: 'Elena',
    lastName: 'Rostova',
    company: 'NorthStar Studio',
    website: 'https://northstarstudio.co',
    phone: '+1 (312) 555-0174',
    status: 'active',
    lists: ['Digital Agencies'],
    lastTemplate: 'Agency Partnership Intro',
    customFields: { Industry: 'Marketing Agency', City: 'Chicago, IL' },
    createdAt: '2026-11-22',
  },
  {
    id: 'lead-4',
    email: 'david@kestrelops.com',
    firstName: 'David',
    lastName: 'Miller',
    company: 'Kestrel Ops',
    website: 'https://kestrelops.com',
    phone: '+1 (206) 555-0115',
    status: 'active',
    lists: [],
    lastTemplate: 'SaaS Conversion Audit',
    customFields: { Industry: 'DevOps', City: 'Seattle, WA' },
    createdAt: '2026-11-25',
  },
  {
    id: 'lead-5',
    email: 'priya@vervehealth.io',
    firstName: 'Priya',
    lastName: 'Nair',
    company: 'Verve Health',
    website: 'https://vervehealth.io',
    phone: '+1 (646) 555-0133',
    status: 'active',
    lists: [],
    customFields: { Industry: 'HealthTech', City: 'New York, NY' },
    createdAt: '2026-11-26',
  },
];

const INITIAL_WARMUP_PLANS: WarmupPlanRecord[] = [
  {
    id: 'wp-safe',
    name: 'Conservative 14-Day Ramp',
    description: 'Ideal for brand-new Gmail/Outlook domains (starts at 5/day, caps at 50/day).',
    startDailyLimit: 5,
    dailyIncrement: 4,
    maxDailyLimit: 50,
    daySchedule: {
      1: 5, 2: 8, 3: 12, 4: 15, 5: 18, 6: 22, 7: 25,
      8: 28, 9: 32, 10: 35, 11: 38, 12: 42, 13: 46, 14: 50,
    },
  },
  {
    id: 'wp-scale',
    name: 'Aged Domain Scale-Up',
    description: 'Faster ramp for domains > 90 days old with verified SPF/DKIM/DMARC.',
    startDailyLimit: 15,
    dailyIncrement: 10,
    maxDailyLimit: 120,
    daySchedule: {
      1: 15, 2: 25, 3: 35, 4: 45, 5: 55, 6: 65, 7: 75,
      8: 85, 9: 95, 10: 105, 11: 110, 12: 115, 13: 120, 14: 120,
    },
  },
];

const INITIAL_SENDERS: SenderRecord[] = [
  {
    id: 'snd-1',
    provider: 'gmail',
    fromName: 'Lakshya Kumar',
    fromEmail: 'lakshya@outreach-mailforge.io',
    replyToEmail: 'lakshya@outreach-mailforge.io',
    dailyLimit: 50,
    sentToday: 25, // Reached Day 7 cap (25/25) to demonstrate Priority #1 next-day reply scheduling!
    warmupEnabled: true,
    warmupDay: 7,
    warmupPlanId: 'wp-safe',
    spfOk: true,
    dmarcOk: true,
    isActive: true,
  },
  {
    id: 'snd-2',
    provider: 'ses',
    fromName: 'MailForge Growth',
    fromEmail: 'growth@mailforge-campaigns.com',
    replyToEmail: 'replies@mailforge-campaigns.com',
    dailyLimit: 120,
    sentToday: 62,
    warmupEnabled: true,
    warmupDay: 11,
    warmupPlanId: 'wp-scale',
    spfOk: true,
    dmarcOk: true,
    isActive: true,
  },
];

const INITIAL_TEMPLATES: TemplateRecord[] = [
  {
    id: 'tpl-1',
    name: 'SaaS Conversion Audit',
    subject: '{Quick idea|Thought} for {{business_name}}',
    htmlContent: `<h1>Quick website audit for {{business_name}}</h1>
<p>Hi {{first_name | default: "there"}},</p>
<p>I was reviewing <strong>{{domain}}</strong> and spotted three quick conversion improvements that typically lift demo bookings by 15–25%.</p>
<ul>
  <li>Streamlining the hero CTA above the fold</li>
  <li>Adding instant social proof right below the fold</li>
  <li>Cutting checkout/form friction from 6 fields down to 2</li>
</ul>
<p>Would you like me to send over the 2-minute teardown video for <strong>{{business_name}}</strong>?</p>
<p><a href="https://mailforge.io/audit/{{business_slug}}" data-mailforge-cta="true" style="display:inline-block;padding:10px 20px;background-color:#171717;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600;">View 2-Minute Audit</a></p>
<p>Best,<br/>Lakshya</p>
${DEFAULT_UNSUBSCRIBE_FOOTER}`,
    updatedAt: '2026-11-28',
  },
  {
    id: 'tpl-2',
    name: 'Agency Partnership Intro',
    subject: 'White-label deliverability for {{business_name}}',
    htmlContent: `<h2>Scale client outreach without bot-inflated metrics</h2>
<p>Hey {{first_name | default: "there"}},</p>
<p>Many agencies running outbound for clients see 60%+ open rates that are actually Apple MPP and security link scanners.</p>
<p>We built MailForge to separate verified human engagement from automated scanners across unlimited sender inboxes.</p>
<p><a href="https://mailforge.io/agencies/{{business_slug}}" data-mailforge-cta="true" style="display:inline-block;padding:10px 20px;background-color:#171717;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600;">Explore Agency Partner Kit</a></p>
<p>Cheers,<br/>Lakshya</p>
${DEFAULT_UNSUBSCRIBE_FOOTER}`,
    updatedAt: '2026-11-27',
  },
];

const INITIAL_CAMPAIGNS: CampaignRecord[] = [
  {
    id: 'camp-1',
    name: 'Q4 SaaS Conversion Outreach',
    status: 'running',
    templateId: 'tpl-1',
    targetAllLeads: false,
    listIds: ['list-saas'],
    senderIds: ['snd-1', 'snd-2'],
    trackOpens: true,
    trackClicks: true,
    enableHoneypot: true,
    minDelaySeconds: 60,
    createdAt: '2026-11-24',
    startedAt: '2026-11-24 09:00 UTC',
    sentCount: 142,
    humanOpenCount: 68,
    botOpenCount: 39,
    humanClickCount: 24,
    botClickCount: 18,
    replyCount: 14,
    bounceCount: 2,
    unsubscribeCount: 1,
    botBreakdown: {
      appleMpp: 29,
      securityScanners: 14,
      honeypotTraps: 9,
      sub5sBursts: 5,
    },
    recipients: [
      {
        id: 'rec-1',
        leadEmail: 'sarah@acmeplumbing.com',
        leadName: 'Sarah Jenkins',
        company: 'Acme Plumbing Co',
        senderEmail: 'lakshya@outreach-mailforge.io',
        status: 'replied',
        sentAt: '2026-11-27 14:12',
      },
      {
        id: 'rec-2',
        leadEmail: 'marcus@brightflow.io',
        leadName: 'Marcus Chen',
        company: 'BrightFlow Analytics',
        senderEmail: 'growth@mailforge-campaigns.com',
        status: 'clicked',
        sentAt: '2026-11-27 14:18',
      },
      {
        id: 'rec-3',
        leadEmail: 'david@kestrelops.com',
        leadName: 'David Miller',
        company: 'Kestrel Ops',
        senderEmail: 'lakshya@outreach-mailforge.io',
        status: 'opened',
        sentAt: '2026-11-27 14:25',
        botFiltered: true,
      },
    ],
  },
  {
    id: 'camp-2',
    name: 'Digital Agencies Partner Drive',
    status: 'paused',
    templateId: 'tpl-2',
    targetAllLeads: false,
    listIds: ['list-agencies'],
    senderIds: ['snd-2'],
    trackOpens: true,
    trackClicks: true,
    enableHoneypot: true,
    minDelaySeconds: 120,
    createdAt: '2026-11-26',
    startedAt: '2026-11-26 11:30 UTC',
    sentCount: 64,
    humanOpenCount: 29,
    botOpenCount: 15,
    humanClickCount: 11,
    botClickCount: 7,
    replyCount: 6,
    bounceCount: 1,
    unsubscribeCount: 0,
    botBreakdown: {
      appleMpp: 12,
      securityScanners: 6,
      honeypotTraps: 3,
      sub5sBursts: 1,
    },
    recipients: [
      {
        id: 'rec-4',
        leadEmail: 'elena@northstarstudio.co',
        leadName: 'Elena Rostova',
        company: 'NorthStar Studio',
        senderEmail: 'growth@mailforge-campaigns.com',
        status: 'replied',
        sentAt: '2026-11-27 16:05',
      },
    ],
  },
];

const INITIAL_REPLIES: ReplyThreadRecord[] = [
  {
    id: 'rep-1',
    fromEmail: 'sarah@acmeplumbing.com',
    leadName: 'Sarah Jenkins',
    company: 'Acme Plumbing Co',
    campaignId: 'camp-1',
    campaignName: 'Q4 SaaS Conversion Outreach',
    templateId: 'tpl-1',
    templateName: 'SaaS Conversion Audit',
    senderId: 'snd-1',
    senderEmail: 'lakshya@outreach-mailforge.io',
    subject: 'Re: Quick idea for Acme Plumbing Co',
    snippet: 'Yes, please send over the 2-minute teardown video! Would love to review it with our team.',
    category: 'interested',
    receivedAt: '2026-11-28 09:42',
    isRead: false,
    messages: [
      {
        id: 'm-1',
        direction: 'outbound',
        sender: 'lakshya@outreach-mailforge.io',
        body: 'Hi Sarah, I was reviewing acmeplumbing.com and spotted three quick conversion improvements. Would you like me to send over the 2-minute teardown video?',
        sentAt: '2026-11-27 14:12',
        deliveryStatus: 'sent',
      },
      {
        id: 'm-2',
        direction: 'inbound',
        sender: 'sarah@acmeplumbing.com',
        body: 'Yes, please send over the 2-minute teardown video! Would love to review it with our team this Thursday.',
        sentAt: '2026-11-28 09:42',
      },
    ],
  },
  {
    id: 'rep-2',
    fromEmail: 'elena@northstarstudio.co',
    leadName: 'Elena Rostova',
    company: 'NorthStar Studio',
    campaignId: 'camp-2',
    campaignName: 'Digital Agencies Partner Drive',
    templateId: 'tpl-2',
    templateName: 'Agency Partnership Intro',
    senderId: 'snd-2',
    senderEmail: 'growth@mailforge-campaigns.com',
    subject: 'Re: White-label deliverability for NorthStar Studio',
    snippet: 'We run outbound for 12 client domains right now. Can you share pricing for multi-workspace?',
    category: 'interested',
    receivedAt: '2026-11-28 08:15',
    isRead: false,
    messages: [
      {
        id: 'm-3',
        direction: 'outbound',
        sender: 'growth@mailforge-campaigns.com',
        body: 'Hey Elena, we built MailForge to separate verified human engagement from automated scanners across unlimited sender inboxes.',
        sentAt: '2026-11-27 16:05',
        deliveryStatus: 'sent',
      },
      {
        id: 'm-4',
        direction: 'inbound',
        sender: 'elena@northstarstudio.co',
        body: 'We run outbound for 12 client domains right now. Can you share pricing for multi-workspace and how the honeypot filter works?',
        sentAt: '2026-11-28 08:15',
      },
    ],
  },
  {
    id: 'rep-3',
    fromEmail: 'marcus@brightflow.io',
    leadName: 'Marcus Chen',
    company: 'BrightFlow Analytics',
    campaignId: 'camp-1',
    campaignName: 'Q4 SaaS Conversion Outreach',
    templateId: 'tpl-1',
    templateName: 'SaaS Conversion Audit',
    senderId: 'snd-2',
    senderEmail: 'growth@mailforge-campaigns.com',
    subject: 'Automatic reply: Quick idea for BrightFlow Analytics',
    snippet: 'I am out of the office attending SaaStr until Dec 3 with limited access to email.',
    category: 'out_of_office',
    receivedAt: '2026-11-27 17:30',
    isRead: true,
    messages: [
      {
        id: 'm-5',
        direction: 'inbound',
        sender: 'marcus@brightflow.io',
        body: 'Thanks for your note. I am out of the office attending SaaStr until Dec 3 with limited access to email.',
        sentAt: '2026-11-27 17:30',
      },
    ],
  },
];

const INITIAL_SUPPRESSION: SuppressionRecord[] = [
  { id: 'sup-1', pattern: 'optout@example.com', reason: 'unsubscribe', createdAt: '2026-11-24' },
  { id: 'sup-2', pattern: '@competitor-corp.com', reason: 'manual', createdAt: '2026-11-25' },
  { id: 'sup-3', pattern: 'dead-mailbox@oldco.net', reason: 'hard_bounce', createdAt: '2026-11-26' },
];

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
  const [leads, setLeads] = useState<LeadRecord[]>(INITIAL_LEADS);
  const [customLeadColumns, setCustomLeadColumns] = useState<string[]>(INITIAL_CUSTOM_COLUMNS);
  const [lists, setLists] = useState<ListRecord[]>(INITIAL_LISTS);
  const [warmupPlans, setWarmupPlans] = useState<WarmupPlanRecord[]>(INITIAL_WARMUP_PLANS);
  const [senders, setSenders] = useState<SenderRecord[]>(INITIAL_SENDERS);
  const [templates, setTemplates] = useState<TemplateRecord[]>(INITIAL_TEMPLATES);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>(INITIAL_CAMPAIGNS);
  const [replies, setReplies] = useState<ReplyThreadRecord[]>(INITIAL_REPLIES);
  const [suppressions, setSuppressions] = useState<SuppressionRecord[]>(INITIAL_SUPPRESSION);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ totalSent: number }>('/analytics/overview')
      .then(() => {
        if (!cancelled) setApiConnected(true);
      })
      .catch(() => {
        if (!cancelled) setApiConnected(false);
      });
    return () => {
      cancelled = true;
    };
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
