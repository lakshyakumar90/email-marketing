import nodemailer, { type Transporter } from 'nodemailer';
import type {
  EmailProviderAdapter,
  OutboundEmailMessage,
  SendEmailResult,
  SmtpCredentials,
} from '../types';

export class SmtpAdapter implements EmailProviderAdapter {
  readonly provider = 'smtp' as const;
  private readonly transporter: Transporter;

  constructor(credentials: SmtpCredentials) {
    this.transporter = nodemailer.createTransport({
      host: credentials.host,
      port: credentials.port,
      secure: credentials.secure,
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      auth: credentials.user
        ? { user: credentials.user, pass: credentials.pass }
        : undefined,
    });
  }

  async verifyConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.transporter.verify();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async send(message: OutboundEmailMessage): Promise<SendEmailResult> {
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

    return {
      providerMessageId: info.messageId,
      acceptedAt: new Date(),
    };
  }
}
