import { campaignRecipients, campaigns, leads, listLeads, suppressionEntries } from '@mailforge/db';
import { QUEUE_NAMES } from '@mailforge/shared';
import { Worker, type Job } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { bullConnection, db, emailSendQueue } from '../config';

export function createCampaignDispatchWorker() {
  return new Worker(
    QUEUE_NAMES.CAMPAIGN_DISPATCH,
    async (job: Job<{ workspaceId: string; campaignId: string }>) => {
      const { workspaceId, campaignId } = job.data;
      const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
      if (!campaign || campaign.status !== 'running') return;

      const suppressed = await db
        .select({ pattern: suppressionEntries.pattern })
        .from(suppressionEntries)
        .where(eq(suppressionEntries.workspaceId, workspaceId));
      const suppressedSet = new Set(suppressed.map((s) => s.pattern.toLowerCase()));

      let targetLeads: Array<{ id: string; email: string }> = [];
      if (campaign.targetAllLeads) {
        targetLeads = await db
          .select({ id: leads.id, email: leads.email })
          .from(leads)
          .where(and(eq(leads.workspaceId, workspaceId), eq(leads.status, 'active')));
      } else if (campaign.listIds.length > 0) {
        targetLeads = await db
          .selectDistinct({ id: leads.id, email: leads.email })
          .from(leads)
          .innerJoin(listLeads, eq(leads.id, listLeads.leadId))
          .where(
            and(
              eq(leads.workspaceId, workspaceId),
              eq(leads.status, 'active'),
              inArray(listLeads.listId, campaign.listIds),
            ),
          );
      }

      // Filter out globally suppressed emails and domains (@domain.com)
      const eligibleLeads = targetLeads.filter((l) => {
        const email = l.email.toLowerCase();
        const domainPattern = `@${email.split('@')[1] ?? ''}`;
        return !suppressedSet.has(email) && !suppressedSet.has(domainPattern);
      });

      await db
        .update(campaigns)
        .set({ totalRecipients: eligibleLeads.length })
        .where(eq(campaigns.id, campaignId));

      if (eligibleLeads.length === 0) {
        await db.update(campaigns).set({status: 'completed'}).where(eq(campaigns.id, campaignId));
        return;
      }
      const senderPool = campaign.senderIds;
      if (senderPool.length === 0) return;

      for (let i = 0; i < eligibleLeads.length; i++) {
        const lead = eligibleLeads[i];
        const senderId = senderPool[i % senderPool.length];
        const variantAssigned = i % 2 === 0 ? 'A' : 'B';

        const [recipient] = await db
          .insert(campaignRecipients)
          .values({
            campaignId,
            leadId: lead.id,
            senderId,
            variantAssigned,
            status: 'queued',
          })
          .onConflictDoNothing()
          .returning();

        if (!recipient) continue;

        const delayMs = i * campaign.minDelaySeconds * 1000;
        await emailSendQueue.add(
          'send-email',
          { workspaceId, campaignId, recipientId: recipient.id },
          {
            jobId: `send-${campaignId}-${lead.id}`,
            delay: delayMs,
            attempts: 4,
            backoff: { type: 'exponential', delay: 15_000 },
          },
        );
      }
    },
    { connection: bullConnection, concurrency: 2 },
  );
}
