import { campaignRecipients, campaigns, replies, senderAccounts } from '@mailforge/db';
import { QUEUE_NAMES } from '@mailforge/shared';
import { Worker, type Job } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { bullConnection, db } from '../config';

export function createWarmupTickWorker() {
  return new Worker(
    QUEUE_NAMES.WARMUP_TICK,
    async () => {
      await db
        .update(senderAccounts)
        .set({ warmupDay: sql`${senderAccounts.warmupDay} + 1` })
        .where(and(eq(senderAccounts.isActive, true), eq(senderAccounts.warmupEnabled, true)));
    },
    { connection: bullConnection, concurrency: 1 },
  );
}

export function createReplySyncWorker() {
  return new Worker(
    QUEUE_NAMES.REPLY_SYNC,
    async (
      job: Job<{
        workspaceId: string;
        senderId: string;
        providerMessageId?: string;
        fromEmail: string;
        subject: string;
        bodyText: string;
        bodyHtml?: string;
        inReplyTo?: string;
      }>,
    ) => {
      const data = job.data;
      await db.transaction(async tx => {
      if (data.providerMessageId) {
        const key = data.senderId + ':' + data.providerMessageId;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`);
        if ((await tx.execute(sql`SELECT 1 FROM replies WHERE sync_key=${key}`)).rows.length) return;
      }
      const [recipient] = data.inReplyTo
        ? await tx
            .select()
            .from(campaignRecipients)
            .where(and(eq(campaignRecipients.messageIdHeader, data.inReplyTo),
              eq(campaignRecipients.senderId,data.senderId),
              sql`EXISTS (SELECT 1 FROM campaigns c WHERE c.id=${campaignRecipients.campaignId} AND c.workspace_id=${data.workspaceId})`))
        : [];

      if (!recipient) return;
      let campaignId: string | null = null;
      let templateId: string | null = null;

      if (recipient) {
        campaignId = recipient.campaignId;
        const [camp] = await tx
          .select()
          .from(campaigns)
          .where(eq(campaigns.id, recipient.campaignId));
        templateId = camp?.templateId ?? null;

        await tx
          .update(campaignRecipients)
          .set({ status: 'replied' })
          .where(eq(campaignRecipients.id, recipient.id));

        if (recipient.status !== 'replied') await tx
          .update(campaigns)
          .set({ replyCount: sql`${campaigns.replyCount} + 1` })
          .where(eq(campaigns.id, recipient.campaignId));
      }

      const [saved] = await tx.insert(replies).values({
        workspaceId: data.workspaceId,
        campaignId,
        templateId,
        recipientId: recipient?.id ?? null,
        leadId: recipient?.leadId ?? null,
        senderId: data.senderId,
        fromEmail: data.fromEmail,
        subject: data.subject,
        bodyText: data.bodyText,
        bodyHtml: data.bodyHtml ?? null,
        inReplyTo: data.inReplyTo ?? null,
      }).returning({id:replies.id});
      if (data.providerMessageId) await tx.execute(sql`UPDATE replies SET sync_key=${data.senderId + ':' + data.providerMessageId} WHERE id=${saved!.id}`);
      });
    },
    { connection: bullConnection, concurrency: 5 },
  );
}
