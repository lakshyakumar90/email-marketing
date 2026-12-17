const API_BASE = '/api/v1';

// Keep each tab independent. Changing the selection reloads all cached workspace data.
export const viewUser = new URLSearchParams(window.location.search).get('viewUser') || '';
export function scopedPath(path: string) {
  if (!viewUser || !/^\/(?:leads|lists|campaigns|templates|senders|analytics|unibox)(?:[/?]|$)/.test(path)) return path;
  return path + (path.includes('?') ? '&' : '?') + 'viewUser=' + encodeURIComponent(viewUser);
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${scopedPath(path)}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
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
