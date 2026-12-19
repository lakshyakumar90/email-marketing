import { EventEmitter } from 'node:events';
import net from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { validateEmailPreSend } from './email-validator';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('checks DNS without opening port 25 on an MX-only deployment', async () => {
  vi.stubEnv('MAILFORGE_VERIFICATION_MODE', 'mx');
  const connect = vi.spyOn(net, 'createConnection').mockImplementation(() => { throw new Error('blocked'); });
  const check = (exchange: string) => validateEmailPreSend('person@example.org', {
    verifySmtp: true, resolveMxFn: async () => [{ exchange, priority: 0 }],
  });
  expect(await check('mx.example.org')).toMatchObject({ safeToSend: true, smtpVerified: null, hasMxRecord: true });
  expect(await check('.')).toMatchObject({ safeToSend: false, reason: 'missing_mx_record' });
  expect(connect).not.toHaveBeenCalled();
});

it('blocks transient DNS failures without declaring the mailbox dead', async () => {
  const report = await validateEmailPreSend('person@example.org', {
    verifySmtp: true,
    resolveMxFn: async () => { throw Object.assign(new Error(), { code: 'ETIMEOUT' }); },
  });
  expect(report).toMatchObject({ safeToSend: false, reason: 'dns_pending', hasMxRecord: null });
});

it.each([
  ['250 accepted', '550 5.1.1 unknown', null],
  ['250 accepted', '250 accepted', 'accept_all'],
  ['250 accepted', '451 busy', 'smtp_unconfirmed'],
  ['250 accepted', '550 5.7.1 policy', 'smtp_unconfirmed'],
  ['550 5.1.1 unknown', '', 'mailbox_not_found'],
  ['451 busy', '', 'smtp_unconfirmed'],
  ['timeout', '', 'smtp_unconfirmed'],
])('checks recipient %s and control %s', async (target, control, reason) => {
  const socket = new EventEmitter();
  const replies = ['250-mx\r\n250 OK', '250 OK', target, control];
  const write = vi.fn((command: string) => {
    if (command.startsWith('QUIT')) return;
    const reply = replies.shift();
    queueMicrotask(() => reply === 'timeout' ? socket.emit('timeout') : socket.emit('data', reply + '\r\n'));
  });
  vi.spyOn(net, 'createConnection').mockImplementation(() => {
    queueMicrotask(() => socket.emit('data', '220 hello\r\n'));
    return Object.assign(socket, { write, destroy: vi.fn(), setTimeout: vi.fn() }) as unknown as net.Socket;
  });
  const report = await validateEmailPreSend('person@example.org', {
    verifySmtp: true,
    resolveMxFn: async () => [{ exchange: 'mx.example.org', priority: 10 }],
  });
  expect(report).toMatchObject({ safeToSend: reason === null, reason });
  if (control) expect(write).toHaveBeenCalledWith(expect.stringMatching(/^RCPT TO:<verify-[\da-f-]+@example\.org>/));
  expect(write).not.toHaveBeenCalledWith(expect.stringContaining('DATA'));
});
