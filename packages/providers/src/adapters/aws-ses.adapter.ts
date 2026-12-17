import { SESv2Client, SendEmailCommand, GetAccountCommand } from '@aws-sdk/client-sesv2';
import type {
  AwsSesCredentials,
  EmailProviderAdapter,
  OutboundEmailMessage,
  SendEmailResult,
} from '../types';

export class AwsSesAdapter implements EmailProviderAdapter {
  readonly provider = 'ses' as const;
  private readonly client: SESv2Client;
  private readonly configurationSetName?: string;

  constructor(credentials: AwsSesCredentials) {
    this.client = new SESv2Client({
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
      },
    });
    this.configurationSetName = credentials.configurationSetName;
  }

  async verifyConnection(): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.client.send(new GetAccountCommand({}));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async send(message: OutboundEmailMessage): Promise<SendEmailResult> {
    const command = new SendEmailCommand({
      FromEmailAddress: `"${message.fromName}" <${message.fromEmail}>`,
      ReplyToAddresses: [message.replyTo ?? message.fromEmail],
      Destination: {
        ToAddresses: [message.toEmail],
      },
      ConfigurationSetName: this.configurationSetName,
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: {
            Html: { Data: message.html, Charset: 'UTF-8' },
            ...(message.text ? { Text: { Data: message.text, Charset: 'UTF-8' } } : {}),
          },
          Headers: [
            { Name: 'X-MailForge-Message-ID', Value: message.messageIdHeader },
            ...Object.entries(message.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
          ],
        },
      },
    });

    const response = await this.client.send(command);
    return {
      providerMessageId: response.MessageId ?? message.messageIdHeader,
      acceptedAt: new Date(),
    };
  }
}
