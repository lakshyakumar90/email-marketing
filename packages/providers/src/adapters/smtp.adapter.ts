import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer, { type Transporter } from 'nodemailer';
import type {
  EmailProviderAdapter,
  OutboundEmailMessage,
  SendEmailResult,
  SmtpCredentials,
} from '../types';

export class SmtpRejectionError extends Error {
  constructor(readonly responseCode: number, readonly mailboxNotFound = false) {
    super(`SMTP rejected the submission (${responseCode})`);
  }

  get retryable() {
    return this.responseCode < 500;
  }
}

export class SmtpAdapter implements EmailProviderAdapter {
  readonly provider = 'smtp' as const;
  private readonly transporter: Transporter;

  constructor(private readonly credentials: SmtpCredentials) {
    const options = {
      host: credentials.host,
      port: credentials.port,
      secure: credentials.secure,
      pool: true as const,
      maxConnections: 5,
      maxMessages: 100,
      maxRequeues: 0,
      auth: credentials.user
        ? { user: credentials.user, pass: credentials.pass }
        : undefined,
    };
    this.transporter = nodemailer.createTransport(options);
  }

  private inbox() {
    const c = this.credentials;
    const host = c.imapHost ?? (c.host === 'smtp.gmail.com' ? 'imap.gmail.com' : undefined);
    if (!host) return;
    return new ImapFlow({host, port: c.imapPort ?? 993, secure: true, auth: {user: c.user, pass: c.pass}, logger: false});
  }

  async fetchRepliesSince(since: Date) {
    const client = this.inbox();
    if (!client) throw new Error('IMAP is not configured');
    try {
      await client.connect();
      const folders = (await client.list()).filter(folder => folder.path === 'INBOX' || ['\\All', '\\Junk'].includes(folder.specialUse ?? ''));
      const result: import('../types').InboundReplyMessage[] = [];
      const seen = new Set<string>();
      for (const folder of folders) {
      const lock = await client.getMailboxLock(folder.path);
      try {

        for await (const item of client.fetch({since}, {source: true, uid: true})) {
          if (!item.source) continue;
          const mail = await simpleParser(item.source);
          const id = mail.messageId ?? `${folder.path}:${item.uid}`;
          if (seen.has(id)) continue;
          seen.add(id);
          result.push({providerMessageId: id, fromEmail: mail.from?.value[0]?.address ?? '', subject: mail.subject ?? '', bodyText: mail.text ?? '', bodyHtml: mail.html || undefined, inReplyTo: mail.inReplyTo, references: typeof mail.references === 'string' ? [mail.references] : mail.references, receivedAt: mail.date ?? new Date()});
        }
      } finally { lock.release(); }
      }
      return result;
    } finally { await client.logout().catch(() => {}); }
  }

  async verifyConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.transporter.verify();
      const inbox = this.inbox();
      if (inbox) {
        try { await inbox.connect(); }
        finally { await inbox.logout().catch(() => {}); }
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async send(message: OutboundEmailMessage): Promise<SendEmailResult> {
    try {
      const info = await this.transporter.sendMail({
        from: `"${message.fromName}" <${message.fromEmail}>`,
        to: message.toEmail,
        replyTo: message.replyTo ?? message.fromEmail,
        subject: message.subject,
        html: message.html,
        text: message.text,
        messageId: message.messageIdHeader,
        inReplyTo: message.inReplyTo,
        references: message.references,
        headers: message.headers,
      });
      return { providerMessageId: info.messageId, acceptedAt: new Date() };
    } catch (error) {
      const rejection = error as { responseCode?: number; response?: string; command?: string };
      const code = rejection?.responseCode;
      if (typeof code === 'number' && Number.isInteger(code) && code >= 400 && code < 600 &&
          rejection.response?.startsWith(String(code))) {
        const mailboxNotFound = code >= 500 && rejection.command === 'RCPT TO' &&
          /^5\d{2}[ -]5\.1\.1\b/.test(rejection.response);
        throw new SmtpRejectionError(code, mailboxNotFound);
      }
      throw error;
    }
  }
}
