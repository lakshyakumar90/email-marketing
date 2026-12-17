'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { encryptSecret, normalizeEmailAddress } = require('@mailforge/shared');
const config = require('./dist/config');
const { createEmailSendWorker } = require('./dist/processors/email-send.processor');
const { createCampaignDispatchWorker } = require('./dist/processors/campaign-dispatch.processor');
const { reconcileCampaigns, campaignDispatchQueue } = require('./dist/processors/campaign-reconcile.processor');

async function main() {
  assert.match(process.env.DATABASE_URL ?? '', /\/mailforge_workflow_test_[a-z0-9_]+$/);
  assert.match(process.env.REDIS_URL ?? '', /\/14$/);

  const run = randomUUID().slice(0, 8);
  const { pool } = config;
  const query = (text, args) => pool.query(text, args);
  const one = async (text, args) => (await query(text, args)).rows[0];

  const observed = new Map();
  const smtpTestTransport = () => ({
    async send(message) {
      assert.match(message.messageIdHeader, /^<mf-/);
      assert.ok(!observed.has(message.toEmail), `Duplicate delivery detected for ${message.toEmail}`);
      observed.set(message.toEmail, message.fromEmail);
      return { providerMessageId: message.messageIdHeader, acceptedAt: new Date() };
    },
  });

  const sendWorker = createEmailSendWorker(smtpTestTransport);
  const dispatchWorker = createCampaignDispatchWorker();
  const errors = [];
  for (const w of [sendWorker, dispatchWorker]) {
    w.on('error', err => errors.push(err));
    w.on('failed', (_job, err) => errors.push(err));
  }

  async function until(check, label, timeoutMs = 45_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (errors.length) throw errors[0];
      if (await check()) return;
      await wait(100);
    }
    throw new Error(`Timeout waiting for ${label}`);
  }

  try {
    await Promise.all([sendWorker.waitUntilReady(), dispatchWorker.waitUntilReady()]);

    // 1. Canonical Email Identity & Cross-Workspace Isolation
    console.log('1. Testing canonical email identity & cross-workspace isolation...');
    const ws1 = await one('insert into workspaces(name,slug) values ($1,$1) returning id', [`ws1-${run}`]);
    const ws2 = await one('insert into workspaces(name,slug) values ($1,$1) returning id', [`ws2-${run}`]);
    const rawVariant1 = `  Alice+Test.${run}@Example.COM  `;
    const rawVariant2 = `alice+test.${run}@example.com`;
    const canonical = normalizeEmailAddress(rawVariant1);
    assert.equal(canonical, rawVariant2);

    await query('insert into contact_identities (canonical_email) values ($1) on conflict do nothing', [canonical]);
    const ident = await one('select id from contact_identities where canonical_email=$1', [canonical]);
    await query('insert into leads (workspace_id, identity_id, email, first_name) values ($1,$2,$3,$4)', [ws1.id, ident.id, canonical, 'Alice WS1']);
    await query('insert into leads (workspace_id, identity_id, email, first_name) values ($1,$2,$3,$4)', [ws2.id, ident.id, canonical, 'Alice WS2']);
    await assert.rejects(
      () => query('insert into leads (workspace_id, identity_id, email, first_name) values ($1,$2,$3,$4)', [ws1.id, ident.id, canonical, 'Duplicate']),
      /leads_workspace_identity_uniq|duplicate key/i,
    );

    // Same name, different email remains distinct
    const canonical2 = `alice+other.${run}@example.com`;
    await query('insert into contact_identities (canonical_email) values ($1) on conflict do nothing', [canonical2]);
    const ident2 = await one('select id from contact_identities where canonical_email=$1', [canonical2]);
    await query('insert into leads (workspace_id, identity_id, email, first_name) values ($1,$2,$3,$4)', [ws1.id, ident2.id, canonical2, 'Alice WS1']);
    const ws1Count = await one('select count(*)::int as n from leads where workspace_id=$1', [ws1.id]);
    assert.equal(ws1Count.n, 2);

    // 2. Live Audience Enrollment (empty start -> later import -> auto-enroll)
    console.log('2. Testing live audience enrollment & empty campaign wait...');
    const tpl1 = await one("insert into templates(workspace_id,name,subject,html_content) values ($1,'LiveTpl','Hello','<p>Hi</p>') returning id", [ws1.id]);
    const snd1 = await one(
      "insert into sender_accounts(workspace_id,provider,from_name,from_email,encrypted_credentials,daily_limit,warmup_enabled) values ($1,'smtp','Live',$2,$3,50,false) returning id",
      [ws1.id, `live-${run}@example.test`, encryptSecret('{}', config.WORKER_ENV.encryptionKey)],
    );
    const liveCamp = await one(
      "insert into campaigns(workspace_id,template_id,name,sender_ids,status,started_at,min_delay_seconds,target_all_leads,audience_mode,track_opens,track_clicks,enable_honeypot) values ($1,$2,'Live Campaign',$3,'running',now(),0,true,'live',false,false,false) returning id",
      [ws1.id, tpl1.id, JSON.stringify([snd1.id])],
    );
    await reconcileCampaigns();
    await until(async () => {
      const row = await one('select status, dispatch_completed_at from campaigns where id=$1', [liveCamp.id]);
      return row.dispatch_completed_at !== null && row.status === 'running';
    }, 'live campaign initial dispatch while staying running');

    // Add a new contact AFTER campaign started and emit enrollment event
    const lateEmail = `late-${run}@example.test`;
    await query('insert into contact_identities(canonical_email) values ($1) on conflict do nothing', [lateEmail]);
    const lateIdent = await one('select id from contact_identities where canonical_email=$1', [lateEmail]);
    const lateLead = await one('insert into leads(workspace_id,identity_id,email) values ($1,$2,$3) returning id', [ws1.id, lateIdent.id, lateEmail]);
    await query("insert into contact_enrollment_events(workspace_id,lead_id,event_type) values ($1,$2,'upsert')", [ws1.id, lateLead.id]);

    await until(async () => {
      await reconcileCampaigns();
      return observed.has(lateEmail);
    }, 'late contact to be enrolled and delivered by live campaign');

    // 3. Full Dispatch Scale: 200 mailboxes x 5/day = 1,000/day across 50,000 recipients + 10 concurrent owners
    console.log('3. Testing 50,000 recipients across 200 mailboxes (5/mailbox/day = 1,000/window) & 10 owners...');
    const scaleWs = await one('insert into workspaces(name,slug) values ($1,$1) returning id', [`scale-${run}`]);
    const scaleTpl = await one("insert into templates(workspace_id,name,subject,html_content) values ($1,'ScaleTpl','Scale','<p>Scale</p>') returning id", [scaleWs.id]);

    const ownerIds = [];
    for (let u = 0; u < 10; u++) {
      const authId = randomUUID();
      const execEmail = `exec-${u}-${run}@example.test`;
      await query('insert into auth_users(id,email,name,"emailVerified") values ($1,$2,$3,true)', [authId, execEmail, `Exec ${u}`]);
      const user = await one(
        "insert into users(workspace_id,email,password_hash,name,role,auth_user_id) values ($1,$2,'','Exec','executive',$3) returning id",
        [scaleWs.id, execEmail, authId],
      );
      ownerIds.push(user.id);
      await query(
        "insert into executive_resource_grants(workspace_id,member_id,kind,resource_id) values ($1,$2,'template',$3)",
        [scaleWs.id, user.id, scaleTpl.id],
      );
    }

    const mailboxIds = [];
    const creds = encryptSecret('{}', config.WORKER_ENV.encryptionKey);
    for (let m = 0; m < 200; m++) {
      const mb = await one(
        "insert into sender_accounts(workspace_id,provider,from_name,from_email,physical_mailbox_key,encrypted_credentials,daily_limit,warmup_enabled) values ($1,'smtp','Sender',$2,$2,$3,5,false) returning id",
        [scaleWs.id, `mb-${m}-${run}@example.test`, creds],
      );
      mailboxIds.push(mb.id);
    }

    // Insert 50,000 leads & identities in bulk SQL
    await query(`
      INSERT INTO contact_identities (canonical_email)
      SELECT 'scale-' || $1 || '-' || n || '@example.test'
      FROM generate_series(1, 50000) n
      ON CONFLICT (canonical_email) DO NOTHING
    `, [run]);
    await query(`
      INSERT INTO leads (workspace_id, identity_id, email)
      SELECT $1, ci.id, 'scale-' || $2 || '-' || n || '@example.test'
      FROM generate_series(1, 50000) n
      JOIN contact_identities ci ON ci.canonical_email = ('scale-' || $2 || '-' || n || '@example.test')
    `, [scaleWs.id, run]);

    const scaleCamp = await one(
      "insert into campaigns(workspace_id,template_id,name,sender_ids,status,scheduled_at,min_delay_seconds,target_all_leads,track_opens,track_clicks,enable_honeypot) values ($1,$2,'50k Bulk Test',$3,'scheduled',now(),0,true,false,false,false) returning id",
      [scaleWs.id, scaleTpl.id, JSON.stringify(mailboxIds)],
    );

    const t0 = Date.now();
    await reconcileCampaigns();
    await until(async () => {
      const row = await one('select dispatch_completed_at, total_recipients from campaigns where id=$1', [scaleCamp.id]);
      return row.dispatch_completed_at && row.total_recipients === 50000;
    }, '50,000 recipients to be durably enrolled', 120_000);
    console.log(`   50,000 recipients enrolled in ${Date.now() - t0}ms`);

    // Wait for the initial 1,000-send window (200 mailboxes * 5 = 1,000)
    const beforeScaleCount = observed.size;
    await until(async () => {
      const sent = await one("select count(*)::int as n from campaign_recipients where campaign_id=$1 and status='sent'", [scaleCamp.id]);
      if (sent.n >= 1000) return true;
      await reconcileCampaigns();
      await wait(250);
      return false;
    }, 'initial 1,000-send window across 200 mailboxes', 120_000);

    const window1Sent = await one("select count(*)::int as n from campaign_recipients where campaign_id=$1 and status='sent'", [scaleCamp.id]);
    assert.equal(window1Sent.n, 1000, 'Expected exactly 1,000 deliveries in window 1 (no cap violations)');
    assert.equal(observed.size - beforeScaleCount, 1000);

    // Verify no mailbox exceeded 5 sends in window 1
    const perMailbox = await query(
      "select sender_id, count(*)::int as n from mailbox_send_ledger where sender_id = ANY($1::uuid[]) group by sender_id",
      [mailboxIds],
    );
    assert.equal(perMailbox.rows.length, 200, 'All 200 mailboxes should have been used');
    for (const row of perMailbox.rows) {
      assert.equal(row.n, 5, `Mailbox ${row.sender_id} sent ${row.n} instead of 5`);
    }

    // Simulate rolling 24h window expiration -> automatic resume
    console.log('4. Simulating 24h window rollover & automatic resume...');
    await query("update mailbox_send_ledger set reserved_at = reserved_at - interval '25 hours', accepted_at = accepted_at - interval '25 hours' where sender_id = ANY($1::uuid[])", [mailboxIds]);
    await query("update campaign_recipients set next_attempt_at = now() - interval '1 second' where campaign_id=$1 and status='queued' and next_attempt_at is not null", [scaleCamp.id]);
    await query('update campaigns set next_reconcile_at = null where id=$1', [scaleCamp.id]);

    await until(async () => {
      const sent = await one("select count(*)::int as n from campaign_recipients where campaign_id=$1 and status='sent'", [scaleCamp.id]);
      if (sent.n >= 2000) return true;
      await reconcileCampaigns();
      await wait(250);
      return false;
    }, 'second 1,000-send window after 24h rollover', 120_000);

    const window2Sent = await one("select count(*)::int as n from campaign_recipients where campaign_id=$1 and status='sent'", [scaleCamp.id]);
    assert.equal(window2Sent.n, 2000, 'Expected exactly 2,000 deliveries after window 2 rollover');

    console.log('ALL MASTER CONTACTS & BULK SENDING ACCEPTANCE CHECKS PASSED!');
  } catch (err) {
    console.error('Acceptance test failed:', err);
    throw err;
  } finally {
    await Promise.all([sendWorker.close(), dispatchWorker.close()]);
    await campaignDispatchQueue.close();
    await config.emailSendQueue.close();
    await config.redis.quit();
    await pool.end();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
