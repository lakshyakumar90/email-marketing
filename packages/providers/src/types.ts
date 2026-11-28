import type { ProviderType } from '@mailforge/shared';

export interface OutboundEmailMessage {
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  toEmail: string;
  subject: string;
  html: string;
  text?: string;
  messageIdHeader: string; // Deterministic RFC 5322 Message-ID for Unibox threading
  inReplyTo?: string;
  references?: string[];
  headers?: Record<string, string>;
}

export interface SendEmailResult {
  providerMessageId: string;
  acceptedAt: Date;
}

export interface InboundReplyMessage {
  providerMessageId: string;
  providerThreadId?: string;
  fromEmail: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  inReplyTo?: string;
  references?: string[];
  receivedAt: Date;
}

export interface EmailProviderAdapter {
  readonly provider: ProviderType;
  verifyConnection(): Promise<{ ok: boolean; error?: string }>;
  send(message: OutboundEmailMessage): Promise<SendEmailResult>;
  fetchRepliesSince?(since: Date): Promise<InboundReplyMessage[]>;
}

export interface SmtpCredentials {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  imapHost?: string;
  imapPort?: number;
}

export interface GmailOAuthCredentials {
  accessToken: string;
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}

export interface OutlookGraphCredentials {
  accessToken: string;
  refreshToken: string;
  tenantId: string;
}

export interface AwsSesCredentials {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  configurationSetName?: string;
}
