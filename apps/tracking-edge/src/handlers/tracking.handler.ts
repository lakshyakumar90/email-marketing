import type { IncomingMessage, ServerResponse } from 'node:http';
import { campaignRecipients, campaigns, trackingEvents } from '@mailforge/db';
import { classifyTrackingEvent, type TrackingTokenPayload } from '@mailforge/email-engine';
import { hashIpAddress } from '@mailforge/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, getClientIp, redis, TRANSPARENT_1X1_GIF } from '../runtime';

export async function handleTrackingEvent(
  kind: 'o' | 'c' | 'hp',
  payload: TrackingTokenPayload,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const ip = getClientIp(req);
  const ua = String(req.headers['user-agent'] ?? '');
  const method = req.method ?? 'GET';
  const now = new Date();

  const [recipient] = await db
    .select({
      id: campaignRecipients.id,
      deliveredAt: campaignRecipients.deliveredAt,
      honeypotTriggered: campaignRecipients.honeypotTriggered,
    })
    .from(campaignRecipients)
    .where(eq(campaignRecipients.id, payload.rid));

  const hpRedisFlag = (await redis.get(`hp:${payload.rid}`)) === '1';

  let recentBurstClicks = 0;
  if (kind === 'c') {
    const burstKey = `burst:${payload.rid}`;
    recentBurstClicks = await redis.incr(burstKey);
    if (recentBurstClicks === 1) await redis.expire(burstKey, 2);
  }

  const eventType = kind === 'o' ? 'open' : kind === 'c' ? 'click' : 'honeypot_click';

  if (kind === 'hp') {
    await redis.set(`hp:${payload.rid}`, '1', 'EX', 86_400);
    await db
      .update(campaignRecipients)
      .set({ honeypotTriggered: true })
      .where(eq(campaignRecipients.id, payload.rid));
  }

  const verdict = classifyTrackingEvent({
    eventType,
    method,
    userAgent: ua,
    ipAddress: ip,
    headers: req.headers,
    deliveredAt: recipient?.deliveredAt ?? null,
    eventAt: now,
    honeypotAlreadyTriggered: Boolean(recipient?.honeypotTriggered || hpRedisFlag),
    recentBurstClicksInWindow: recentBurstClicks,
  });

  await db.insert(trackingEvents).values({
    workspaceId: payload.wid,
    campaignId: payload.cid,
    recipientId: payload.rid,
    eventType,
    classification: verdict.classification,
    botReason: verdict.reason,
    targetUrl: payload.url ?? null,
    userAgent: ua.slice(0, 300),
    ipHash: hashIpAddress(ip),
  });

  if (kind === 'o') {
    await db
      .update(campaigns)
      .set(
        verdict.isBot
          ? { botOpenCount: sql`${campaigns.botOpenCount} + 1` }
          : { humanOpenCount: sql`${campaigns.humanOpenCount} + 1` },
      )
      .where(eq(campaigns.id, payload.cid));

    if (!verdict.isBot) {
      await db
        .update(campaignRecipients)
        .set({ status: 'opened' })
        .where(and(eq(campaignRecipients.id, payload.rid), inArray(campaignRecipients.status, ['sent', 'delivered'])));
    }

    res.writeHead(200, {
      'Content-Type': 'image/gif',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    res.end(TRANSPARENT_1X1_GIF);
    return;
  }

  if (kind === 'c' && payload.url) {
    await db
      .update(campaigns)
      .set(
        verdict.isBot
          ? { botClickCount: sql`${campaigns.botClickCount} + 1` }
          : { humanClickCount: sql`${campaigns.humanClickCount} + 1` },
      )
      .where(eq(campaigns.id, payload.cid));

    if (!verdict.isBot) {
      await db
        .update(campaignRecipients)
        .set({ status: 'clicked' })
        .where(and(eq(campaignRecipients.id, payload.rid), inArray(campaignRecipients.status, ['sent', 'delivered', 'opened'])));
    }

    res.writeHead(302, { Location: payload.url });
    res.end();
    return;
  }

  res.writeHead(204);
  res.end();
}
