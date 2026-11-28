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

  const label =
    options?.footerText ??
    "Don't want to receive these emails anymore? You can opt out in one click.";

  const footerHtml = `<div data-mailforge-unsubscribe="true" style="margin-top:32px;padding-top:20px;border-top:1px solid #e2e8f0;text-align:center;font-family:'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;line-height:1.5;color:#64748b;">
  <p style="margin:0 0 10px 0;">${label}</p>
  <a href="${unsubscribeUrl}" style="display:inline-block;padding:6px 14px;border:1px solid #cbd5e1;border-radius:6px;color:#475569;text-decoration:none;font-weight:500;font-size:12px;">Unsubscribe</a>
</div>`;

  if (/<\/body>/i.test(output)) {
    return output.replace(/<\/body>/i, `${footerHtml}</body>`);
  }
  return `${output}${footerHtml}`;
}
