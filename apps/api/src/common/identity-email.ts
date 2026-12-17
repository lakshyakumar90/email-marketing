import { randomUUID } from 'node:crypto';
import { createEmailProvider } from '@mailforge/providers';
import { z } from 'zod';

export async function sendIdentityLink(input: {
  email: string;
  origin: string;
  purpose: 'invite' | 'reset';
  token: string;
}) {
  const smtp = z.object({
    host: z.string().min(1),
    port: z.coerce.number().int().min(1).max(65535),
    from: z.string().email(),
  }).parse({
    host: process.env.AUTH_SMTP_HOST,
    port: process.env.AUTH_SMTP_PORT ?? '587',
    from: process.env.AUTH_SMTP_FROM,
  });
  const url = new URL('/', input.origin);
  url.hash = new URLSearchParams({ [input.purpose]: input.token }).toString();
  const invitation = input.purpose === 'invite';
  const transport = createEmailProvider('smtp', {
    host: smtp.host,
    port: smtp.port,
    secure: process.env.AUTH_SMTP_SECURE === 'true',
    user: process.env.AUTH_SMTP_USER,
    pass: process.env.AUTH_SMTP_PASSWORD,
  });
  const label = invitation ? 'Accept invitation' : 'Reset password';
  await transport.send({
    fromEmail: smtp.from,
    fromName: 'ChimpMail',
    toEmail: input.email,
    subject: invitation ? 'ChimpMail workspace invitation' : 'ChimpMail password reset',
    messageIdHeader: `<mf-identity-${randomUUID()}@${smtp.from.split('@')[1]}>`,
    html: `<p><a href="${url.href}">${label}</a></p>`,
  });
}
