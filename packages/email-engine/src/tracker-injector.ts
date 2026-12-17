import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TrackingTokenPayload {
  rid: string; // campaign_recipient_id
  cid: string; // campaign_id
  wid: string; // workspace_id
  url?: string; // destination URL for click redirects
}

export function signTrackingToken(payload: TrackingTokenPayload, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyTrackingToken(token: string, secret: string): TrackingTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = createHmac('sha256', secret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as TrackingTokenPayload;
  } catch {
    return null;
  }
}

export interface TrackingInjectionOptions {
  trackingBaseUrl: string;
  signingSecret: string;
  recipientId: string;
  campaignId: string;
  workspaceId: string;
  trackOpens: boolean;
  trackClicks: boolean;
  enableHoneypot: boolean;
}

/**
 * Injects signed click-tracking redirects, a 1x1 open-tracking pixel, and an invisible
 * honeypot trap link (to catch security link scanners like Microsoft Defender Safe Links).
 */
export function injectTracking(html: string, opts: TrackingInjectionOptions): string {
  const base = opts.trackingBaseUrl.replace(/\/+$/, '');
  let output = html;

  if (opts.trackClicks) {
    output = output.replace(
      /(<a\b[^>]*?\bhref=)(["'])(https?:\/\/[^"']+)\2/gi,
      (fullMatch, prefix: string, quote: string, targetUrl: string) => {
        // Do not rewrite unsubscribe links or already-tracked links
        if (targetUrl.startsWith(base) || /unsubscribe/i.test(targetUrl)) {
          return fullMatch;
        }
        const destinationUrl = targetUrl.replace(/&amp;/gi, '&').replace(/&#0*38;/gi, '&');
        const token = signTrackingToken(
          {
            rid: opts.recipientId,
            cid: opts.campaignId,
            wid: opts.workspaceId,
            url: destinationUrl,
          },
          opts.signingSecret,
        );
        return `${prefix}${quote}${base}/t/c/${token}${quote}`;
      },
    );
  }

  const additions: string[] = [];

  if (opts.enableHoneypot) {
    const hpToken = signTrackingToken(
      { rid: opts.recipientId, cid: opts.campaignId, wid: opts.workspaceId },
      opts.signingSecret,
    );
    // Zero-size hidden trap anchor: invisible to human readers, crawled by automated URL scanners
    additions.push(
      `<a href="${base}/t/hp/${hpToken}" aria-hidden="true" tabindex="-1" style="display:none!important;max-height:0;max-width:0;opacity:0;overflow:hidden;font-size:0;line-height:0;">&#8203;</a>`,
    );
  }

  if (opts.trackOpens) {
    const openToken = signTrackingToken(
      { rid: opts.recipientId, cid: opts.campaignId, wid: opts.workspaceId },
      opts.signingSecret,
    );
    additions.push(
      `<img src="${base}/t/o/${openToken}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0;" />`,
    );
  }

  if (additions.length === 0) return output;

  const snippet = additions.join('');
  if (/<\/body>/i.test(output)) {
    return output.replace(/<\/body>/i, `${snippet}</body>`);
  }
  return `${output}${snippet}`;
}
