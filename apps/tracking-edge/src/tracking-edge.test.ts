import { describe, expect, it } from 'vitest';
import {
  buildRfc8058Unsubscribe,
  classifyTrackingEvent,
  injectTracking,
  injectUnsubscribeFooter,
  signTrackingToken,
  verifyTrackingToken,
} from '@mailforge/email-engine';

describe('@mailforge/tracking-edge end-to-end bot defense & unsubscribe', () => {
  const secret = 'edge-signing-secret';

  it('verifies HMAC token integrity and rejects forged click URLs', () => {
    const token = signTrackingToken(
      { rid: 'rec-99', cid: 'camp-1', wid: 'ws-1', url: 'https://acme.io/audit' },
      secret,
    );
    expect(verifyTrackingToken(token, secret)?.url).toBe('https://acme.io/audit');
    expect(verifyTrackingToken(`${token}tampered`, secret)).toBeNull();
  });

  it('injects open pixel, click redirect, honeypot trap, and preserves unsubscribe footer link', () => {
    const unsub = buildRfc8058Unsubscribe({
      trackingBaseUrl: 'https://track.acme.io',
      signingSecret: secret,
      recipientId: 'rec-77',
      campaignId: 'camp-2',
      workspaceId: 'ws-1',
      leadEmail: 'sarah@acme.io',
    });

    const rawHtml =
      '<html><body><p>Hello</p><a href="https://acme.io/demo">Book demo</a></body></html>';
    const withUnsub = injectUnsubscribeFooter(rawHtml, unsub.unsubscribeUrl);
    const tracked = injectTracking(withUnsub, {
      trackingBaseUrl: 'https://track.acme.io',
      signingSecret: secret,
      recipientId: 'rec-77',
      campaignId: 'camp-2',
      workspaceId: 'ws-1',
      trackOpens: true,
      trackClicks: true,
      enableHoneypot: true,
    });

    expect(tracked).toContain('https://track.acme.io/t/c/');
    expect(tracked).not.toContain('href="https://acme.io/demo"');
    expect(tracked).toContain('https://track.acme.io/t/o/');
    expect(tracked).toContain('https://track.acme.io/t/hp/');
    expect(tracked).toContain(`href="${unsub.unsubscribeUrl}"`);
    expect(tracked).toContain('Unsubscribe');
    const unsubToken = unsub.unsubscribeUrl.split('/t/u/')[1];
    expect(verifyTrackingToken(unsubToken, secret)?.url).toBe('sarah@acme.io');
    expect(unsub.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('replaces {{unsubscribe_url}} placeholder without duplicating footer', () => {
    const unsubUrl = 'https://track.acme.io/t/u/signed-token';
    const html = '<p>Hi</p><a href="{{unsubscribe_url}}">Opt out</a>';
    const result = injectUnsubscribeFooter(html, unsubUrl);
    expect(result).toContain(`href="${unsubUrl}"`);
    expect(result.match(/signed-token/g)?.length).toBe(1);
  });

  it('distinguishes genuine human opens & clicks from Apple MPP and sub-5s security scanners', () => {
    const humanOpen = classifyTrackingEvent({
      eventType: 'open',
      method: 'GET',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0',
      ipAddress: '73.162.45.12',
      headers: {},
      deliveredAt: new Date('2026-11-28T10:00:00Z'),
      eventAt: new Date('2026-11-28T10:04:30Z'),
    });
    expect(humanOpen.isBot).toBe(false);
    expect(humanOpen.classification).toBe('human');

    const appleMpp = classifyTrackingEvent({
      eventType: 'open',
      method: 'GET',
      userAgent: 'Mozilla/5.0',
      ipAddress: '17.58.99.201',
      headers: {},
      deliveredAt: new Date('2026-11-28T10:00:00Z'),
      eventAt: new Date('2026-11-28T10:01:00Z'),
    });
    expect(appleMpp.isBot).toBe(true);
    expect(appleMpp.classification).toBe('mpp_proxy');

    const sub5sBurst = classifyTrackingEvent({
      eventType: 'click',
      method: 'GET',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      ipAddress: '198.51.100.12',
      headers: {},
      deliveredAt: new Date('2026-11-28T10:00:00Z'),
      eventAt: new Date('2026-11-28T10:00:02Z'),
    });
    expect(sub5sBurst.isBot).toBe(false);
    expect(sub5sBurst.reason).toBeNull();
  });

  it('does not taint a later browser click after a scanner hits the honeypot', () => {
    const html = '<a href="https://acme.io/pricing">Pricing</a>';
    const tracked = injectTracking(html, {
      trackingBaseUrl: 'https://track.acme.io',
      signingSecret: secret,
      recipientId: 'rec-42',
      campaignId: 'camp-1',
      workspaceId: 'ws-1',
      trackOpens: true,
      trackClicks: true,
      enableHoneypot: true,
    });
    expect(tracked).toContain('/t/hp/');

    const verdict = classifyTrackingEvent({
      eventType: 'click',
      method: 'GET',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0',
      ipAddress: '198.51.100.12',
      headers: {},
      deliveredAt: new Date('2026-11-28T10:00:00Z'),
      eventAt: new Date('2026-11-28T10:02:00Z'),
      honeypotAlreadyTriggered: true,
    });
    expect(verdict.classification).toBe('human');
    expect(verdict.reason).toBeNull();
  });

  it('counts Gmail image proxy opens without labelling them Apple MPP', () => {
    const verdict = classifyTrackingEvent({eventType: 'open', method: 'GET', userAgent: 'Mozilla/5.0 GoogleImageProxy', ipAddress: '66.249.1.1', headers: {}, eventAt: new Date()});
    expect(verdict.isBot).toBe(false);
    expect(verdict.classification).toBe('human');
  });

  it('catches multi-link 2-second burst crawls and Microsoft Defender SafeLinks headers', () => {
    const burst = classifyTrackingEvent({
      eventType: 'click',
      method: 'GET',
      userAgent: 'Mozilla/5.0',
      ipAddress: '203.0.113.88',
      headers: {},
      deliveredAt: new Date('2026-11-28T10:00:00Z'),
      eventAt: new Date('2026-11-28T10:05:00Z'),
      recentBurstClicksInWindow: 3,
    });
    expect(burst.classification).toBe('security_scanner');
    expect(burst.reason).toBe('multi_link_burst_crawl');

    const defender = classifyTrackingEvent({
      eventType: 'click',
      method: 'GET',
      userAgent: 'Mozilla/5.0',
      ipAddress: '52.96.1.10',
      headers: { 'x-microsoft-defender-safelinks': '1' },
      deliveredAt: new Date('2026-11-28T10:00:00Z'),
      eventAt: new Date('2026-11-28T10:05:00Z'),
    });
    expect(defender.classification).toBe('security_scanner');
  });
});
