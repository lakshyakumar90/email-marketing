import { signTrackingToken } from './tracker-injector';

export interface UnsubscribeHeaderOptions {
  trackingBaseUrl: string;
  signingSecret: string;
  recipientId: string;
  campaignId: string;
  workspaceId: string;
  leadEmail: string;
}

/**
 * Generates Gmail/Yahoo 2024+ compliant RFC 8058 One-Click List-Unsubscribe headers
 * and a signed unsubscribe URL.
 */
export function buildRfc8058Unsubscribe(opts: UnsubscribeHeaderOptions): {
  unsubscribeUrl: string;
  headers: Record<string, string>;
} {
  const base = opts.trackingBaseUrl.replace(/\/+$/, '');
  const token = signTrackingToken(
    {
      rid: opts.recipientId,
      cid: opts.campaignId,
      wid: opts.workspaceId,
      url: opts.leadEmail,
    },
    opts.signingSecret,
  );
  const unsubscribeUrl = `${base}/t/u/${token}`;

  return {
    unsubscribeUrl,
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
