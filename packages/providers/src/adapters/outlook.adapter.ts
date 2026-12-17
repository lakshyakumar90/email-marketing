import { graphReplies } from '../inbound';
import type {
  EmailProviderAdapter,
  OutboundEmailMessage,
  OutlookGraphCredentials,
  SendEmailResult,
} from '../types';

export class OutlookGraphAdapter implements EmailProviderAdapter {
  readonly provider = 'outlook' as const;

  constructor(private readonly credentials: OutlookGraphCredentials) {}

  fetchRepliesSince(since:Date) { return graphReplies(this.credentials.accessToken,since); }

  async verifyConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${this.credentials.accessToken}` },
      });
      if (!res.ok) {
        return { ok: false, error: `Microsoft Graph HTTP ${res.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async send(message: OutboundEmailMessage): Promise<SendEmailResult> {
    const res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.credentials.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          subject: message.subject,
          body: {
            contentType: 'HTML',
            content: message.html,
          },
          toRecipients: [{ emailAddress: { address: message.toEmail } }],
          internetMessageHeaders: [
            { name: 'X-MailForge-Message-ID', value: message.messageIdHeader },
            ...Object.entries(message.headers ?? {}).map(([name, value]) => ({ name, value })),
          ],
        },
        saveToSentItems: true,
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Outlook Graph send failed (${res.status}): ${body}`);
    }

    return {
      providerMessageId: message.messageIdHeader,
      acceptedAt: new Date(),
    };
  }
}
