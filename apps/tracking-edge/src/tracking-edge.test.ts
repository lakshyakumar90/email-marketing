import { describe, expect, it } from 'vitest';
import {
  classifyTrackingEvent,
  injectTracking,
  signTrackingToken,
  verifyTrackingToken,
} from '@mailforge/email-engine';

describe('@mailforge/tracking-edge end-to-end bot defense', () => {
  const secret = 'edge-signing-secret';

  it('verifies HMAC token integrity and rejects forged click URLs', () => {
    const token = signTrackingToken(
      { rid: 'rec-99', cid: 'camp-1', wid: 'ws-1', url: 'https://acme.io/audit' },
      secret,
    );
    expect(verifyTrackingToken(token, secret)?.url).toBe('https://acme.io/audit');
    expect(verifyTrackingToken(`${token}tampered`, secret)).toBeNull();
  });

  it('taints subsequent clicks when honeypot trap link was triggered by a security scanner', () => {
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
    expect(verdict.classification).toBe('security_scanner');
    expect(verdict.reason).toBe('honeypot_trap_triggered');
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
