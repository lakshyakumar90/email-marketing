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
      ALTER TABLE pg_temp.campaign_recipients ADD COLUMN sender_id uuid, ADD COLUMN honeypot_triggered boolean;
      CREATE TEMP TABLE sender_accounts (id uuid, workspace_id uuid, from_email text);
      CREATE TEMP TABLE leads (id uuid, workspace_id uuid, owner_id uuid, email text, status text, first_name text, company text);
      CREATE TEMP TABLE suppression_entries (workspace_id uuid, pattern text);
      CREATE TEMP TABLE mailbox_send_ledger (outbound_id text);
    `);
    const id = randomUUID();
    await client.query("INSERT INTO campaigns (id,workspace_id,status,audience_mode,dispatch_completed_at) VALUES ($1,$1,'completed','snapshot',now())", [id]);
    await client.query("INSERT INTO leads (id,workspace_id,owner_id,email,status) VALUES ($1,$1,NULL,'recipient@example.org','active')", [id]);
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
    await client.query("UPDATE campaigns SET status='paused'");
    await client.query(`
      WITH contacts AS (
        INSERT INTO leads (id, workspace_id, email, status)
        SELECT gen_random_uuid(), $1, n || '@test.org', 'active' FROM generate_series(1, 70) n
        RETURNING id, email
      )
      INSERT INTO campaign_recipients (id,campaign_id,lead_id,status,sent_at)
      SELECT gen_random_uuid(), $1, id, CASE email
        WHEN '1@test.org' THEN 'needs_review' WHEN '2@test.org' THEN 'skipped'
        WHEN '3@test.org' THEN 'bounced' ELSE 'failed' END,
        CASE WHEN email='4@test.org' THEN now() END FROM contacts
    `, [id]);
    await client.query("INSERT INTO suppression_entries VALUES ($1,'5@test.org')", [id]);
    await client.query("UPDATE campaign_recipients SET error_message='Verification failed: accept_all' WHERE status='skipped'");
    const skipped = await service.listRecipients(id, id, {delivery:'skipped', search:'accept_all'});
    expect(skipped.items).toMatchObject([{email:'2@test.org',status:'skipped',errorMessage:'Verification failed: accept_all'}]);
    const first = await service.listRecipients(id, id, {delivery:'failed',limit:25});
    expect(first.items).toHaveLength(25);
    const second = await service.listRecipients(id, id, {delivery:'failed',limit:25,cursor:first.nextCursor!});
    expect(second.items).toHaveLength(25);
    expect(new Set([...first.items,...second.items].map(row => row.id)).size).toBe(50);
    await client.query("INSERT INTO mailbox_send_ledger SELECT 'campaign-' || r.id FROM campaign_recipients r JOIN leads l ON l.id=r.lead_id WHERE l.email='6@test.org'");
    await expect(service.retryFailed(id, id, null)).resolves.toEqual({retried: 64, excluded: 3, paused: true});
    await expect(service.retryFailed(id, id, null)).resolves.toEqual({retried: 0, excluded: 3, paused: true});
    expect((await client.query('SELECT status FROM campaigns')).rows).toEqual([{status:'paused'}]);
    expect((await client.query("SELECT count(*)::int AS n FROM campaign_recipients WHERE status IN ('bounced','skipped','needs_review')")).rows[0].n).toBe(3);
    const recover = () => service.retryFailed(id, id, null, undefined, true);
    await expect(recover()).resolves.toEqual({retried: 0, excluded: 0, paused: true});
    await client.query("UPDATE campaign_recipients SET error_message='Verification failed: smtp_unconfirmed' WHERE status='skipped'");
    await client.query("INSERT INTO suppression_entries VALUES ($1,'2@test.org')", [id]);
    await expect(recover()).resolves.toEqual({retried: 0, excluded: 1, paused: true});
    await client.query("DELETE FROM pg_temp.suppression_entries WHERE pattern='2@test.org'");
    await expect(recover()).resolves.toEqual({retried: 1, excluded: 0, paused: true});
    await expect(recover()).resolves.toEqual({retried: 0, excluded: 0, paused: true});
  } finally {
    await client.end();
  }
});
