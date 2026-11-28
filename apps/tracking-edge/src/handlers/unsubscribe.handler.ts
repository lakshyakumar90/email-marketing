import type { ServerResponse } from 'node:http';
import { leads, suppressionEntries, trackingEvents } from '@mailforge/db';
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

  await db.insert(trackingEvents).values({
    workspaceId: payload.wid,
    campaignId: payload.cid,
    recipientId: payload.rid,
    eventType: 'unsubscribe',
    classification: 'human',
  });

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(
    '<!doctype html><html><body style="font-family:Inter,sans-serif;padding:48px;text-align:center;"><h2>You have been unsubscribed</h2><p>You will not receive further emails from this sender.</p></body></html>',
  );
}
