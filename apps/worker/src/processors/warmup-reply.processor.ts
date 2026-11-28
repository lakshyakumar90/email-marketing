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
        fromEmail: string;
        subject: string;
        bodyText: string;
        bodyHtml?: string;
        inReplyTo?: string;
      }>,
    ) => {
      const data = job.data;
      const [recipient] = data.inReplyTo
        ? await db
            .select()
            .from(campaignRecipients)
            .where(eq(campaignRecipients.messageIdHeader, data.inReplyTo))
        : [];

      let campaignId: string | null = null;
      let templateId: string | null = null;

      if (recipient) {
        campaignId = recipient.campaignId;
        const [camp] = await db
          .select()
          .from(campaigns)
          .where(eq(campaigns.id, recipient.campaignId));
        templateId = camp?.templateId ?? null;

        await db
          .update(campaignRecipients)
          .set({ status: 'replied' })
          .where(eq(campaignRecipients.id, recipient.id));

        await db
          .update(campaigns)
          .set({ replyCount: sql`${campaigns.replyCount} + 1` })
          .where(eq(campaigns.id, recipient.campaignId));
      }

      await db.insert(replies).values({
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
      });
    },
    { connection: bullConnection, concurrency: 5 },
  );
}
