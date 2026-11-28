const API_BASE = '/api/v1';
const DEFAULT_WS = '00000000-0000-0000-0000-000000000001';

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'x-workspace-id': DEFAULT_WS,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`API ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

export interface LeadItem {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  website: string | null;
  phone: string | null;
  status: string;
  lists: string[];
}

export interface SenderItem {
  id: string;
  provider: 'gmail' | 'outlook' | 'smtp' | 'ses';
  fromName: string;
  fromEmail: string;
  trackingDomain: string | null;
  dailyLimit: number;
  warmupEnabled: boolean;
  warmupPlanId: string | null;
  warmupDay: number;
  healthScore: number;
  isActive: boolean;
  createdAt: string;
  sentToday: number;
}

export interface SenderVerification {
  connection: { ok: boolean; error?: string };
  dns: {
    domain: string;
    hasSpf: boolean;
    hasDmarc: boolean;
    spfRecord: string | null;
    dmarcRecord: string | null;
  };
}

export interface ReplyItem {
  id: string;
  fromEmail: string;
  leadName: string;
  campaignName: string;
  templateName: string;
  senderEmail: string;
  subject: string;
  snippet: string;
  category: 'interested' | 'out_of_office' | 'not_interested' | 'unsubscribe';
  receivedAt: string;
  isRead: boolean;
}
