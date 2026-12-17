'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { encryptSecret } = require('@mailforge/shared');
const config = require('./dist/config');
const { createEmailSendWorker } = require('./dist/processors/email-send.processor');
const { createCampaignDispatchWorker } = require('./dist/processors/campaign-dispatch.processor');
const {
  reconcileCampaigns, campaignDispatchQueue,
} = require('./dist/processors/campaign-reconcile.processor');

async function main() {
  assert.match(process.env.DATABASE_URL ?? '', /\/mailforge_workflow_test_[a-z0-9]+$/);
  assert.match(process.env.REDIS_URL ?? '', /\/14$/);

  const run = randomUUID().slice(0, 8);
  const { pool } = config;
  const query = (text, args) => pool.query(text, args);
  const one = async (text, args) => (await query(text, args)).rows[0];
  const observed = new Map();
  const smtpTestTransport = () => ({
    async send(message) {
      assert.match(message.toEmail, new RegExp(`^acceptance-${run}-\\d+@example\\.test$`));
      assert.match(message.messageIdHeader, /^<mf-/);
      assert.ok(!observed.has(message.toEmail), `duplicate acceptance for ${message.toEmail}`);
      observed.set(message.toEmail, message.fromEmail);
      if (message.toEmail.endsWith('-1002@example.test')) throw new Error('Connection closed after SMTP DATA');
      return { providerMessageId: message.messageIdHeader, acceptedAt: new Date() };
    },
  });
  let send = createEmailSendWorker(smtpTestTransport);
  const dispatch = createCampaignDispatchWorker();
  const errors = [];
  function watch(worker) {
    worker.on('error', error => errors.push(error));
    worker.on('failed', (_job, error) => errors.push(error));
  }
  watch(send);
  watch(dispatch);

  async function until(check, label) {
    const deadline = Date.now() + 30_000;
    do {
      if (errors.length) throw errors[0];
      if (await check()) return;
      await wait(100);
    } while (Date.now() < deadline);
    throw new Error(`Timeout waiting for ${label}`);
  }

  try {
    await Promise.all([send.waitUntilReady(), dispatch.waitUntilReady()]);
    const workspace = await one('insert into workspaces(name,slug) values ($1,$1) returning id', [`acceptance-${run}`]);
    const template = await one(
      "insert into templates(workspace_id,name,subject,html_content) values ($1,'Acceptance','Acceptance','<p>Test</p>') returning id",
      [workspace.id],
    );
    const senders = [];
    for (const cap of [5, 10, 15]) {
      const address = `mailbox-${run}-${cap}@example.test`;
      const { id } = await one(`insert into sender_accounts
        (workspace_id,provider,from_name,from_email,encrypted_credentials,daily_limit,warmup_enabled)
        values ($1,'smtp','Acceptance',$2,$3,$4,false) returning id`,
      [workspace.id, address, encryptSecret('{}', config.WORKER_ENV.encryptionKey), cap]);
      senders.push({ id, address, cap });
    }
    await query(`insert into leads (workspace_id,email)
      select $1, 'acceptance-' || $2 || '-' || n || '@example.test' from generate_series(1,1000) n`,
    [workspace.id,run]);
    // Zero pacing isolates quota scheduling. Production campaign validation requires a positive interval.
    const campaign = await one(`insert into campaigns
      (workspace_id,template_id,name,sender_ids,status,scheduled_at,min_delay_seconds,target_all_leads,track_opens,track_clicks,enable_honeypot)
      values ($1,$2,'1,000 recipient test',$3,'scheduled',now(),0,true,false,false,false) returning id`,
    [workspace.id,template.id,JSON.stringify(senders.map(item => item.id))]);
    await reconcileCampaigns();
    await until(async () => {
      const row = await one('select dispatch_completed_at,total_recipients from campaigns where id=$1',[campaign.id]);
      return row.dispatch_completed_at && row.total_recipients === 1000;
    }, 'all recipients to be durably enrolled');

    for (let wave = 0; wave < 34; wave++) {
      const before = new Map(observed);
      const expected = Math.min(1000, (wave + 1) * 30);
      await until(async () => {
        await reconcileCampaigns();
        return observed.size >= expected;
      }, `rolling-window sends ${wave + 1}`);
      await until(async () => {
        const row = await one("select count(*)::int as n from campaign_recipients where campaign_id=$1 and status='sent'",[campaign.id]);
        return row.n === expected && (await config.emailSendQueue.getJobCounts('active','waiting')).active === 0;
      }, 'current window to finish');
      const counts = new Map();
      for (const [recipient, mailbox] of observed) if (!before.has(recipient)) counts.set(mailbox,(counts.get(mailbox) ?? 0) + 1);
      for (const sender of senders) assert.ok((counts.get(sender.address) ?? 0) <= sender.cap);
      assert.equal(observed.size, expected);

      if (wave === 0) {
        await until(async () => {
          await reconcileCampaigns();
          const waiting = await one(`select count(*)::int as n from campaign_recipients
            where campaign_id=$1 and status='queued' and wait_reason='mailbox_quota' and next_attempt_at > now()`,[campaign.id]);
          return waiting.n > 0;
        }, 'quota wake-up recorded in PostgreSQL');
        await send.close();
        await query("update campaigns set status='paused' where id=$1",[campaign.id]);
        await reconcileCampaigns();
        assert.equal(observed.size,30);
        send = createEmailSendWorker(smtpTestTransport);
        watch(send);
        await send.waitUntilReady();
        await query("update campaigns set status='running' where id=$1",[campaign.id]);
      }

      // Advance only this fixture's rolling-window timestamps. Idempotency rows are retained.
      await query(`update mailbox_send_ledger set accepted_at=now()-interval '25 hours'
        where sender_id=any($1::uuid[]) and outcome='accepted'`,[senders.map(sender => sender.id)]);
      await query(`update campaign_recipients set next_attempt_at=now()
        where campaign_id=$1 and status='queued' and wait_reason='mailbox_quota'`,[campaign.id]);
      await query('update campaigns set next_reconcile_at=null where id=$1',[campaign.id]);
    }

    await reconcileCampaigns();
    const result = await one('select status,sent_count,total_recipients from campaigns where id=$1',[campaign.id]);
    assert.deepEqual(result,{status:'completed',sent_count:1000,total_recipients:1000});
    const ledger = await one(`select count(*)::int as n from mailbox_send_ledger
      where sender_id=any($1::uuid[]) and outcome='accepted'`,[senders.map(sender => sender.id)]);
    assert.equal(ledger.n,1000);
    assert.equal(observed.size,1000);
    async function followup(index, campaignStatus, leadStatus) {
      const prospect = await one('insert into leads(workspace_id,email,status) values ($1,$2,$3) returning id',
        [workspace.id,`acceptance-${run}-${index}@example.test`,leadStatus]);
      const next = await one(`insert into campaigns
        (workspace_id,template_id,name,sender_ids,status,dispatch_completed_at,total_recipients,min_delay_seconds,track_opens,track_clicks)
        values ($1,$2,$3,$4,$5,now(),1,0,false,false) returning id`,
      [workspace.id,template.id,`Follow-up ${index}`,JSON.stringify([senders[0].id]),campaignStatus]);
      const recipient = await one(`insert into campaign_recipients(campaign_id,lead_id,sender_id,status)
        values ($1,$2,$3,'queued') returning id`,[next.id,prospect.id,senders[0].id]);
      return recipient.id;
    }

    const cancelled = await followup(1001,'cancelled','active');
    const uncertain = await followup(1002,'running','active');
    const handedOff = await followup(1003,'running','qualified');
    await until(async () => {
      await reconcileCampaigns();
      const { rows } = await query('select id,status from campaign_recipients where id=any($1::uuid[])',
        [[cancelled,uncertain,handedOff]]);
      const states = new Map(rows.map(row => [row.id,row.status]));
      return states.get(cancelled) === 'queued' && states.get(uncertain) === 'needs_review' && states.get(handedOff) === 'skipped';
    },'cancelled, ambiguous, and qualified sends');
    await reconcileCampaigns();
    assert.equal(observed.has(`acceptance-${run}-1001@example.test`),false);
    assert.equal(observed.has(`acceptance-${run}-1003@example.test`),false);
    assert.equal(observed.size,1001);
    console.log('1,000 recipient acceptance passed across 34 rolling windows and a worker restart, with cancellation, handoff, and ambiguous-acceptance checks');
  } finally {
    await Promise.all([send.close(), dispatch.close()]);
    await Promise.all([campaignDispatchQueue.close().close(), config.emailSendQueue.close(),
      config.warmupTickQueue.close(), config.redis.quit(), pool.end()]);
  }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
