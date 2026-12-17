import { QUEUE_NAMES } from '@mailforge/shared';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { bullConnection, db, emailSendQueue } from '../config';

export const campaignDispatchQueue = new Queue(QUEUE_NAMES.CAMPAIGN_DISPATCH, { connection: bullConnection });

export async function reconcileCampaigns(now = new Date()) {
  await db.execute(sql`DELETE FROM csv_imports WHERE expires_at <= ${now}
    AND id IN (SELECT id FROM csv_imports WHERE expires_at <= ${now} ORDER BY expires_at LIMIT 25)`);
  const due = await db.execute<{ id: string; workspace_id: string }>(sql`
    WITH scheduled AS (
      SELECT id FROM campaigns WHERE status = 'scheduled' AND scheduled_at <= ${now}
      ORDER BY scheduled_at LIMIT 50 FOR UPDATE SKIP LOCKED
    )
    UPDATE campaigns SET status = 'running', started_at = ${now}
    WHERE id IN (SELECT id FROM scheduled) RETURNING id, workspace_id
  `);
  // A running campaign with open dispatch is durable even if Redis lost the launch job.
  const undispatched = await db.execute<{ id: string; workspace_id: string }>(sql`
    SELECT id, workspace_id FROM campaigns
    WHERE status = 'running' AND dispatch_completed_at IS NULL
    ORDER BY started_at NULLS LAST, id LIMIT 50
  `);
  const dispatches = new Map([...due.rows, ...undispatched.rows].map(row => [row.id, row]));
  await campaignDispatchQueue.addBulk([...dispatches.values()].map(row => ({
    name: 'dispatch-campaign',
    data: { workspaceId: row.workspace_id, campaignId: row.id },
    opts: { jobId: `dispatch-${row.id}`, attempts: 4, removeOnComplete: true, removeOnFail: true },
  })));

  // Materialize a separate snapshot so every step has its own send ledger and tracking IDs.
  await db.transaction(async tx => {
    const children = await tx.execute<{id:string;follow_parent:string}>(sql`
      INSERT INTO campaigns(workspace_id,owner_id,name,follow_parent,target_all_leads,sender_ids,status,
        track_opens,track_clicks,enable_honeypot,min_delay_seconds,started_at,dispatch_completed_at,audience_mode)
      SELECT c.workspace_id,c.owner_id,left(c.name,160)||' · Follow-up',c.id,true,c.sender_ids,'running',
        c.track_opens,c.track_clicks,c.enable_honeypot,c.min_delay_seconds,now(),now(),'snapshot'
      FROM campaigns c WHERE c.status='completed' AND NOT c.follow_stopped AND c.template_id IS NULL
        AND EXISTS(SELECT 1 FROM campaign_messages m WHERE m.campaign_id=c.id AND m.follow_body IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM campaigns x WHERE x.follow_parent=c.id)
      LIMIT 10 FOR UPDATE OF c SKIP LOCKED ON CONFLICT(follow_parent) DO NOTHING RETURNING id,follow_parent
    `);
    for (const child of children.rows) {
      await tx.execute(sql`INSERT INTO campaign_messages(campaign_id,email,subject,body,required_open,opened_only,follow_body,follow_days,remaining)
        SELECT ${child.id}, email,CASE WHEN subject ILIKE 're:%' THEN subject ELSE 'Re: '||subject END,
          follow_body,opened_only,coalesce((remaining->0->>'opened')::boolean,false),remaining->0->>'body',(remaining->0->>'days')::integer,remaining - 0
          FROM campaign_messages
        WHERE campaign_id=${child.follow_parent} AND follow_body IS NOT NULL`);
      await tx.execute(sql`INSERT INTO campaign_recipients(campaign_id,lead_id,sender_id,status,scheduled_send_at)
        SELECT ${child.id},r.lead_id,r.sender_id,'queued',r.sent_at + m.follow_days * interval '1 day'
        FROM campaign_recipients r JOIN leads l ON l.id=r.lead_id
        JOIN campaign_messages m ON m.campaign_id=r.campaign_id AND m.email=lower(l.email)
        WHERE r.campaign_id=${child.follow_parent} AND r.sent_at IS NOT NULL AND m.follow_body IS NOT NULL
          AND r.status IN ('sent','delivered','opened','clicked') AND l.status='active'`);
      await tx.execute(sql`UPDATE campaigns SET total_recipients=(SELECT count(*) FROM campaign_recipients WHERE campaign_id=${child.id}) WHERE id=${child.id}`);
    }
  });

  // Consume contact_enrollment_events for running live-audience campaigns
  const liveCampaigns = await db.execute<{
    id: string;
    workspace_id: string;
    owner_id: string | null;
    target_all_leads: boolean;
    list_ids: string[];
    sender_ids: string[];
    min_delay_seconds: number;
    last_enrolled_event_seq: string;
  }>(sql`
    SELECT id, workspace_id, owner_id, target_all_leads, list_ids, sender_ids, min_delay_seconds, last_enrolled_event_seq::text
    FROM campaigns
    WHERE status = 'running' AND audience_mode = 'live' AND dispatch_completed_at IS NOT NULL
      AND EXISTS(SELECT 1 FROM contact_enrollment_events e WHERE e.workspace_id=campaigns.workspace_id AND e.seq>campaigns.last_enrolled_event_seq)
    ORDER BY campaigns.last_enrolled_event_seq,started_at NULLS LAST, id LIMIT 50
  `);

  for (const camp of liveCampaigns.rows) {
    await db.transaction(async tx => {
      const locked = await tx.execute(sql`SELECT id FROM campaigns WHERE id=${camp.id}
        AND status='running' AND audience_mode='live'
        AND last_enrolled_event_seq=${camp.last_enrolled_event_seq} FOR UPDATE SKIP LOCKED`);
      if (!locked.rows.length) return;
      const lastSeq = camp.last_enrolled_event_seq;
      const events = await tx.execute<{ seq: string; lead_id: string }>(sql`
        SELECT seq::text, lead_id FROM contact_enrollment_events
        WHERE workspace_id = ${camp.workspace_id} AND seq > ${lastSeq}
        ORDER BY contact_enrollment_events.seq ASC LIMIT 500
      `);
      if (!events.rows.length) return;

      const maxSeq = events.rows[events.rows.length - 1].seq;
      const leadIds = [...new Set(events.rows.map(e => e.lead_id))];
      const senderPool = Array.isArray(camp.sender_ids) ? camp.sender_ids : [];
      if (senderPool.length && leadIds.length) {
        const listIds = Array.isArray(camp.list_ids) ? camp.list_ids : [];
        const leadIdList = sql.join(leadIds.map(id => sql`${id}::uuid`), sql`, `);
        const audienceFilter = camp.target_all_leads
          ? sql`true`
          : listIds.length
            ? sql`EXISTS (
                SELECT 1 FROM list_leads ll
                JOIN lists lst ON lst.id = ll.list_id
                WHERE ll.lead_id = l.id
                  AND lst.workspace_id = ${camp.workspace_id}
                  AND ll.list_id IN (${sql.join(listIds.map(id => sql`${id}::uuid`), sql`, `)})
                  AND (${camp.owner_id}::uuid IS NULL OR lst.owner_id = ${camp.owner_id}::uuid)
              )`
            : sql`false`;
        const eligible = await tx.execute<{ id: string }>(sql`
          SELECT l.id FROM leads l
          WHERE l.workspace_id = ${camp.workspace_id}
            AND l.id IN (${leadIdList})
            AND l.status = 'active'
            AND (${camp.owner_id}::uuid IS NULL OR l.owner_id = ${camp.owner_id}::uuid)
            AND (${audienceFilter})
            AND NOT EXISTS (
              SELECT 1 FROM suppression_entries s
              WHERE s.workspace_id = ${camp.workspace_id}
                AND s.pattern IN (lower(l.email), '@' || split_part(lower(l.email), '@', 2))
            )
          ORDER BY l.id
        `);
        if (eligible.rows.length) {
          const baseTime = now.getTime();
          const delayMs = Math.max(0, camp.min_delay_seconds) * 1000;
          const values = eligible.rows.map((row, idx) => sql`(${camp.id}, ${row.id}, ${senderPool[idx % senderPool.length]}, ${idx % 2 === 0 ? 'A' : 'B'}, 'queued', ${new Date(baseTime + idx * delayMs)})`);
          await tx.execute(sql`
            INSERT INTO campaign_recipients (campaign_id, lead_id, sender_id, variant_assigned, status, scheduled_send_at)
            VALUES ${sql.join(values, sql`, `)}
            ON CONFLICT (campaign_id, lead_id) DO NOTHING
          `);
        }
      }
      await tx.execute(sql`
        UPDATE campaigns SET
          last_enrolled_event_seq = ${maxSeq},
          total_recipients = (SELECT count(*) FROM campaign_recipients WHERE campaign_id = ${camp.id}),
          next_reconcile_at = NULL
        WHERE id = ${camp.id} AND last_enrolled_event_seq < ${maxSeq}
      `);
    });
  }

  // If a worker died after reserving a slot, acceptance is unknown. Do not resend it.
  await db.execute(sql`
    WITH abandoned AS (
      UPDATE mailbox_send_ledger SET outcome = 'uncertain'
      WHERE outcome = 'submitting' AND reserved_at < ${now}::timestamptz - interval '15 minutes'
      RETURNING outbound_id
    )
    UPDATE campaign_recipients r SET status = 'needs_review', error_message = 'Submission interrupted'
    FROM abandoned a WHERE a.outbound_id = 'campaign-' || r.id AND r.status = 'queued'
  `);

  const ready = await db.execute<{ campaign_id: string; workspace_id: string; id: string; lead_id: string }>(sql`
    WITH fair_campaigns AS (
      SELECT c.*, row_number() OVER (PARTITION BY coalesce(c.owner_id, c.workspace_id) ORDER BY c.started_at NULLS LAST, c.id) AS owner_rank
      FROM campaigns c
      WHERE c.status = 'running' AND c.dispatch_completed_at IS NOT NULL
        AND (c.last_submission_at IS NULL OR c.last_submission_at + greatest(5,c.min_delay_seconds) * interval '1 second' <= ${now})
        AND (c.next_reconcile_at IS NULL OR c.next_reconcile_at <= ${now})
    )
    SELECT c.id AS campaign_id, c.workspace_id, r.id, r.lead_id
    FROM fair_campaigns c
    JOIN LATERAL (
      SELECT id, lead_id FROM campaign_recipients
      WHERE campaign_id = c.id AND status = 'queued'
        AND greatest(coalesce(scheduled_send_at, created_at), next_attempt_at) <= ${now}
      ORDER BY greatest(coalesce(scheduled_send_at, created_at), next_attempt_at), id LIMIT 1
    ) r ON true
    ORDER BY c.owner_rank, c.started_at NULLS LAST, c.id LIMIT 500
  `);
  await emailSendQueue.addBulk(ready.rows.map(row => ({
    name: 'send-email',
    data: { workspaceId: row.workspace_id, campaignId: row.campaign_id, recipientId: row.id },
    opts: {
      jobId: `send-${row.campaign_id}-${row.lead_id}`, attempts: 4,
      backoff: { type: 'exponential', delay: 15_000 },
      removeOnComplete: true, removeOnFail: true,
    },
  })));

  await db.execute(sql`
    WITH awake AS (
      SELECT c.id, r.next_at
      FROM campaigns c
      JOIN LATERAL (
        SELECT greatest(coalesce(scheduled_send_at, created_at), next_attempt_at) AS next_at
        FROM campaign_recipients
        WHERE campaign_id = c.id AND status = 'queued'
        ORDER BY next_at, id LIMIT 1
      ) r ON true
      WHERE c.status = 'running' AND c.dispatch_completed_at IS NOT NULL
        AND (c.next_reconcile_at IS NULL OR c.next_reconcile_at <= ${now})
    )
    UPDATE campaigns c SET next_reconcile_at = a.next_at
    FROM awake a WHERE c.id = a.id AND c.status = 'running'
      AND c.next_reconcile_at IS DISTINCT FROM a.next_at
  `);

  await db.execute(sql`
    UPDATE campaigns c SET status = 'completed', next_reconcile_at = NULL
    WHERE c.status = 'running' AND c.audience_mode = 'snapshot' AND c.dispatch_completed_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'queued'
      )
  `);
}

export function startCampaignReconciliation(intervalMs = 1000) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let active: Promise<void>;
  function tick() {
    active = reconcileCampaigns()
      .catch(error => console.error('Campaign reconciliation failed', error instanceof Error ? error.message : String(error)))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      });
  }
  tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
