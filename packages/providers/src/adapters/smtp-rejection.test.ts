import { afterEach, expect, it, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { SmtpAdapter } from './smtp.adapter';

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ['RCPT TO', '550 5.1.1 Unknown user', true, 0],
  ['DATA', '550 5.1.1 Rejected', false, 0],
  ['DATA', '550-5.7.1 Policy block\r\n550 5.7.1 user@example.org', false, 3600000],
  ['MAIL FROM', '550 5.4.5 Daily user sending limit exceeded', false, 86400000],
  ['RCPT TO', '550 Refused', false, 0],
])('classifies %s %s without delivering mail', async (command, response, mailboxNotFound, cooldownMs) => {
  vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
    sendMail: vi.fn().mockRejectedValue({ command, response, responseCode: 550 }),
  } as never);
  const adapter = new SmtpAdapter({ host: 'localhost', port: 25, secure: false, user: '', pass: '' });
  const result = adapter.send({ fromName: 'Test', fromEmail: 'from@example.org', toEmail: 'user@example.org',
    subject: 'Test', html: 'Test', messageIdHeader: '<test@example.org>' });
  await expect(result).rejects.toMatchObject({ mailboxNotFound, cooldownMs, retryable: false,
    message: expect.stringContaining(response.split(' ')[1]) });
  await expect(result).rejects.toHaveProperty('message', expect.not.stringContaining('user@example.org'));
});
