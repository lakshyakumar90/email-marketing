import { campaigns } from '@mailforge/db';
import { QUEUE_NAMES } from '@mailforge/shared';
import { Worker, type Job } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { bullConnection, db } from '../config';

export function createCampaignDispatchWorker() {
  return new Worker(
    QUEUE_NAMES.CAMPAIGN_DISPATCH,
    async (job: Job<{ workspaceId: string; campaignId: string }>) => {
      const { workspaceId, campaignId } = job.data;
      await db.transaction(async tx => {
        const [campaign] = await tx.select().from(campaigns).where(and(eq(campaigns.id, campaignId), eq(campaigns.workspaceId, workspaceId))).for('update');
        if (!campaign || campaign.status !== 'running' || campaign.dispatchCompletedAt) return;

        const senderPool = campaign.senderIds;
        if (!senderPool.length) return;
        if (!campaign.targetAllLeads && !campaign.listIds.length) return;

        const maxSeqResult = await tx.execute<{ max_seq: string }>(sql`
          SELECT coalesce(max(seq), 0)::text AS max_seq
          FROM contact_enrollment_events
          WHERE workspace_id = ${workspaceId}
        `);
        const maxSeq = Number(maxSeqResult.rows[0]?.max_seq ?? 0);

        const start = campaign.startedAt ?? new Date();
        const senderArraySql = sql.join(senderPool.map(id => sql`${id}::uuid`), sql`, `);
        const audienceFilter = campaign.targetAllLeads
          ? sql`true`
          : sql`EXISTS (
              SELECT 1 FROM list_leads ll
              JOIN lists lst ON lst.id = ll.list_id
              WHERE ll.lead_id = l.id
                AND lst.workspace_id = ${workspaceId}
                AND ll.list_id IN (${sql.join(campaign.listIds.map(id => sql`${id}::uuid`), sql`, `)})
                AND (${campaign.ownerId ?? null}::uuid IS NULL OR lst.owner_id = ${campaign.ownerId ?? null}::uuid)
            )`;

        const targetPool = campaign.templateId ? 'bulk' : 'custom';
        await tx.execute(sql`
          WITH eligible AS (
            SELECT l.id, row_number() OVER (ORDER BY l.id) - 1 AS idx
            FROM leads l
            WHERE l.workspace_id = ${workspaceId}
              AND l.pool = ${targetPool}
              AND l.status = 'active'
              AND (${campaign.ownerId ?? null}::uuid IS NULL OR l.owner_id = ${campaign.ownerId ?? null}::uuid)
              AND (${audienceFilter})
              AND (${Boolean(campaign.templateId)} OR EXISTS (SELECT 1 FROM campaign_messages m WHERE m.campaign_id = ${campaignId} AND m.email = lower(l.email)))
              AND NOT EXISTS (
                SELECT 1 FROM suppression_entries s
                WHERE s.workspace_id = ${workspaceId}
                  AND s.pattern IN (lower(l.email), '@' || split_part(lower(l.email), '@', 2))
              )
          )
          INSERT INTO campaign_recipients (campaign_id, lead_id, sender_id, variant_assigned, status, scheduled_send_at)
          SELECT
            ${campaignId}::uuid,
            e.id,
            (ARRAY[${senderArraySql}])[1 + (e.idx % ${senderPool.length})::int],
            CASE WHEN (e.idx % 2) = 0 THEN 'A' ELSE 'B' END,
            'queued',
            ${start}::timestamptz + (e.idx * ${campaign.minDelaySeconds} * interval '1 second')
          FROM eligible e
          ON CONFLICT (campaign_id, lead_id) DO NOTHING
        `);

        await tx.update(campaigns).set({
          dispatchCompletedAt: new Date(),
          lastEnrolledEventSeq: maxSeq,
          nextReconcileAt: null,
          totalRecipients: sql`(SELECT count(*) FROM campaign_recipients WHERE campaign_id = ${campaignId})`,
        }).where(and(eq(campaigns.id, campaignId), eq(campaigns.workspaceId, workspaceId)));
      });
    },
    { connection: bullConnection, concurrency: 2 },
  );
}
