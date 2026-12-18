import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { expect, it } from 'vitest';
import { CampaignsService } from './modules/campaigns.module';

it.skipIf(!process.env.RESEND_TEST_DATABASE_URL)('requeues only an unsent failure once', async () => {
  const client = new Client({ connectionString: process.env.RESEND_TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query(`
      CREATE TEMP TABLE campaigns (id uuid, workspace_id uuid, owner_id uuid, status text, audience_mode text,
        dispatch_completed_at timestamptz, completed_at timestamptz, next_reconcile_at timestamptz);
      CREATE TEMP TABLE campaign_recipients (id uuid, campaign_id uuid, lead_id uuid, status text,
        smtp_retry_count integer, scheduled_send_at timestamptz, next_attempt_at timestamptz, wait_reason text,
        error_message text, message_id_header text, sent_at timestamptz, delivered_at timestamptz, provider_message_id text);
      CREATE TEMP TABLE leads (id uuid, workspace_id uuid, owner_id uuid, email text, status text);
      CREATE TEMP TABLE suppression_entries (workspace_id uuid, pattern text);
      CREATE TEMP TABLE mailbox_send_ledger (outbound_id text);
    `);
    const id = randomUUID();
    await client.query("INSERT INTO campaigns (id,workspace_id,status,audience_mode,dispatch_completed_at) VALUES ($1,$1,'completed','snapshot',now())", [id]);
    await client.query("INSERT INTO leads VALUES ($1,$1,NULL,'recipient@example.org','active')", [id]);
    await client.query("INSERT INTO campaign_recipients (id,campaign_id,lead_id,status) VALUES ($1,$1,$1,'bounced')", [id]);
    const service = new CampaignsService({db: drizzle(client)} as never);
    const retry = () => service.retryFailed(id, id, id);
    await expect(retry()).rejects.toThrow('Only unsent');
    await client.query("UPDATE campaign_recipients SET status='failed'");
    await client.query("INSERT INTO suppression_entries VALUES ($1,'@example.org')", [id]);
    await expect(retry()).rejects.toThrow('Only unsent');
    await client.query('TRUNCATE pg_temp.suppression_entries');
    await client.query('INSERT INTO mailbox_send_ledger VALUES ($1)', ['campaign-' + id]);
    await expect(retry()).rejects.toThrow('Only unsent');
    await client.query('TRUNCATE pg_temp.mailbox_send_ledger');
    await expect(service.retryFailed(id, id, id, randomUUID())).rejects.toThrow('Campaign not found');
    await expect(retry()).resolves.toEqual({queued: true, paused: false});
    await expect(retry()).rejects.toThrow('Only unsent');
    expect((await client.query('SELECT status FROM campaigns')).rows).toEqual([{status:'running'}]);
    expect((await client.query('SELECT status FROM campaign_recipients')).rows).toEqual([{status:'queued'}]);
  } finally {
    await client.end();
  }
});
