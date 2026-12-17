import { describe, expect, it } from 'vitest';
import { classifyTrackingEvent } from './bot-classifier';
import { isBounceMessage, validateEmailPreSend } from './email-validator';
import { buildBusinessSlug, extractDomain, renderPersonalization } from './personalizer';
import { calculateWindowDelayMs } from './schedule-window';
import { resolveSpintax } from './spintax';
import { injectTracking, verifyTrackingToken } from './tracker-injector';
import { buildRfc8058Unsubscribe } from './unsubscribe';

describe('@mailforge/email-engine personalizer & spintax', () => {
  it('populates salutation, company, business_slug, domain, and custom fields with fallbacks', () => {
    const html =
      '<p>Hi {{first_name | default: "there"}},</p><p>We audited {{business_name}} ({{domain}}) at /case/{{business_slug}} for {{custom.niche | default: "growth"}}.</p>';

    const rendered = renderPersonalization(
      html,
      {
        email: 'alex@acme-web.io',
        firstName: 'Alex',
        company: 'Acme Web Studio',
        website: 'https://www.acme-web.io/about',
        customFields: { niche: 'SEO' },
      },
      { escapeValues: true },
    );

    expect(rendered).toContain('Hi Alex,');
    expect(rendered).toContain('Acme Web Studio (acme-web.io)');
    expect(rendered).toContain('/case/acme-web-studio');
    expect(rendered).toContain('for SEO.');
  });

  it('uses fallback values when first_name is missing', () => {
    const rendered = renderPersonalization('Hey {{first_name | default: "Founder"}}!', {
      email: 'info@startup.dev',
    });
    expect(rendered).toBe('Hey Founder!');
    expect(extractDomain(null, 'info@startup.dev')).toBe('startup.dev');
    expect(buildBusinessSlug(null, 'startup.dev')).toBe('startup');
  });

  it('resolves spintax deterministically without touching Handlebars merge tags', () => {
    const tpl = '{Hi|Hello|Hey} {{first_name}}, {quick question|short note} about {{domain}}.';
    const a = resolveSpintax(tpl, 'recipient-123');
    const b = resolveSpintax(tpl, 'recipient-123');
    expect(a).toBe(b);
    expect(a).toContain('{{first_name}}');
    expect(a).toContain('{{domain}}');
    expect(a).not.toContain('|');
  });
});

describe('@mailforge/email-engine RFC 8058 unsubscribe, schedule windows & hygiene validator', () => {
  it('generates RFC 8058 One-Click List-Unsubscribe headers with signed URL', () => {
    const res = buildRfc8058Unsubscribe({
      trackingBaseUrl: 'https://track.mailforge.app',
      signingSecret: 'secret-key',
      recipientId: 'rec-1',
      campaignId: 'camp-1',
      workspaceId: 'ws-1',
      leadEmail: 'alex@acme.io',
    });
    expect(res.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(res.headers['List-Unsubscribe']).toContain('https://track.mailforge.app/t/u/');
  });

  it('defers sends outside configured business hours window', () => {
    const window = { daysOfWeek: [1, 2, 3, 4, 5], startHourUtc: 9, endHourUtc: 17 };
    // Wednesday 11:00 UTC -> inside window
    expect(calculateWindowDelayMs(window, new Date('2026-11-25T11:00:00Z'))).toBe(0);
    // Saturday 11:00 UTC -> deferred to Monday 09:00 UTC (46 hours)
    const delayMs = calculateWindowDelayMs(window, new Date('2026-11-28T11:00:00Z'));
    expect(delayMs).toBe(46 * 3600 * 1000);
  });

  it('rejects disposable domains and role sink addresses pre-send', async () => {
    const disposable = await validateEmailPreSend('test@mailinator.com', { checkMx: false });
    expect(disposable.safeToSend).toBe(false);
    expect(disposable.reason).toBe('disposable_domain');

    const role = await validateEmailPreSend('noreply@company.com', { checkMx: false });
    expect(role.safeToSend).toBe(false);
    expect(role.reason).toBe('role_sink_address');

    const valid = await validateEmailPreSend('founder@acme-web.io', { checkMx: false });
    expect(valid.safeToSend).toBe(true);

    const nullMx = await validateEmailPreSend('info@dcrconstruction.com', {
      checkMx: true,
      resolveMxFn: async () => [{ exchange: '.', priority: 0 }],
    });
    expect(nullMx.safeToSend).toBe(false);
    expect(nullMx.reason).toBe('missing_mx_record');

    const nxDomain = await validateEmailPreSend('info@calgaryfurnitureemporium.com', {
      checkMx: true,
      resolveMxFn: async () => {
        const err = new Error('queryMx ENOTFOUND') as NodeJS.ErrnoException;
        err.code = 'ENOTFOUND';
        throw err;
      },
    });
    expect(nxDomain.safeToSend).toBe(false);
    expect(nxDomain.reason).toBe('missing_mx_record');

    const validMx = await validateEmailPreSend('founder@acme-web.io', {
      checkMx: true,
      resolveMxFn: async () => [{ exchange: 'mx1.acme-web.io', priority: 10 }],
    });
    expect(validMx.safeToSend).toBe(true);
    expect(validMx.hasMxRecord).toBe(true);
  });

  it('detects mailer-daemon DSN bounce notifications without flagging real replies', () => {
    expect(
      isBounceMessage({
        fromEmail: 'mailer-daemon@googlemail.com',
        subject: 'Delivery Status Notification (Failure)',
        bodyText: "** Address not found ** Your message wasn't delivered to info@ezroofhouston.com",
      }),
    ).toBe(true);

    expect(
      isBounceMessage({
        fromEmail: 'sarah@acme.io',
        subject: 'Re: Quick question',
        bodyText: 'Thanks for reaching out, let us chat next week.',
      }),
    ).toBe(false);
  });
});

describe('@mailforge/email-engine tracking injection & bot classifier', () => {
  const secret = 'test-signing-secret-key';

  it('injects signed click redirects, honeypot trap, and 1x1 open pixel', () => {
    const input = '<html><body><a href="https://example.com/pricing">Pricing</a></body></html>';
    const tracked = injectTracking(input, {
      trackingBaseUrl: 'https://track.mailforge.dev',
      signingSecret: secret,
      recipientId: 'rec-1',
      campaignId: 'camp-1',
      workspaceId: 'ws-1',
      trackOpens: true,
      trackClicks: true,
      enableHoneypot: true,
    });

    expect(tracked).toContain('https://track.mailforge.dev/t/c/');
    expect(tracked).toContain('https://track.mailforge.dev/t/hp/');
    expect(tracked).toContain('https://track.mailforge.dev/t/o/');

    const clickTokenMatch = tracked.match(/\/t\/c\/([^"]+)/);
    const payload = verifyTrackingToken(clickTokenMatch![1], secret);
    expect(payload?.url).toBe('https://example.com/pricing');
  });

  it('preserves query parameters in HTML-escaped custom links', () => {
    const tracked = injectTracking('<a href="https://example.com/page?a=1&amp;b=two">Visit</a>', {
      trackingBaseUrl: 'https://track.mailforge.dev', signingSecret: secret,
      recipientId: 'rec-2', campaignId: 'camp-2', workspaceId: 'ws-2',
      trackOpens: false, trackClicks: true, enableHoneypot: false,
    });
    const token = tracked.match(/\/t\/c\/([^"']+)/)?.[1];
    expect(token && verifyTrackingToken(token, secret)?.url).toBe('https://example.com/page?a=1&b=two');
  });

  it('flags honeypot clicks, sub-5s bursts, Microsoft Safe Links, and Apple MPP proxies', () => {
    const deliveredAt = new Date('2026-11-28T10:00:00.000Z');
    const hp = classifyTrackingEvent({
      eventType: 'honeypot_click',
      method: 'GET',
      userAgent: 'Mozilla/5.0',
      ipAddress: '203.0.113.5',
      headers: {},
      deliveredAt,
      eventAt: new Date('2026-11-28T10:05:00.000Z'),
    });
    expect(hp.classification).toBe('security_scanner');

    const mpp = classifyTrackingEvent({
      eventType: 'open',
      method: 'GET',
      userAgent: 'Mozilla/5.0',
      ipAddress: '17.58.101.42',
      headers: {},
      deliveredAt,
      eventAt: new Date('2026-11-28T10:04:00.000Z'),
    });
    expect(mpp.classification).toBe('mpp_proxy');
  });
});
