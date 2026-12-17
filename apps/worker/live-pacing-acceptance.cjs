'use strict';
// Run only against an empty disposable PostgreSQL database after migrations.
// Use the real processors with an in-process queue and recording transport.
const assert = require('node:assert/strict');
const { createDbClient } = require('@mailforge/db');
const { encryptSecret } = require('@mailforge/shared');
const url = process.env.DATABASE_URL;
assert.match(url ?? '', /^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/mailforge_workflow_test_live$/);
const { db, pool } = createDbClient(url);
const encryptionKey = 'ab'.repeat(32);
const jobs = [];
class Queue { async addBulk(batch) { jobs.push(...batch); } }
class Worker {
  constructor(name, process) { this.run = process; }
  on() {}
}
require.cache[require.resolve('bullmq')] = { exports: { Queue, Worker } };
require.cache[require.resolve('./dist/config')] = { exports: {
  db, bullConnection: {}, emailSendQueue: new Queue(), WORKER_ENV: {
    encryptionKey, defaultTrackingBaseUrl: 'https://example.invalid', signingSecret: 'test-only'
  }
}};
const { reconcileCampaigns } = require('./dist/processors/campaign-reconcile.processor');
const dispatch = require('./dist/processors/campaign-dispatch.processor').createCampaignDispatchWorker();
const sent = [];
const worker = require('./dist/processors/email-send.processor').createEmailSendWorker(() => ({
  async send(message) {
    sent.push(message.toEmail);
    return { providerMessageId: message.toEmail, acceptedAt: new Date() };
  }
}));
async function query(text, ...args) { return (await pool.query(text, args)).rows[0]; }
async function tick() {
  await reconcileCampaigns();
  for (const job of jobs.splice(0)) {
    await (job.name === 'dispatch-campaign' ? dispatch : worker).run(job);
  }
}
async function test() {
  assert.equal(await query('SELECT id FROM workspaces LIMIT 1'), undefined);
  const { id: ws } = await query("INSERT INTO workspaces(name,slug) VALUES ('Test','test') RETURNING id");
  const tpl = await query("INSERT INTO templates(workspace_id,name,subject,html_content) VALUES ($1,'Test','Hello','Hello') RETURNING id", ws);
  const sender = await query("INSERT INTO sender_accounts(workspace_id,provider,from_name,from_email,encrypted_credentials,daily_limit,warmup_enabled) VALUES ($1,'smtp','Test','test@example.invalid',$2,2,false) RETURNING id",ws,encryptSecret('{}', encryptionKey));
  await query("INSERT INTO campaigns(workspace_id,template_id,name,sender_ids,status,started_at,target_all_leads,audience_mode,track_opens,track_clicks,enable_honeypot) VALUES ($1,$2,'Live',$3,'running',now(),true,'live',false,false,false)",ws,tpl.id,JSON.stringify([sender.id]));
  await tick();
  await tick();
  async function add(email) {
    const identity = await query('INSERT INTO contact_identities(canonical_email) VALUES ($1) RETURNING id',email);
    const lead = await query('INSERT INTO leads(workspace_id,identity_id,email) VALUES ($1,$2,$3) RETURNING id',ws,identity.id,email);
    await query('INSERT INTO contact_enrollment_events(workspace_id,lead_id) SELECT $1,$2 FROM generate_series(1,12)',ws,lead.id);
  }
  await add('one@example.invalid');
  await tick();
  assert.equal(sent.length,1);
  await add('two@example.invalid');
  await tick();
  assert.equal(sent.length,1);
  await new Promise(resolve=>setTimeout(resolve,5100));
  await tick();
  assert.equal(sent.length,2);
  await add('three@example.invalid');
  await query("UPDATE campaigns SET last_submission_at=now()-interval '6 seconds'");
  await tick();
  assert.equal(sent.length,2);
  assert.equal((await query("SELECT wait_reason FROM campaign_recipients WHERE status='queued'")).wait_reason,'mailbox_quota');
  await query("UPDATE mailbox_send_ledger SET accepted_at=now()-interval '25 hours'");
  await query("UPDATE campaign_recipients SET next_attempt_at=now()");
  await query("UPDATE campaigns SET next_reconcile_at=null");
  await tick();
  await tick();
  assert.deepEqual(sent,['one@example.invalid','two@example.invalid','three@example.invalid']);
  assert.deepEqual(await query('SELECT status,total_recipients FROM campaigns'),{status:'running',total_recipients:3});
  const { ListsService } = require('../api/dist/modules/lists.module');
  const { CampaignsService } = require('../api/dist/modules/campaigns.module');
  const lists = new ListsService({db});
  const campaigns = new CampaignsService({db});
  const list = await lists.create(ws,{name:'Continuous'});
  const campaign = await query("UPDATE campaigns SET list_ids=$1,target_all_leads=false RETURNING id",JSON.stringify([list.id]));
  await add('four@example.invalid');
  await tick();
  const lead = await query("SELECT id FROM leads WHERE email='four@example.invalid'");
  assert.equal(await lists.updateMembership(ws,list.id,[lead.id],true),1);
  await tick();
  assert.equal((await query("SELECT count(*)::int n FROM campaign_recipients")).n,4);
  await assert.rejects(campaigns.complete(ws,campaign.id,require('node:crypto').randomUUID()));
  await campaigns.complete(ws,campaign.id);
  await assert.rejects(campaigns.setStatus(ws,campaign.id,'running'));
  await add('five@example.invalid');
  const fifth = await query("SELECT id FROM leads WHERE email='five@example.invalid'");
  await lists.updateMembership(ws,list.id,[fifth.id],true);
  await tick();
  assert.equal((await query("SELECT count(*)::int n FROM campaign_recipients")).n,4);
  assert.equal((await query("SELECT status FROM campaigns")).status,'completed');
  console.log('Passed list enrollment, isolation and manual completion');
  console.log('Passed empty live audience, repeated events, pacing, daily cap and rollover');
}
test().catch(err=>{ console.error(err); process.exitCode=1; }).finally(()=>pool.end());
