import type { ServerResponse } from 'node:http';
import { campaignRecipients, leads, suppressionEntries, trackingEvents } from '@mailforge/db';
import type { TrackingTokenPayload } from '@mailforge/email-engine';
import { and, eq } from 'drizzle-orm';
import { db } from '../runtime';

/**
 * Handles both GET (browser click) and POST (RFC 8058 Gmail/Yahoo One-Click)
 * unsubscribe requests, immediately adding the address to global suppression.
 */
export async function handleUnsubscribe(
  payload: TrackingTokenPayload,
  res: ServerResponse,
): Promise<void> {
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
