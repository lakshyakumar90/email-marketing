import { createHash,randomUUID } from 'node:crypto';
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
  let cursor=0;
  async function syncOne(sender:typeof senders[number]){
   const lock='sync-lock:'+sender.id;
   const token=randomUUID();
   if(!await redis.set(lock,token,'EX',300,'NX'))return;
   try {
    const provider = createEmailProvider(sender.provider as ProviderType, JSON.parse(decryptSecret(sender.encryptedCredentials, WORKER_ENV.encryptionKey)));
    if (!provider.fetchRepliesSince) return;
    const key = `inbox-sync:${sender.id}`;
    const since = await redis.get(key);
    const started = new Date();
    const messages = await provider.fetchRepliesSince(since ? new Date(Date.parse(since) - 300000) : new Date(Date.now() - 7 * 86400000));
    let pending=false;
    for (const message of messages) {
      const match = [message.inReplyTo, ...(message.references ?? []).slice().reverse()].find(value => value?.startsWith('<mf-'));
      if (!match) continue;
      const hash = createHash('sha256').update(sender.id + message.providerMessageId).digest('hex');
      const job=await inboxQueue.add('inbound-reply', {...message, workspaceId: sender.workspaceId, senderId: sender.id, inReplyTo: match}, {jobId: `inbound-${hash}`, removeOnComplete:{age:86400}, attempts: 3, backoff: {type: 'exponential', delay: 5000}});
      if(!await job.isCompleted())pending=true;
    }
    if (!pending) {
      await redis.set(key, started.toISOString());
      await redis.set('sync-healthy:'+sender.id, started.toISOString(),'EX',120);
    } else await redis.del('sync-healthy:'+sender.id);
   } catch (error) { await redis.del('sync-healthy:'+sender.id); console.error('Inbox sync failed', sender.fromEmail, error instanceof Error ? error.message : 'Unknown error'); }
   finally {await redis.eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0",1,lock,token);}
  }
  const threads=Math.max(1,Math.min(32,Number(process.env.MAILBOX_SYNC_CONCURRENCY)||8));
  await Promise.all(Array.from({length:threads},async()=>{
    while(cursor<senders.length)await syncOne(senders[cursor++]!);
  }));
 } catch(error){console.error('Inbox poll unavailable',error instanceof Error?error.message:'unknown');}
 finally { busy = false; }
}
