import { randomUUID } from 'node:crypto';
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

// Require recipient acceptance and explicit rejection of a random control address.
// Never submit DATA. Policy blocks and greylisting are inconclusive.
type ProbeResult = 'accepted' | 'mailbox_not_found' | 'accept_all' | 'smtp_unconfirmed';
async function probeSmtpMailbox(
  mxHost: string,
  email: string,
  timeoutMs = 4000,
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stage: 'greeting' | 'ehlo' | 'mail' | 'rcpt' | 'control' | 'done' = 'greeting';
    let buffer = '';

    const socket = net.createConnection({ host: mxHost, port: 25 });
    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };

    const timer = setTimeout(() => finish('smtp_unconfirmed'), timeoutMs);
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
          finish('smtp_unconfirmed');
        }
      } else if (stage === 'ehlo') {
        if (code >= 200 && code < 300) {
          stage = 'mail';
          socket.write(`MAIL FROM:<verify@${ehloDomain}>\r\n`);
        } else {
          finish('smtp_unconfirmed');
        }
      } else if (stage === 'mail') {
        if (code >= 200 && code < 300) {
          stage = 'rcpt';
          socket.write(`RCPT TO:<${email}>\r\n`);
        } else {
          finish('smtp_unconfirmed');
        }
      } else if (stage === 'rcpt' || stage === 'control') {
        const accepted = code === 250 || code === 251;
        const unknownUser = code >= 500 && code < 600 &&
          /\b5\.1\.1\b|user unknown|unknown (?:user|recipient)|no such (?:user|mailbox)|does not exist/i.test(line);
        if (stage === 'rcpt' && accepted) {
          stage = 'control';
          socket.write(`RCPT TO:<verify-${randomUUID()}@${email.split('@')[1]}>\r\n`);
          return;
        }
        const control = stage === 'control';
        stage = 'done';
        socket.write('QUIT\r\n');
        if (accepted) finish('accept_all');
        else if (unknownUser) finish(control ? 'accepted' : 'mailbox_not_found');
        else finish('smtp_unconfirmed');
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
      finish('smtp_unconfirmed');
    });
    socket.on('error', () => {
      clearTimeout(timer);
      finish('smtp_unconfirmed');
    });
    socket.on('close', () => {
      clearTimeout(timer);
      finish('smtp_unconfirmed');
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
      if (code === 'ENOTFOUND' || code === 'ENODATA') {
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

    if (hasMxRecord === null) {
      return { email, validSyntax, isDisposable, isRoleAddress, hasMxRecord, smtpVerified,
        safeToSend: false, reason: 'dns_pending' };
    }
    // The MX-only deployment still requires successful DNS and all local checks.
    // smtpVerified remains null so callers never report a confirmed mailbox.
    if (options.verifySmtp && process.env.MAILFORGE_VERIFICATION_MODE !== 'mx') {
      // Backup relays may accept every recipient without consulting the mailbox directory.
      const outcome = await probeSmtpMailbox(validMx[0].exchange, email, options.smtpTimeoutMs)
        .catch(() => 'smtp_unconfirmed' as const);
      if (outcome !== 'accepted') {
        return { email, validSyntax, isDisposable, isRoleAddress, hasMxRecord,
          smtpVerified: outcome === 'mailbox_not_found' ? false : null,
          safeToSend: false, reason: outcome };
      }
      smtpVerified = true;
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
