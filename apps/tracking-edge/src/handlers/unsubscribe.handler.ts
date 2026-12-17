import type { IncomingMessage, ServerResponse } from 'node:http';
import { campaignRecipients, leads, suppressionEntries, trackingEvents } from '@mailforge/db';
import type { TrackingTokenPayload } from '@mailforge/email-engine';
import { and, eq } from 'drizzle-orm';
import { db } from '../runtime';

/**
 * Handles RFC 8058 One-Click (POST) and browser (GET confirmation -> POST) unsubscribe requests.
 * GET/HEAD never mutate state so email security scanners prefetching links cannot trigger false unsubscribes.
 */
export async function handleUnsubscribe(
  payload: TrackingTokenPayload,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();

  if (method === 'HEAD') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (method !== 'POST') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(
      '<!doctype html><html><head><meta charset="utf-8"><title>Confirm Unsubscribe</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;padding:56px 24px;text-align:center;background:#f8fafc;color:#0f172a;"><div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;"><h2 style="margin:0 0 8px 0;font-size:18px;">Unsubscribe from these emails?</h2><p style="margin:0 0 20px 0;color:#64748b;font-size:13px;line-height:1.5;">Click below to confirm and stop receiving future emails.</p><form method="POST"><button type="submit" style="padding:10px 20px;border:0;border-radius:8px;background:#0f172a;color:#fff;font-size:13px;font-weight:500;cursor:pointer;">Confirm Unsubscribe</button></form></div></body></html>',
    );
    return;
  }

  const email = payload.url?.trim().toLowerCase();
  if (email) {
    await db
      .update(leads)
      .set({ status: 'unsubscribed', updatedAt: new Date() })
      .where(and(eq(leads.workspaceId, payload.wid), eq(leads.email, email)));

    await db
      .insert(suppressionEntries)
      .values({
        workspaceId: payload.wid,
        pattern: email,
        reason: 'unsubscribe',
      })
      .onConflictDoNothing();
  }

  await db
    .update(campaignRecipients)
    .set({ status: 'unsubscribed' })
    .where(and(eq(campaignRecipients.id, payload.rid), eq(campaignRecipients.campaignId, payload.cid)));

  await db.insert(trackingEvents).values({
    workspaceId: payload.wid,
    campaignId: payload.cid,
    recipientId: payload.rid,
    eventType: 'unsubscribe',
    classification: 'human',
  });

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(
    '<!doctype html><html><head><meta charset="utf-8"><title>Unsubscribed</title></head><body style="font-family:\'DM Sans\',-apple-system,BlinkMacSystemFont,sans-serif;padding:56px 24px;text-align:center;background:#f8fafc;color:#0f172a;"><div style="max-width:440px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;"><h2 style="margin:0 0 8px 0;font-size:20px;">You have been unsubscribed</h2><p style="margin:0;color:#64748b;font-size:14px;line-height:1.6;">You will no longer receive emails from this sender. Your address has been added to the suppression list.</p></div></body></html>',
  );
}
