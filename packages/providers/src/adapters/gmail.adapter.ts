import { gmailReplies } from '../inbound';
import type {
  EmailProviderAdapter,
  GmailOAuthCredentials,
  OutboundEmailMessage,
  SendEmailResult,
} from '../types';

function encodeRfc2822Base64Url(message: OutboundEmailMessage): string {
  const lines = [
    `From: "${message.fromName}" <${message.fromEmail}>`,
    `To: ${message.toEmail}`,
    `Reply-To: ${message.replyTo ?? message.fromEmail}`,
    `Subject: ${message.subject}`,
    `Message-ID: ${message.messageIdHeader}`,
    ...(message.inReplyTo ? [`In-Reply-To: ${message.inReplyTo}`] : []),
    ...(message.references?.length ? [`References: ${message.references.join(' ')}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="UTF-8"',
    '',
    message.html,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

export class GmailApiAdapter implements EmailProviderAdapter {
  readonly provider = 'gmail' as const;

  constructor(private readonly credentials: GmailOAuthCredentials) {}

  fetchRepliesSince(since:Date) { return gmailReplies(this.credentials.accessToken,since); }

  async verifyConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
        headers: { Authorization: `Bearer ${this.credentials.accessToken}` },
      });
      if (!res.ok) {
        return { ok: false, error: `Gmail API HTTP ${res.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async send(message: OutboundEmailMessage): Promise<SendEmailResult> {
    const raw = encodeRfc2822Base64Url(message);
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.credentials.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Gmail send failed (${res.status}): ${body}`);
    }

    const data = (await res.json()) as { id: string };
    return {
      providerMessageId: data.id,
      acceptedAt: new Date(),
    };
  }
}
