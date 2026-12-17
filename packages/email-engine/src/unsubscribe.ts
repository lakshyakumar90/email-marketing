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

/**
 * Guarantees every outgoing email includes a visible Unsubscribe button/link at the bottom.
 * Replaces `{{unsubscribe_url}}` placeholders if present, or appends a clean compliant footer.
 */
export function injectUnsubscribeFooter(
  html: string,
  unsubscribeUrl: string,
  options?: { footerText?: string },
): string {
  let output = html.replace(/\{\{\s*unsubscribe_url\s*\}\}/gi, unsubscribeUrl);

  // If the template already includes the signed unsubscribe URL or an explicit unsubscribe anchor, keep it
  if (
    output.includes(unsubscribeUrl) ||
    /data-mailforge-unsubscribe=["']true["']/i.test(output)
  ) {
    return output;
  }

  const footerHtml = `<div data-mailforge-unsubscribe="true" style="margin-top:20px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:11px;line-height:1.4;color:#94a3b8;">
  <a href="${unsubscribeUrl}" style="color:#94a3b8;text-decoration:underline;font-size:11px;">${options?.footerText ?? 'Unsubscribe'}</a>
</div>`;

  if (/<\/body>/i.test(output)) {
    return output.replace(/<\/body>/i, `${footerHtml}</body>`);
  }
  return `${output}${footerHtml}`;
}
