import { resolveMx } from 'node:dns/promises';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  '10minutemail.com',
  'yopmail.com',
  'trashmail.com',
  'throwawaymail.com',
  'sharklasers.com',
]);

const ROLE_LOCAL_PARTS = new Set([
  'noreply',
  'no-reply',
  'postmaster',
  'abuse',
  'mailer-daemon',
]);

export interface EmailValidationReport {
  email: string;
  validSyntax: boolean;
  isDisposable: boolean;
  isRoleAddress: boolean;
  hasMxRecord: boolean | null;
  safeToSend: boolean;
  reason: string | null;
}

export async function validateEmailPreSend(
  rawEmail: string,
  options: { checkMx?: boolean } = {},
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
      safeToSend: false,
      reason: 'role_sink_address',
    };
  }

  let hasMxRecord: boolean | null = null;
  if (options.checkMx) {
    try {
      const records = await resolveMx(domain);
      hasMxRecord = records.length > 0;
    } catch {
      hasMxRecord = false;
    }
    if (!hasMxRecord) {
      return {
        email,
        validSyntax: true,
        isDisposable: false,
        isRoleAddress: false,
        hasMxRecord: false,
        safeToSend: false,
        reason: 'missing_mx_record',
      };
    }
  }

  return {
    email,
    validSyntax: true,
    isDisposable: false,
    isRoleAddress: false,
    hasMxRecord,
    safeToSend: true,
    reason: null,
  };
}
