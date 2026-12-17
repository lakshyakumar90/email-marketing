'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:net');
const { setTimeout: wait } = require('node:timers/promises');
const { encryptSecret } = require('@mailforge/shared');
const config = require('./dist/config');
const { createEmailSendWorker } = require('./dist/processors/email-send.processor');
const { campaignDispatchQueue, startCampaignReconciliation } = require('./dist/processors/campaign-reconcile.processor');

async function main() {
  assert.match(process.env.DATABASE_URL ?? '', /\/mailforge_workflow_test_recovery012$/);
  assert.equal(process.env.REDIS_URL, 'redis://127.0.0.1:6383/14');
  const container = 'mailforge-recovery-redis-012';
  const binding = execFileSync('docker', ['port', container, '6379/tcp'], { encoding: 'utf8' }).trim();
  assert.equal(binding, '127.0.0.1:6383');

  const run = randomUUID().slice(0, 8);
  const trace = new Map();
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = '';
    let name;
    let data = false;
    const respond = text => socket.write(text + '\r\n');
    respond('220 Test SMTP');
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      let newline;
      while ((newline = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        if (data) {
          if (line !== '.') continue;
          data = false;
          const outcome = trace.get(name);
          outcome.submissions++;
          if (name === 'temporary' && outcome.submissions === 1) {
            respond('451 4.3.0 Temporary SMTP failure');
          } else if (name === 'ambiguous') {
            socket.destroy();
          } else {
            outcome.accepted++;
            respond('250 2.0.0 Accepted');
          }
        } else if (/^EHLO|^HELO/i.test(line)) respond('250 localhost');
        else if (/^MAIL FROM:/i.test(line)) respond('250 Sender accepted');
        else if (/^RCPT TO:/i.test(line)) {
          name = line.match(/<([^@]+)@example\.test>/)?.[1]?.replace(run + '-', '');
          if (!name) { respond('550 Invalid test address'); continue; }
          const outcome = trace.get(name) ?? { attempts: 0, submissions: 0, accepted: 0 };
          trace.set(name, outcome);
          outcome.attempts++;
          respond(name === 'permanent' ? '550 5.1.1 Recipient unknown' : '250 Recipient accepted');
        } else if (line === 'DATA') { data = true; respond('354 End with a dot'); }
        else if (line === 'QUIT') { socket.end('221 Goodbye\r\n'); }
        else respond('250 OK');
      }
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const { pool } = config;
  const query = (text, args) => pool.query(text, args);
  const one = async (text, args) => (await query(text, args)).rows[0];
  const worker = createEmailSendWorker();
  worker.on('error', () => {}); // The Redis restart deliberately interrupts existing connections.
  worker.on('failed', (_job, error) => console.error('Unexpected queue failure:', error.message));

  let stop;
  async function until(check, label) {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      if (await check()) return;
      await wait(100);
    }
    throw new Error(`Timeout waiting for ${label}`);
  }

  try {
    await worker.waitUntilReady();
    const workspace = await one('insert into workspaces(name,slug) values ($1,$1) returning id', [run]);
    const template = await one(`insert into templates(workspace_id,name,subject,html_content)
      values ($1,'Recovery','Recovery','<p>Test</p>') returning id`,[workspace.id]);
    const sender = await one(`insert into sender_accounts
      (workspace_id,provider,from_name,from_email,encrypted_credentials,daily_limit,warmup_enabled)
      values($1,'smtp','Recovery','sender@example.test',$2,10,false) returning id`, [
      workspace.id, encryptSecret(JSON.stringify({host:'127.0.0.1',port,secure:false}),config.WORKER_ENV.encryptionKey),
    ]);
    const campaign = await one(`insert into campaigns
      (workspace_id,template_id,name,sender_ids,status,dispatch_completed_at,total_recipients,track_opens,track_clicks,enable_honeypot)
      values($1,$2,'Recovery',$3,'running',now(),4,false,false,false) returning id`,
    [workspace.id,template.id,JSON.stringify([sender.id])]);

    const recipients = new Map();
    for (const name of ['temporary','permanent','ambiguous','after-restart']) {
      const lead = await one('insert into leads(workspace_id,email) values($1,$2) returning id',
        [workspace.id,`${run}-${name}@example.test`]);
      const due = name === 'after-restart' ? new Date(Date.now() + 11_000) : new Date();
      const recipient = await one(`insert into campaign_recipients
        (campaign_id,lead_id,sender_id,status,scheduled_send_at) values($1,$2,$3,'queued',$4) returning id`,
      [campaign.id,lead.id,sender.id,due]);
      recipients.set(name, recipient.id);
    }

    const marker = `recovery-${run}`;
    await config.redis.set(marker,'value');
    stop = startCampaignReconciliation(250);
    await until(async () => {
      const row = await one('select wait_reason,smtp_retry_count,next_attempt_at from campaign_recipients where id=$1',
        [recipients.get('temporary')]);
      return row.wait_reason === 'smtp_retry' && row.smtp_retry_count === 1 && row.next_attempt_at > new Date();
    },'durable SMTP retry');
    const rejectedSlot = await one('select count(*)::int n from mailbox_send_ledger where outbound_id=$1',
      ['campaign-'+recipients.get('temporary')]);
    assert.equal(rejectedSlot.n,0);
    assert.equal(trace.get('temporary').accepted,0);

    // Restart without AOF or snapshots. Keep the actual worker and reconciler alive.
    execFileSync('docker',['restart','-t','1',container],{stdio:'ignore'});
    await until(async () => {
      try { return await config.redis.ping() === 'PONG'; } catch { return false; }
    },'Redis reconnect');
    assert.equal(await config.redis.get(marker),null,'Redis did not lose the old queue state');

    await until(async () => (await one('select status from campaigns where id=$1',[campaign.id])).status === 'completed',
      'the campaign to recover and finish');
    for (const [name, expected] of [
      ['temporary','sent'], ['permanent','failed'], ['ambiguous','needs_review'], ['after-restart','sent'],
    ]) {
      const row = await one('select status from campaign_recipients where id=$1',[recipients.get(name)]);
      assert.equal(row.status,expected,name);
    }
    assert.deepEqual(trace.get('temporary'),{attempts:2,submissions:2,accepted:1});
    assert.deepEqual(trace.get('permanent'),{attempts:1,submissions:0,accepted:0});
    assert.deepEqual(trace.get('ambiguous'),{attempts:1,submissions:1,accepted:0});
    assert.deepEqual(trace.get('after-restart'),{attempts:1,submissions:1,accepted:1});
    assert.equal((await one('select sent_count from campaigns where id=$1',[campaign.id])).sent_count,2);
    console.log('Confirmed SMTP 451 retry, SMTP 550 permanence, ambiguous DATA handling, and empty Redis restart recovery');
  } finally {
    if (stop) await stop();
    await worker.close();
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    await Promise.all([campaignDispatchQueue.close(),config.emailSendQueue.close(),
      config.warmupTickQueue.close(),config.redis.quit(),pool.end()]);
  }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
