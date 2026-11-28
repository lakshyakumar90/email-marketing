import { createHash } from 'node:crypto';
import { senderAccounts } from '@mailforge/db';
import { createEmailProvider } from '@mailforge/providers';
import { decryptSecret, QUEUE_NAMES, type ProviderType } from '@mailforge/shared';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { db, redis, bullConnection, WORKER_ENV } from './config';
export const inboxQueue = new Queue(QUEUE_NAMES.REPLY_SYNC, {connection: bullConnection});
let busy = false;
export async function syncInboxes() {
 if (busy) return; busy = true;
 try {
  const senders = await db.select().from(senderAccounts).where(eq(senderAccounts.isActive, true));
  for (const sender of senders) {
   try {
    const provider = createEmailProvider(sender.provider as ProviderType, JSON.parse(decryptSecret(sender.encryptedCredentials, WORKER_ENV.encryptionKey)));
    if (!provider.fetchRepliesSince) continue;
    const key = `inbox-sync:${sender.id}`;
    const since = await redis.get(key);
    const started = new Date();
    const messages = await provider.fetchRepliesSince(since ? new Date(Date.parse(since) - 86400000) : new Date(Date.now() - 7 * 86400000));
    for (const message of messages) {
      if (![message.inReplyTo, ...(message.references ?? [])].some(value => value?.includes('<mf-'))) continue;
      const hash = createHash('sha256').update(sender.id + message.providerMessageId).digest('hex');
      await inboxQueue.add('inbound-reply', {...message, workspaceId: sender.workspaceId, senderId: sender.id, inReplyTo: message.inReplyTo ?? message.references?.at(-1)}, {jobId: `inbound-${hash}`, attempts: 3, backoff: {type: 'exponential', delay: 5000}});
    }
    await redis.set(key, started.toISOString());
   } catch (error) { console.error('Inbox sync failed', sender.fromEmail, error instanceof Error ? error.message : 'Unknown error'); }
  }
 } finally { busy = false; }
}
