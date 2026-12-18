import { resolveMx as defaultResolveMx } from 'node:dns/promises';
import type { MxRecord } from 'node:dns';
import net from 'node:net';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.org',
  'guerrillamail.net',
  'tempmail.com',
  'temp-mail.org',
  'tempmailo.com',
  '10minutemail.com',
  'yopmail.com',
  'trashmail.com',
  'throwawaymail.com',
  'sharklasers.com',
  'maildrop.cc',
  'getnada.com',
  'dispostable.com',
  'fakeinbox.com',
  'mohmal.com',
  'burnermail.io',
]);

const ROLE_LOCAL_PARTS = new Set([
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'postmaster',
  'abuse',
  'mailer-daemon',
  'mail-daemon',
  'bounce',
  'bounces',
]);

export interface EmailValidationReport {
  email: string;
  validSyntax: boolean;
  isDisposable: boolean;
  isRoleAddress: boolean;
  hasMxRecord: boolean | null;
  smtpVerified: boolean | null;
  safeToSend: boolean;
  reason: string | null;
}

export interface EmailValidationOptions {
  checkMx?: boolean;
  verifySmtp?: boolean;
  smtpTimeoutMs?: number;
  resolveMxFn?: (domain: string) => Promise<MxRecord[]>;
}

/**
 * Performs a lightweight SMTP RCPT TO handshake against the highest-priority MX host.
 * Returns `true` if accepted (250/251), `false` if permanently rejected (550-554),
 * or `null` when inconclusive (timeout, port 25 blocked, or 4xx greylisting).
 */
async function probeSmtpMailbox(
  mxHost: string,
  email: string,
  timeoutMs = 4000,
): Promise<boolean | null> {
  return new Promise((resolve) => {
    let settled = false;
    let stage: 'greeting' | 'ehlo' | 'mail' | 'rcpt' | 'done' = 'greeting';
    let buffer = '';

    const socket = net.createConnection({ host: mxHost, port: 25 });
    const finish = (result: boolean | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.setTimeout(timeoutMs);

    const handleLine = (line: string) => {
      const code = Number(line.slice(0, 3));
      if (!Number.isFinite(code)) return;
      // Wait for final line of multi-line SMTP response (space after 3-digit code)
      if (line.length > 3 && line[3] === '-') return;

      const ehloDomain = process.env.VERIFICATION_DOMAIN?.trim() || 'chimpmail.store';

      if (stage === 'greeting') {
        if (code === 220) {
          stage = 'ehlo';
          socket.write(`EHLO ${ehloDomain}\r\n`);
        } else {
          finish(null);
        }
      } else if (stage === 'ehlo') {
        if (code >= 200 && code < 300) {
          stage = 'mail';
          socket.write(`MAIL FROM:<verify@${ehloDomain}>\r\n`);
        } else {
          finish(null);
        }
      } else if (stage === 'mail') {
        if (code >= 200 && code < 300) {
          stage = 'rcpt';
          socket.write(`RCPT TO:<${email}>\r\n`);
        } else {
          finish(null);
        }
      } else if (stage === 'rcpt') {
        stage = 'done';
        socket.write('QUIT\r\n');
        if (code === 250 || code === 251) {
          clearTimeout(timer);
          finish(true);
        } else if (code >= 550 && code <= 559) {
          clearTimeout(timer);
          finish(false);
        } else {
          clearTimeout(timer);
          finish(null);
        }
      }
    };

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) handleLine(line.trim());
      }
    });

    socket.on('timeout', () => {
      clearTimeout(timer);
      finish(null);
    });
    socket.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      finish(null);
    });
  });
}

export async function validateEmailPreSend(
  rawEmail: string,
  options: EmailValidationOptions = {},
): Promise<EmailValidationReport> {
  const email = rawEmail.trim().toLowerCase();
  const validSyntax = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  if (!validSyntax) {
    return {
      email,
      validSyntax: false,
      isDisposable: false,
      isRoleAddress: false,
      hasMxRecord: null,
      smtpVerified: null,
      safeToSend: false,
      reason: 'invalid_syntax',
    };
  }

  const [local, domain] = email.split('@');
  const isDisposable = DISPOSABLE_DOMAINS.has(domain);
  const isRoleAddress = ROLE_LOCAL_PARTS.has(local);

  if (isDisposable) {
    return {
      email,
      validSyntax: true,
      isDisposable: true,
      isRoleAddress,
      hasMxRecord: null,
      smtpVerified: null,
      safeToSend: false,
      reason: 'disposable_domain',
    };
  }

  if (isRoleAddress) {
    return {
      email,
      validSyntax: true,
      isDisposable: false,
      isRoleAddress: true,
      hasMxRecord: null,
      smtpVerified: null,
      safeToSend: false,
      reason: 'role_sink_address',
    };
  }

  let hasMxRecord: boolean | null = null;
  let smtpVerified: boolean | null = null;
  const resolveMxFn = options.resolveMxFn ?? defaultResolveMx;

  if (options.checkMx || options.verifySmtp) {
    let validMx: MxRecord[] = [];
    try {
      const records = await resolveMxFn(domain);
      validMx = records
        .filter((r) => Boolean(r.exchange && r.exchange.trim() !== '' && r.exchange.trim() !== '.'))
        .sort((a, b) => a.priority - b.priority);
      hasMxRecord = validMx.length > 0;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'ENOTIMP') {
        hasMxRecord = false;
      } else {
        // Transient DNS timeout: don't falsely mark domain dead unless we have explicit NXDOMAIN/ENODATA
        hasMxRecord = null;
      }
    }

    if (hasMxRecord === false) {
      return {
        email,
        validSyntax: true,
        isDisposable: false,
        isRoleAddress: false,
        hasMxRecord: false,
        smtpVerified: null,
        safeToSend: false,
        reason: 'missing_mx_record',
      };
    }

    if (options.verifySmtp && validMx.length > 0) {
      for (const mx of validMx.slice(0, 2)) {
        smtpVerified = await probeSmtpMailbox(mx.exchange, email, options.smtpTimeoutMs);
        if (smtpVerified !== null) break;
      }
      if (smtpVerified === false) {
        return {
          email,
          validSyntax: true,
          isDisposable: false,
          isRoleAddress: false,
          hasMxRecord: true,
          smtpVerified: false,
          safeToSend: false,
          reason: 'mailbox_not_found',
        };
      }
    }
  }

  return {
    email,
    validSyntax: true,
    isDisposable: false,
    isRoleAddress: false,
    hasMxRecord,
    smtpVerified,
    safeToSend: true,
    reason: null,
  };
}

const BOUNCE_SENDERS = new Set(['mailer-daemon', 'mail-daemon', 'postmaster']);
const BOUNCE_SUBJECT_RE =
  /^(delivery status notification|undeliverable|mail delivery failed|returned mail|failure notice|undelivered mail returned to sender)/i;
const BOUNCE_BODY_RE =
  /(address not found|couldn't be found|could not be found|user unknown|no such user|mailbox unavailable|does not exist|delivery has failed|550\s+5\.1\.1|550-5\.1\.1)/i;

/**
 * Detects automated Delivery Status Notification (DSN) / mailer-daemon bounce messages
 * so reply sync can mark the recipient/lead as bounced instead of treating it as a prospect reply.
 */
export function isBounceMessage(msg: {
  fromEmail: string;
  subject?: string | null;
  bodyText?: string | null;
}): boolean {
  const from = (msg.fromEmail ?? '').trim().toLowerCase();
  const local = from.split('@')[0] ?? '';
  if (BOUNCE_SENDERS.has(local)) return true;
  const subject = (msg.subject ?? '').trim();
  const body = msg.bodyText ?? '';
  return BOUNCE_SUBJECT_RE.test(subject) && BOUNCE_BODY_RE.test(body);
}
